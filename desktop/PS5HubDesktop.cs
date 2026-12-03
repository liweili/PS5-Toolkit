using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace PS5Hub
{
    // ================= 数据模型 =================
    public class Category
    {
        public string id { get; set; }
        public string name { get; set; }
        public string description { get; set; }
        public string color { get; set; }
        public int repoCount { get; set; }
        public string originalName { get; set; }
    }

    public class Asset
    {
        public string name { get; set; }
        public long size { get; set; }
        public string downloadUrl { get; set; }
    }

    public class LatestRelease
    {
        public string tagName { get; set; }
        public string name { get; set; }
        public string publishedAt { get; set; }
        public string htmlUrl { get; set; }
        public List<Asset> assets { get; set; }
    }

    public class Repo
    {
        public string key { get; set; }
        public string name { get; set; }
        public string fullName { get; set; }
        public string owner { get; set; }
        public string description { get; set; }
        public string categoryId { get; set; }
        public string categoryName { get; set; }
        public int stars { get; set; }
        public int forks { get; set; }
        public string updatedAt { get; set; }
        public string pushedAt { get; set; }
        public bool hasNewCommitsAlert { get; set; }
        public LatestRelease latestRelease { get; set; }
        public List<string> tags { get; set; }

        public string Version { get { return latestRelease != null && !string.IsNullOrEmpty(latestRelease.tagName) ? latestRelease.tagName : "-"; } }
        public string Url { get { return "https://github.com/" + fullName; } }
    }

    public class TodayItem
    {
        public string key { get; set; }
        public string name { get; set; }
        public string fullName { get; set; }
        public string categoryName { get; set; }
        public string description { get; set; }
        public string tagName { get; set; }
        public string previousTag { get; set; }
        public List<string> assetNames { get; set; }
        public string kind { get; set; }
    }

    public class Today
    {
        public List<TodayItem> added { get; set; }
        public List<TodayItem> updated { get; set; }
    }

    public class CustomSource
    {
        public string fullName { get; set; }
        public string url { get; set; }
        public string name { get; set; }
        public string categoryId { get; set; }
        public string descriptionOriginal { get; set; }
        public string descriptionZh { get; set; }
        public string addedAt { get; set; }
    }

    public class Config
    {
        public string downloadDir { get; set; }
        public bool deleteOldVersions { get; set; }
        public bool autoSyncOnStart { get; set; }
        public List<CustomSource> customSources { get; set; }
        public List<string> favorites { get; set; }
    }

    public class SyncInfo
    {
        public bool running { get; set; }
        public bool ok { get; set; }
        public string at { get; set; }
        public int added { get; set; }
        public int updated { get; set; }
        public string lastError { get; set; }
        public NetworkInfo network { get; set; }
    }

    public class NetworkInfo
    {
        public bool ok { get; set; }
        public long latency { get; set; }
        public bool slow { get; set; }
        public string reason { get; set; }
        public bool timeout { get; set; }
    }

    public class Overview
    {
        public bool ok { get; set; }
        public List<Category> categories { get; set; }
        public List<Repo> repos { get; set; }
        public Today today { get; set; }
        public string todayDate { get; set; }
        public Config config { get; set; }
        public Dictionary<string, object> downloads { get; set; }
        public SyncInfo sync { get; set; }
        public string sourceExportedAt { get; set; }
    }

    // ================= HTTP 封装 =================
    public static class Api
    {
        public const string Base = "http://127.0.0.1:8123";
        private static readonly HttpClient client = new HttpClient { Timeout = TimeSpan.FromSeconds(180) };
        private static readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };

        public static bool Ping()
        {
            try
            {
                var resp = client.GetAsync(Base + "/api/ping").Result;
                return resp.IsSuccessStatusCode;
            }
            catch { return false; }
        }

        public static T Get<T>(string path)
        {
            var resp = client.GetAsync(Base + path).Result;
            var text = resp.Content.ReadAsStringAsync().Result;
            if (!resp.IsSuccessStatusCode) throw new ApiException(ExtractError(text, resp.StatusCode));
            return json.Deserialize<T>(text);
        }

        public static T Post<T>(string path, object body)
        {
            var payload = json.Serialize(body);
            using (var content = new StringContent(payload, Encoding.UTF8, "application/json"))
            {
                var resp = client.PostAsync(Base + path, content).Result;
                var text = resp.Content.ReadAsStringAsync().Result;
                if (!resp.IsSuccessStatusCode) throw new ApiException(ExtractError(text, resp.StatusCode));
                return json.Deserialize<T>(text);
            }
        }

        public static T Put<T>(string path, object body) { return Send<T>("PUT", path, body); }
        public static T Delete<T>(string path, object body) { return Send<T>("DELETE", path, body); }

        private static T Send<T>(string method, string path, object body)
        {
            var payload = json.Serialize(body);
            var req = new HttpRequestMessage(new HttpMethod(method), Base + path);
            req.Content = new StringContent(payload, Encoding.UTF8, "application/json");
            var resp = client.SendAsync(req).Result;
            var text = resp.Content.ReadAsStringAsync().Result;
            if (!resp.IsSuccessStatusCode) throw new ApiException(ExtractError(text, resp.StatusCode));
            return json.Deserialize<T>(text);
        }

        private static string ExtractError(string text, HttpStatusCode code)
        {
            try
            {
                var dict = json.Deserialize<Dictionary<string, object>>(text);
                if (dict != null && dict.ContainsKey("error") && dict["error"] != null) return dict["error"].ToString();
            }
            catch { }
            return "请求失败（HTTP " + (int)code + "）";
        }
    }

    public class ApiException : Exception
    {
        public ApiException(string message) : base(message) { }
    }

    // ================= 后端进程管理 =================
    public static class Backend
    {
        public static string AppRoot = AppDomain.CurrentDomain.BaseDirectory;
        private static Process nodeProcess;

        public static void EnsureRunning()
        {
            if (Api.Ping()) return;
            // 优先使用安装目录内置 node.exe
            string node = Path.Combine(AppRoot, "node.exe");
            if (!File.Exists(node)) node = @"C:\Program Files\nodejs\node.exe";
            if (!File.Exists(node)) throw new Exception("未找到 Node.js 运行环境，请安装 Node.js 18+ 或使用安装版");
            string script = Path.Combine(AppRoot, @"local\scripts\server.js");
            if (!File.Exists(script)) throw new Exception("未找到服务端脚本：" + script);

            var psi = new ProcessStartInfo(node, "\"" + script + "\"")
            {
                WorkingDirectory = AppRoot,
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden
            };
            nodeProcess = Process.Start(psi);
            for (int i = 0; i < 40; i++)
            {
                Thread.Sleep(500);
                if (Api.Ping()) return;
            }
            throw new Exception("本地服务启动超时，请检查 8123 端口是否被占用");
        }

        public static void Shutdown()
        {
            try { if (nodeProcess != null && !nodeProcess.HasExited) nodeProcess.Kill(); } catch { }
        }
    }

    // ================= 程序入口 =================
    public static class Program
    {
        private static Mutex mutex;

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [STAThread]
        public static void Main()
        {
            bool created;
            mutex = new Mutex(true, "PS5PluginHubDesktop_SingleInstance", out created);
            if (!created)
            {
                // 已有一个实例：激活它的窗口，不再重复启动
                try
                {
                    int self = Process.GetCurrentProcess().Id;
                    var other = Process.GetProcessesByName("PS5HubDesktop").FirstOrDefault(p => p.Id != self && p.MainWindowHandle != IntPtr.Zero);
                    if (other != null)
                    {
                        ShowWindow(other.MainWindowHandle, 9); // SW_RESTORE
                        SetForegroundWindow(other.MainWindowHandle);
                    }
                }
                catch { }
                return;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.ThreadException += (s, e) => MessageBox.Show(e.Exception.Message, "出错了", MessageBoxButtons.OK, MessageBoxIcon.Error);
            try
            {
                Backend.EnsureRunning();
            }
            catch (Exception ex)
            {
                MessageBox.Show(ex.Message, "启动失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            // 自检模式：依次构造各对话框，验证界面可正常创建（用于安装后自动测试）
            var cliArgs = Environment.GetCommandLineArgs();
            if (Array.IndexOf(cliArgs, "--selftest") >= 0)
            {
                RunSelfTest();
                return;
            }
            Application.Run(new MainForm());
        }

        private static void RunSelfTest()
        {
            var log = new StringBuilder();
            try
            {
                var data = Api.Get<Overview>("/api/overview");
                log.AppendLine("overview ok=" + data.ok + " repos=" + data.repos.Count + " sources=" + (data.config.customSources != null ? data.config.customSources.Count : 0));
                using (var f = new SourcesForm(data)) { f.Show(); Application.DoEvents(); Thread.Sleep(400); f.Close(); log.AppendLine("SourcesForm OK"); }
                using (var f = new SettingsForm(data)) { f.Show(); Application.DoEvents(); Thread.Sleep(300); f.Close(); log.AppendLine("SettingsForm OK"); }
                using (var f = new TodayForm(data)) { f.Show(); Application.DoEvents(); Thread.Sleep(300); f.Close(); log.AppendLine("TodayForm OK"); }
                using (var f = new HistoryForm()) { f.Show(); Application.DoEvents(); Thread.Sleep(300); f.Close(); log.AppendLine("HistoryForm OK"); }
                using (var f = new MainForm()) { f.Show(); Application.DoEvents(); Thread.Sleep(300); f.Close(); log.AppendLine("MainForm OK"); }
                log.AppendLine("ALL PASS");
            }
            catch (Exception ex)
            {
                log.AppendLine("FAIL: " + ex);
            }
            try
            {
                File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "selftest.log"), log.ToString(), Encoding.UTF8);
            }
            catch { }
        }
    }

    // ================= 主题色 =================
    public static class Theme
    {
        public static Color Bg = Color.FromArgb(13, 19, 33);
        public static Color Panel = Color.FromArgb(20, 28, 46);
        public static Color Panel2 = Color.FromArgb(26, 36, 58);
        public static Color Line = Color.FromArgb(41, 54, 82);
        public static Color Text = Color.FromArgb(230, 237, 247);
        public static Color Muted = Color.FromArgb(140, 155, 180);
        public static Color Accent = Color.FromArgb(94, 231, 255);
        public static Color Amber = Color.FromArgb(255, 182, 72);
        public static Color Star = Color.FromArgb(251, 191, 36);
        public static Color Green = Color.FromArgb(74, 222, 128);
        public static Color Red = Color.FromArgb(248, 113, 113);
        public static Font Base = new Font("Microsoft YaHei UI", 9F);
        public static Font Small = new Font("Microsoft YaHei UI", 8.5F);
        public static Font Title = new Font("Microsoft YaHei UI", 11F, FontStyle.Bold);
        public static Font H = new Font("Microsoft YaHei UI", 16F, FontStyle.Bold);
    }

    // ================= 主窗口 =================
    public class MainForm : Form
    {
        private Overview data;
        private readonly string favCategory = "__favorites__";
        private string activeCategory = "all";
        private string search = "";
        private readonly List<Repo> viewRepos = new List<Repo>();

        private TextBox searchBox;
        private ComboBox sortBox;
        private Button syncBtn;
        private Label syncLabel;
        private ToolStripStatusLabel statusLabel;
        private ListBox categoryList;
        private ListView repoList;
        private Panel detailPanel;
        private Label dTitle, dMeta, dDesc, dVersion, dNote;
        private Button favBtn, downloadBtn, openBtn;
        private Repo selectedRepo;
        private readonly System.Windows.Forms.Timer syncTimer = new System.Windows.Forms.Timer();

        public MainForm()
        {
            Text = "PS5 插件更新中心";
            Width = 1400;
            Height = 880;
            MinimumSize = new Size(1100, 700);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Theme.Bg;
            ForeColor = Theme.Text;
            Font = Theme.Base;
            BuildUi();
            LoadData();
        }

        private void BuildUi()
        {
            // 顶部栏
            var top = new Panel { Dock = DockStyle.Top, Height = 64, BackColor = Theme.Panel };
            Controls.Add(top);

            var logo = new Label
            {
                Text = "PS5 插件更新中心",
                Font = Theme.H,
                ForeColor = Theme.Text,
                AutoSize = true,
                Location = new Point(20, 16)
            };
            top.Controls.Add(logo);

            searchBox = new TextBox
            {
                Location = new Point(280, 19),
                Width = 300,
                Height = 28,
                BorderStyle = BorderStyle.FixedSingle,
                BackColor = Theme.Panel2,
                ForeColor = Theme.Text,
                Font = Theme.Base
            };
            searchBox.TextChanged += (s, e) => { search = searchBox.Text.Trim(); ApplyFilter(); };
            top.Controls.Add(searchBox);

            var searchHint = new Label
            {
                Text = "搜索插件名称或关键字…",
                ForeColor = Theme.Muted,
                AutoSize = true,
                Location = new Point(288, 24),
                Font = Theme.Small,
                BackColor = Theme.Panel2
            };
            top.Controls.Add(searchHint);
            searchHint.BringToFront();
            searchBox.TextChanged += (s, e) => { searchHint.Visible = searchBox.Text.Length == 0; };
            searchBox.GotFocus += (s, e) => { searchHint.Visible = false; };
            searchBox.LostFocus += (s, e) => { searchHint.Visible = searchBox.Text.Length == 0; };

            sortBox = new ComboBox
            {
                Location = new Point(596, 19),
                Width = 130,
                DropDownStyle = ComboBoxStyle.DropDownList,
                BackColor = Theme.Panel2,
                ForeColor = Theme.Text
            };
            sortBox.Items.AddRange(new object[] { "最近更新", "Star 最多", "名称 A-Z", "最近提交" });
            sortBox.SelectedIndex = 0;
            sortBox.SelectedIndexChanged += (s, e) => ApplyFilter();
            top.Controls.Add(sortBox);

            syncBtn = MakeButton("立即同步", 740, 16, 110, Color.FromArgb(25, 60, 90), Theme.Accent);
            syncBtn.Click += (s, e) => StartSync();
            top.Controls.Add(syncBtn);

            syncLabel = new Label
            {
                Text = "尚未同步",
                ForeColor = Theme.Muted,
                AutoSize = true,
                Location = new Point(740, 48),
                Font = Theme.Small
            };
            top.Controls.Add(syncLabel);

            var todayBtn = MakeButton("今日更新", 866, 16, 104, Theme.Panel2, Theme.Text);
            todayBtn.Click += (s, e) => { using (var f = new TodayForm(data)) f.ShowDialog(this); };
            top.Controls.Add(todayBtn);

            var sourcesBtn = MakeButton("来源管理", 978, 16, 104, Theme.Panel2, Theme.Text);
            sourcesBtn.Click += (s, e) => { using (var f = new SourcesForm(data)) { if (f.ShowDialog(this) == DialogResult.OK) LoadData(); } };
            top.Controls.Add(sourcesBtn);

            var settingsBtn = MakeButton("设置", 1090, 16, 80, Theme.Panel2, Theme.Text);
            settingsBtn.Click += (s, e) => { using (var f = new SettingsForm(data)) { if (f.ShowDialog(this) == DialogResult.OK) LoadData(); } };
            top.Controls.Add(settingsBtn);

            var historyBtn = MakeButton("下载记录", 1178, 16, 104, Theme.Panel2, Theme.Text);
            historyBtn.Click += (s, e) => { using (var f = new HistoryForm()) f.ShowDialog(this); };
            top.Controls.Add(historyBtn);

            // 状态栏
            var status = new StatusStrip { BackColor = Theme.Panel, ForeColor = Theme.Muted, SizingGrip = false };
            statusLabel = new ToolStripStatusLabel("正在加载…");
            status.Items.Add(statusLabel);
            Controls.Add(status);

            // 左侧分类
            var left = new Panel { Dock = DockStyle.Left, Width = 220, BackColor = Theme.Panel, Padding = new Padding(10, 12, 10, 10) };
            Controls.Add(left);
            var leftTitle = new Label { Text = "分类", ForeColor = Theme.Muted, Font = Theme.Small, Dock = DockStyle.Top, Height = 24 };
            left.Controls.Add(leftTitle);
            categoryList = new ListBox
            {
                Dock = DockStyle.Fill,
                BorderStyle = BorderStyle.None,
                BackColor = Theme.Panel,
                ForeColor = Theme.Text,
                DrawMode = DrawMode.OwnerDrawFixed,
                ItemHeight = 34,
                IntegralHeight = false
            };
            categoryList.DrawItem += DrawCategory;
            categoryList.SelectedIndexChanged += (s, e) => { if (categoryList.SelectedIndex >= 0) { activeCategory = (string)categoryList.SelectedItem; ApplyFilter(); } };
            left.Controls.Add(categoryList);
            categoryList.BringToFront();

            // 右侧详情
            detailPanel = new Panel { Dock = DockStyle.Right, Width = 360, BackColor = Theme.Panel, Padding = new Padding(16) };
            Controls.Add(detailPanel);
            BuildDetail();

            // 中间列表
            repoList = new ListView
            {
                Dock = DockStyle.Fill,
                View = View.Details,
                FullRowSelect = true,
                MultiSelect = false,
                HideSelection = false,
                BorderStyle = BorderStyle.None,
                BackColor = Theme.Bg,
                ForeColor = Theme.Text,
                Font = Theme.Base,
                OwnerDraw = true
            };
            repoList.Columns.Add("插件名称", 230);
            repoList.Columns.Add("分类", 130);
            repoList.Columns.Add("版本", 110);
            repoList.Columns.Add("Star", 70);
            repoList.Columns.Add("最近更新", 100);
            repoList.DrawColumnHeader += (s, e) =>
            {
                using (var bg = new SolidBrush(Theme.Panel))
                using (var fg = new SolidBrush(Theme.Muted))
                {
                    e.Graphics.FillRectangle(bg, e.Bounds);
                    e.Graphics.DrawString(e.Header.Text, Theme.Small, fg, e.Bounds.X + 6, e.Bounds.Y + 8);
                }
            };
            repoList.DrawItem += (s, e) => { };
            repoList.DrawSubItem += DrawRepoRow;
            repoList.SelectedIndexChanged += (s, e) => { if (repoList.SelectedIndices.Count > 0) ShowDetail(viewRepos[repoList.SelectedIndices[0]]); };
            repoList.DoubleClick += (s, e) => { if (selectedRepo != null) OpenUrl(selectedRepo.Url); };
            Controls.Add(repoList);
            repoList.BringToFront();

            // 修正 Dock 布局顺序：Fill 控件在最底层，Top/Bottom/Left/Right 依次占据边缘
            Controls.SetChildIndex(repoList, 0);
            Controls.SetChildIndex(detailPanel, 1);
            Controls.SetChildIndex(left, 2);
            Controls.SetChildIndex(status, 3);
            Controls.SetChildIndex(top, 4);

            syncTimer.Interval = 1500;
            syncTimer.Tick += (s, e) => PollSync();
        }

        private void BuildDetail()
        {
            dTitle = new Label { Text = "未选择插件", Font = Theme.Title, ForeColor = Theme.Text, Dock = DockStyle.Top, Height = 30, AutoEllipsis = true };
            detailPanel.Controls.Add(dTitle);

            dMeta = new Label { Text = "", ForeColor = Theme.Muted, Font = Theme.Small, Dock = DockStyle.Top, Height = 44 };
            detailPanel.Controls.Add(dMeta);
            dMeta.BringToFront();

            dDesc = new Label { Text = "从左侧选择一个插件查看详情。", ForeColor = Theme.Text, Dock = DockStyle.Top, Height = 150, Font = Theme.Base };
            detailPanel.Controls.Add(dDesc);
            dDesc.BringToFront();

            dVersion = new Label { Text = "", ForeColor = Theme.Accent, Font = Theme.Base, Dock = DockStyle.Top, Height = 26 };
            detailPanel.Controls.Add(dVersion);
            dVersion.BringToFront();

            dNote = new Label { Text = "", ForeColor = Theme.Muted, Font = Theme.Small, Dock = DockStyle.Top, Height = 40 };
            detailPanel.Controls.Add(dNote);
            dNote.BringToFront();

            var buttons = new Panel { Dock = DockStyle.Bottom, Height = 120 };
            detailPanel.Controls.Add(buttons);

            favBtn = MakeButton("★ 重点收藏", 0, 0, 150, Theme.Panel2, Theme.Star);
            favBtn.Click += (s, e) => ToggleFavorite();
            buttons.Controls.Add(favBtn);

            downloadBtn = MakeButton("下载选中", 0, 46, 150, Color.FromArgb(25, 60, 90), Theme.Accent);
            downloadBtn.Click += (s, e) => DownloadSelected();
            buttons.Controls.Add(downloadBtn);

            openBtn = MakeButton("打开 GitHub 页面", 0, 92, 150, Theme.Panel2, Theme.Text);
            openBtn.Click += (s, e) => { if (selectedRepo != null) OpenUrl(selectedRepo.Url); };
            buttons.Controls.Add(openBtn);
        }

        private Button MakeButton(string text, int x, int y, int w, Color back, Color fore)
        {
            var b = new Button
            {
                Text = text,
                Location = new Point(x, y),
                Width = w,
                Height = 30,
                FlatStyle = FlatStyle.Flat,
                BackColor = back,
                ForeColor = fore,
                Font = Theme.Base,
                Cursor = Cursors.Hand
            };
            b.FlatAppearance.BorderColor = Theme.Line;
            b.FlatAppearance.BorderSize = 1;
            return b;
        }

        // ---------- 数据加载 ----------
        private void LoadData()
        {
            try
            {
                data = Api.Get<Overview>("/api/overview");
                if (data.categories == null) data.categories = new List<Category>();
                if (data.repos == null) data.repos = new List<Repo>();
                if (data.config == null) data.config = new Config();
                if (data.config.favorites == null) data.config.favorites = new List<string>();
                FillCategories();
                ApplyFilter();
                UpdateSyncStatus(data.sync);
                statusLabel.Text = "共 " + data.repos.Count + " 个插件";
            }
            catch (Exception ex)
            {
                MessageBox.Show("加载数据失败：" + ex.Message, "错误", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        private void FillCategories()
        {
            string keep = activeCategory;
            categoryList.Items.Clear();
            categoryList.Items.Add(favCategory);
            categoryList.Items.Add("all");
            foreach (var c in data.categories.Where(c => c.repoCount > 0).OrderByDescending(c => c.repoCount))
                categoryList.Items.Add(c.id);
            int idx = categoryList.Items.IndexOf(keep);
            categoryList.SelectedIndex = idx >= 0 ? idx : 1;
        }

        private string CategoryLabel(string id)
        {
            if (id == favCategory) return "★ 重点收藏  (" + FavoriteRepos().Count + ")";
            if (id == "all") return "全部分类  (" + data.repos.Count + ")";
            var c = data.categories.FirstOrDefault(x => x.id == id);
            return (c != null ? c.name : id) + "  (" + (c != null ? c.repoCount : 0) + ")";
        }

        private void DrawCategory(object sender, DrawItemEventArgs e)
        {
            if (e.Index < 0) return;
            string id = (string)categoryList.Items[e.Index];
            bool selected = (e.State & DrawItemState.Selected) == DrawItemState.Selected;
            using (var bg = new SolidBrush(selected ? Theme.Panel2 : Theme.Panel))
            using (var fg = new SolidBrush(id == favCategory ? Theme.Star : Theme.Text))
            {
                e.Graphics.FillRectangle(bg, e.Bounds);
                e.Graphics.DrawString(CategoryLabel(id), Theme.Base, fg, e.Bounds.X + 10, e.Bounds.Y + 9);
            }
        }

        private void DrawRepoRow(object sender, DrawListViewSubItemEventArgs e)
        {
            bool selected = e.Item.Selected;
            using (var bg = new SolidBrush(selected ? Theme.Panel2 : (e.ItemIndex % 2 == 0 ? Theme.Bg : Color.FromArgb(16, 23, 39))))
            {
                e.Graphics.FillRectangle(bg, e.Bounds);
            }
            Color fore = Theme.Text;
            if (e.ColumnIndex == 3) fore = Theme.Star;
            if (e.ColumnIndex == 2) fore = Theme.Accent;
            if (e.ColumnIndex == 4) fore = Theme.Muted;
            using (var fg = new SolidBrush(fore))
            {
                e.Graphics.DrawString(e.SubItem.Text, Theme.Base, fg, e.Bounds.X + 6, e.Bounds.Y + 5);
            }
        }

        // ---------- 过滤与排序 ----------
        private List<Repo> FavoriteRepos()
        {
            var favs = data.config.favorites.Select(x => x.ToLower()).ToList();
            return data.repos.Where(r => favs.Contains(r.fullName.ToLower())).ToList();
        }

        private void ApplyFilter()
        {
            IEnumerable<Repo> list;
            if (activeCategory == favCategory) list = FavoriteRepos();
            else if (activeCategory == "all") list = data.repos;
            else list = data.repos.Where(r => r.categoryId == activeCategory);

            if (search.Length > 0)
            {
                string s = search.ToLower();
                list = list.Where(r =>
                    (r.name ?? "").ToLower().Contains(s) ||
                    (r.fullName ?? "").ToLower().Contains(s) ||
                    (r.description ?? "").ToLower().Contains(s));
            }

            switch (sortBox.SelectedIndex)
            {
                case 1: list = list.OrderByDescending(r => r.stars); break;
                case 2: list = list.OrderBy(r => r.name); break;
                case 3: list = list.OrderByDescending(r => r.pushedAt); break;
                default: list = list.OrderByDescending(r => r.updatedAt); break;
            }

            viewRepos.Clear();
            viewRepos.AddRange(list);
            repoList.BeginUpdate();
            repoList.Items.Clear();
            foreach (var r in viewRepos)
            {
                var item = new ListViewItem(r.name ?? "");
                item.SubItems.Add(r.categoryName ?? "");
                item.SubItems.Add(r.Version);
                item.SubItems.Add(r.stars.ToString("N0"));
                item.SubItems.Add(ShortDate(r.updatedAt));
                repoList.Items.Add(item);
            }
            repoList.EndUpdate();
            if (repoList.Items.Count > 0) repoList.Items[0].Selected = true;
            statusLabel.Text = "当前显示 " + viewRepos.Count + " 个 / 共 " + data.repos.Count + " 个插件";
        }

        private static string ShortDate(string v)
        {
            if (string.IsNullOrEmpty(v)) return "-";
            return v.Length >= 10 ? v.Substring(0, 10) : v;
        }

        // ---------- 详情 ----------
        private void ShowDetail(Repo r)
        {
            selectedRepo = r;
            dTitle.Text = r.name;
            dMeta.Text = r.fullName + "\n★ " + r.stars.ToString("N0") + "    分类：" + (r.categoryName ?? "-");
            dDesc.Text = string.IsNullOrEmpty(r.description) ? "暂无介绍" : r.description;
            string pub = r.latestRelease != null && !string.IsNullOrEmpty(r.latestRelease.publishedAt)
                ? r.latestRelease.publishedAt.Substring(0, Math.Min(10, r.latestRelease.publishedAt.Length)) : "-";
            dVersion.Text = "最新版本：" + r.Version + "    发布：" + pub;
            dNote.Text = (r.hasNewCommitsAlert ? "近 3 天有提交    " : "") + "最近更新：" + ShortDate(r.updatedAt);
            bool fav = IsFavorite(r.fullName);
            favBtn.Text = fav ? "★ 已收藏（点击取消）" : "★ 重点收藏";
            favBtn.ForeColor = fav ? Theme.Star : Theme.Muted;
        }

        private bool IsFavorite(string fullName)
        {
            return data.config.favorites.Any(x => x.Equals(fullName, StringComparison.OrdinalIgnoreCase));
        }

        private void ToggleFavorite()
        {
            if (selectedRepo == null) return;
            try
            {
                var res = Api.Post<Dictionary<string, object>>("/api/favorites", new { fullName = selectedRepo.fullName });
                data.config.favorites = (res["favorites"] as object[]) != null
                    ? ((object[])res["favorites"]).Select(x => x.ToString()).ToList()
                    : new List<string>();
                bool fav = IsFavorite(selectedRepo.fullName);
                favBtn.Text = fav ? "★ 已收藏（点击取消）" : "★ 重点收藏";
                favBtn.ForeColor = fav ? Theme.Star : Theme.Muted;
                FillCategories();
                if (activeCategory == favCategory) ApplyFilter();
                statusLabel.Text = fav ? "已收藏：" + selectedRepo.fullName : "已取消收藏：" + selectedRepo.fullName;
            }
            catch (Exception ex)
            {
                MessageBox.Show("收藏失败：" + ex.Message, "错误", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        private void DownloadSelected()
        {
            if (selectedRepo == null) return;
            var assets = selectedRepo.latestRelease != null && selectedRepo.latestRelease.assets != null
                ? selectedRepo.latestRelease.assets : new List<Asset>();
            if (assets.Count == 0)
            {
                MessageBox.Show("该插件没有可下载的 Release 文件，可点击「打开 GitHub 页面」手动下载。", "提示", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            if (MessageBox.Show("下载 " + selectedRepo.name + " 的全部 " + assets.Count + " 个文件？", "确认下载", MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return;
            try
            {
                var body = new { items = new[] { new { key = selectedRepo.key, assetNames = assets.Select(a => a.name).ToArray() } } };
                Api.Post<Dictionary<string, object>>("/api/download", body);
                statusLabel.Text = "已开始下载：" + selectedRepo.name;
            }
            catch (Exception ex)
            {
                MessageBox.Show("下载失败：" + ex.Message, "错误", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        private static void OpenUrl(string url)
        {
            try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); } catch { }
        }

        // ---------- 同步 ----------
        private void StartSync()
        {
            syncBtn.Enabled = false;
            syncBtn.Text = "同步中…";
            syncLabel.ForeColor = Theme.Muted;
            syncLabel.Text = "正在检测网络…";
            Task.Run(() =>
            {
                try
                {
                    var res = Api.Post<Dictionary<string, object>>("/api/sync", new { });
                    bool netErr = res.ContainsKey("networkError") && res["networkError"] != null && (bool)res["networkError"];
                    string msg = res.ContainsKey("message") && res["message"] != null ? res["message"].ToString() : "";
                    Invoke((Action)(() =>
                    {
                        if (netErr)
                        {
                            MessageBox.Show(msg, "无法连接 GitHub", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                            ResetSyncButton();
                            return;
                        }
                        syncTimer.Start();
                    }));
                }
                catch (Exception ex)
                {
                    Invoke((Action)(() =>
                    {
                        MessageBox.Show("同步启动失败：" + ex.Message, "错误", MessageBoxButtons.OK, MessageBoxIcon.Error);
                        ResetSyncButton();
                    }));
                }
            });
        }

        private void PollSync()
        {
            Task.Run(() =>
            {
                try
                {
                    var info = Api.Get<SyncInfo>("/api/sync");
                    Invoke((Action)(() => UpdateSyncStatus(info)));
                    if (!info.running)
                    {
                        Invoke((Action)(() =>
                        {
                            syncTimer.Stop();
                            ResetSyncButton();
                            LoadData();
                            if (info.ok) MessageBox.Show("同步完成：新增 " + info.added + " 个，更新 " + info.updated + " 个", "同步完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
                            else if (!string.IsNullOrEmpty(info.lastError)) MessageBox.Show("同步失败：" + info.lastError, "同步失败", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                        }));
                    }
                }
                catch { }
            });
        }

        private void UpdateSyncStatus(SyncInfo info)
        {
            if (info == null) return;
            if (info.running)
            {
                bool slow = info.network != null && info.network.slow;
                syncLabel.Text = slow ? "正在同步 · 网络状况不佳" : "正在同步…";
                syncLabel.ForeColor = slow ? Theme.Amber : Theme.Accent;
            }
            else
            {
                syncLabel.Text = string.IsNullOrEmpty(info.at) ? "尚未同步" : "上次同步：" + info.at;
                syncLabel.ForeColor = Theme.Muted;
            }
        }

        private void ResetSyncButton()
        {
            syncBtn.Enabled = true;
            syncBtn.Text = "立即同步";
        }
    }
}
