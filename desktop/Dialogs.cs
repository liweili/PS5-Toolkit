using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace PS5Hub
{
    public class PreviewData
    {
        public string fullName { get; set; }
        public string url { get; set; }
        public string name { get; set; }
        public string descriptionOriginal { get; set; }
        public string descriptionZh { get; set; }
        public int stars { get; set; }
        public string language { get; set; }
        public string pushedAt { get; set; }
        public string suggestedCategoryId { get; set; }
    }

    public class PreviewResponse
    {
        public bool ok { get; set; }
        public string error { get; set; }
        public PreviewData preview { get; set; }
    }

    public class SourcesResponse
    {
        public bool ok { get; set; }
        public CustomSource source { get; set; }
        public List<CustomSource> sources { get; set; }
    }

    public class FavoritesResponse
    {
        public bool ok { get; set; }
        public List<string> favorites { get; set; }
        public bool favorite { get; set; }
    }

    public class ConfigResponse
    {
        public bool ok { get; set; }
        public Config config { get; set; }
    }

    internal static class Ui
    {
        public static Label Label(string text, int x, int y, int w, Font font, Color color)
        {
            return new Label { Text = text, Location = new Point(x, y), Width = w, Font = font, ForeColor = color, BackColor = Color.Transparent };
        }

        public static TextBox TextBox(int x, int y, int w, string text)
        {
            return new TextBox
            {
                Location = new Point(x, y),
                Width = w,
                Text = text ?? "",
                BackColor = Theme.Panel2,
                ForeColor = Theme.Text,
                BorderStyle = BorderStyle.FixedSingle,
                Font = Theme.Base
            };
        }

        public static Button Button(string text, int x, int y, int w, Color back, Color fore)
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
            return b;
        }
    }

    // ================= 来源管理 =================
    public class SourcesForm : Form
    {
        private readonly Overview data;
        private TextBox urlBox;
        private Button parseBtn;
        private Label parseStatus;
        private Panel resultPanel;
        private TextBox descBox;
        private ComboBox catBox;
        private CheckBox favBox;
        private Button saveBtn;
        private ListView srcList;
        private Label listHint;
        private string editingFullName;
        private PreviewData current;

        public SourcesForm(Overview overview)
        {
            data = overview;
            Text = "来源管理";
            Width = 980;
            Height = 760;
            StartPosition = FormStartPosition.CenterParent;
            BackColor = Theme.Bg;
            ForeColor = Theme.Text;
            Font = Theme.Base;
            Build();
            LoadSources();
        }

        private void Build()
        {
            Controls.Add(Ui.Label("添加更新检测来源", 20, 16, 260, Theme.Title, Theme.Text));
            Controls.Add(Ui.Label("支持 https://github.com/owner/repo 、.git 后缀或 owner/repo，重复地址会提醒且不会累加", 20, 44, 900, Theme.Small, Theme.Muted));

            urlBox = Ui.TextBox(20, 74, 700, "");
            Controls.Add(urlBox);
            parseBtn = Ui.Button("解析", 730, 72, 90, Color.FromArgb(25, 60, 90), Theme.Accent);
            parseBtn.Click += ParseClicked;
            Controls.Add(parseBtn);

            parseStatus = Ui.Label("", 20, 110, 900, Theme.Small, Theme.Muted);
            Controls.Add(parseStatus);

            resultPanel = new Panel { Location = new Point(20, 136), Width = 920, Height = 250, BackColor = Theme.Panel, Visible = false };
            Controls.Add(resultPanel);
            BuildResultPanel();

            Controls.Add(Ui.Label("已添加的来源", 20, 402, 200, Theme.Title, Theme.Text));
            listHint = Ui.Label("", 160, 408, 700, Theme.Small, Theme.Muted);
            Controls.Add(listHint);

            srcList = new ListView
            {
                Location = new Point(20, 434),
                Width = 920,
                Height = 210,
                View = View.Details,
                FullRowSelect = true,
                MultiSelect = false,
                BackColor = Theme.Panel,
                ForeColor = Theme.Text,
                BorderStyle = BorderStyle.None,
                Font = Theme.Base
            };
            srcList.Columns.Add("仓库", 250);
            srcList.Columns.Add("分类", 150);
            srcList.Columns.Add("中文介绍", 380);
            srcList.Columns.Add("添加日期", 110);
            srcList.DoubleClick += (s, e) => EditSelected();
            Controls.Add(srcList);

            var editBtn = Ui.Button("编辑", 20, 660, 90, Theme.Panel2, Theme.Text);
            editBtn.Click += (s, e) => EditSelected();
            Controls.Add(editBtn);

            var refreshBtn = Ui.Button("重新抓取并翻译", 120, 660, 130, Theme.Panel2, Theme.Text);
            refreshBtn.Click += RefreshSelected;
            Controls.Add(refreshBtn);

            var delBtn = Ui.Button("移除", 260, 660, 90, Color.FromArgb(70, 30, 35), Theme.Red);
            delBtn.Click += DeleteSelected;
            Controls.Add(delBtn);

            var closeBtn = Ui.Button("关闭", 850, 660, 90, Theme.Panel2, Theme.Text);
            closeBtn.Click += (s, e) => Close();
            Controls.Add(closeBtn);
        }

        private void BuildResultPanel()
        {
            resultPanel.Controls.Add(Ui.Label("解析结果", 14, 8, 120, Theme.Title, Theme.Accent));
            resultPanel.Controls.Add(Ui.Label("仓库名称 / Star / 语言", 100, 12, 500, Theme.Small, Theme.Muted));
            resultPanel.Controls.Add(Ui.Label("中文介绍（可编辑）", 14, 38, 200, Theme.Small, Theme.Muted));
            descBox = new TextBox
            {
                Location = new Point(14, 60),
                Width = 890,
                Height = 90,
                Multiline = true,
                ScrollBars = ScrollBars.Vertical,
                BackColor = Theme.Panel2,
                ForeColor = Theme.Text,
                BorderStyle = BorderStyle.FixedSingle,
                Font = Theme.Base
            };
            resultPanel.Controls.Add(descBox);
            resultPanel.Controls.Add(Ui.Label("归入分类", 14, 162, 80, Theme.Small, Theme.Muted));
            catBox = new ComboBox
            {
                Location = new Point(96, 158),
                Width = 260,
                DropDownStyle = ComboBoxStyle.DropDownList,
                BackColor = Theme.Panel2,
                ForeColor = Theme.Text
            };
            resultPanel.Controls.Add(catBox);
            favBox = new CheckBox
            {
                Text = "设为重点收藏",
                Location = new Point(380, 158),
                Width = 140,
                ForeColor = Theme.Text,
                BackColor = Color.Transparent
            };
            resultPanel.Controls.Add(favBox);
            saveBtn = Ui.Button("保存来源", 790, 156, 114, Color.FromArgb(25, 60, 90), Theme.Accent);
            saveBtn.Click += SaveClicked;
            resultPanel.Controls.Add(saveBtn);
        }

        private void FillCategories(string selectedId)
        {
            catBox.Items.Clear();
            catBox.DisplayMember = "Text";
            foreach (var c in data.categories.OrderByDescending(c => c.repoCount))
                catBox.Items.Add(new ComboItem { Text = c.name, Value = c.id });
            if (!data.categories.Any(c => c.id == "custom"))
                catBox.Items.Add(new ComboItem { Text = "自定义来源", Value = "custom" });
            int idx = 0;
            for (int i = 0; i < catBox.Items.Count; i++)
            {
                if (((ComboItem)catBox.Items[i]).Value == selectedId) { idx = i; break; }
            }
            catBox.SelectedIndex = idx;
        }

        private async void ParseClicked(object sender, EventArgs e)
        {
            string url = urlBox.Text.Trim();
            if (url.Length == 0)
            {
                MessageBox.Show("请先填写 GitHub 仓库地址", "提示", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            parseBtn.Enabled = false;
            parseStatus.Text = "正在解析仓库并翻译介绍，请稍候…";
            parseStatus.ForeColor = Theme.Accent;
            editingFullName = null;
            try
            {
                var res = await Task.Run(() => Api.Post<PreviewResponse>("/api/custom-sources/preview", new { url = url }));
                if (!res.ok || res.preview == null)
                {
                    parseStatus.Text = res.error ?? "解析失败";
                    parseStatus.ForeColor = Theme.Red;
                    resultPanel.Visible = false;
                    return;
                }
                current = res.preview;
                descBox.Text = string.IsNullOrEmpty(current.descriptionZh) ? (current.descriptionOriginal ?? "") : current.descriptionZh;
                FillCategories(current.suggestedCategoryId);
                favBox.Checked = false;
                saveBtn.Text = "保存来源";
                resultPanel.Visible = true;
                parseStatus.Text = current.fullName + "  ★ " + current.stars.ToString("N0") + "  " + (current.language ?? "") +
                    (string.IsNullOrEmpty(current.descriptionOriginal) ? "" : "    原文：" + current.descriptionOriginal);
                parseStatus.ForeColor = Theme.Muted;
            }
            catch (Exception ex)
            {
                parseStatus.Text = ex.Message;
                parseStatus.ForeColor = Theme.Red;
            }
            finally
            {
                parseBtn.Enabled = true;
            }
        }

        private void SaveClicked(object sender, EventArgs e)
        {
            saveBtn.Enabled = false;
            try
            {
                string catId = catBox.SelectedItem != null ? ((ComboItem)catBox.SelectedItem).Value : "custom";
                if (editingFullName != null)
                {
                    var res = Api.Put<SourcesResponse>("/api/custom-sources", new
                    {
                        fullName = editingFullName,
                        categoryId = catId,
                        descriptionZh = descBox.Text
                    });
                    ApplySources(res.sources);
                    parseStatus.Text = "已保存修改，下次同步生效";
                }
                else
                {
                    if (current == null) return;
                    var res = Api.Post<SourcesResponse>("/api/custom-sources", new
                    {
                        url = current.url ?? ("https://github.com/" + current.fullName),
                        name = current.name,
                        categoryId = catId,
                        descriptionOriginal = current.descriptionOriginal,
                        descriptionZh = descBox.Text
                    });
                    ApplySources(res.sources);
                    if (favBox.Checked && res.source != null)
                    {
                        Api.Post<FavoritesResponse>("/api/favorites", new { fullName = res.source.fullName, favorite = true });
                    }
                    parseStatus.Text = "已保存：" + (res.source != null ? res.source.fullName : "") + "（下次同步生效）";
                    urlBox.Text = "";
                }
                parseStatus.ForeColor = Theme.Green;
                resultPanel.Visible = false;
                editingFullName = null;
                current = null;
                LoadSources();
            }
            catch (Exception ex)
            {
                parseStatus.Text = ex.Message;
                parseStatus.ForeColor = Theme.Red;
            }
            finally
            {
                saveBtn.Enabled = true;
            }
        }

        private void ApplySources(List<CustomSource> sources)
        {
            if (sources != null) data.config.customSources = sources;
        }

        private void LoadSources()
        {
            srcList.Items.Clear();
            var list = data.config.customSources ?? new List<CustomSource>();
            foreach (var s in list)
            {
                var cat = data.categories.FirstOrDefault(c => c.id == s.categoryId);
                var item = new ListViewItem(s.fullName ?? "");
                item.SubItems.Add(cat != null ? cat.name : "自定义来源");
                item.SubItems.Add(Trim(s.descriptionZh ?? s.descriptionOriginal, 90));
                item.SubItems.Add((s.addedAt ?? "").Length >= 10 ? s.addedAt.Substring(0, 10) : (s.addedAt ?? ""));
                item.Tag = s;
                srcList.Items.Add(item);
            }
            listHint.Text = list.Count + " 个自定义来源，同步时会一并检测更新";
        }

        private static string Trim(string v, int len)
        {
            if (string.IsNullOrEmpty(v)) return "";
            return v.Length <= len ? v : v.Substring(0, len) + "…";
        }

        private CustomSource Selected()
        {
            return srcList.SelectedItems.Count > 0 ? srcList.SelectedItems[0].Tag as CustomSource : null;
        }

        private void EditSelected()
        {
            var s = Selected();
            if (s == null) { MessageBox.Show("请先选择一个来源", "提示"); return; }
            editingFullName = s.fullName;
            current = new PreviewData
            {
                fullName = s.fullName,
                url = s.url,
                name = s.name,
                descriptionOriginal = s.descriptionOriginal,
                descriptionZh = s.descriptionZh
            };
            urlBox.Text = s.url ?? ("https://github.com/" + s.fullName);
            descBox.Text = s.descriptionZh ?? "";
            FillCategories(s.categoryId);
            favBox.Checked = false;
            favBox.Enabled = false;
            saveBtn.Text = "保存修改";
            resultPanel.Visible = true;
            parseStatus.Text = "正在编辑 " + s.fullName;
            parseStatus.ForeColor = Theme.Muted;
            favBox.Enabled = true;
        }

        private async void RefreshSelected(object sender, EventArgs e)
        {
            var s = Selected();
            if (s == null) { MessageBox.Show("请先选择一个来源", "提示"); return; }
            parseStatus.Text = "正在重新抓取并翻译 " + s.fullName + " …";
            parseStatus.ForeColor = Theme.Accent;
            try
            {
                var res = await Task.Run(() => Api.Post<PreviewResponse>("/api/custom-sources/preview", new { url = s.url ?? ("https://github.com/" + s.fullName), refresh = true }));
                if (!res.ok || res.preview == null)
                {
                    parseStatus.Text = res.error ?? "抓取失败";
                    parseStatus.ForeColor = Theme.Red;
                    return;
                }
                editingFullName = s.fullName;
                current = res.preview;
                urlBox.Text = s.url ?? ("https://github.com/" + s.fullName);
                descBox.Text = string.IsNullOrEmpty(res.preview.descriptionZh) ? (res.preview.descriptionOriginal ?? "") : res.preview.descriptionZh;
                FillCategories(s.categoryId);
                saveBtn.Text = "保存修改";
                resultPanel.Visible = true;
                parseStatus.Text = "已重新抓取，请确认后点击「保存修改」";
                parseStatus.ForeColor = Theme.Green;
            }
            catch (Exception ex)
            {
                parseStatus.Text = ex.Message;
                parseStatus.ForeColor = Theme.Red;
            }
        }

        private void DeleteSelected(object sender, EventArgs e)
        {
            var s = Selected();
            if (s == null) { MessageBox.Show("请先选择一个来源", "提示"); return; }
            if (MessageBox.Show("确定移除来源 " + s.fullName + " ？", "确认", MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return;
            try
            {
                var res = Api.Delete<SourcesResponse>("/api/custom-sources", new { fullName = s.fullName });
                ApplySources(res.sources);
                LoadSources();
                parseStatus.Text = "已移除：" + s.fullName;
                parseStatus.ForeColor = Theme.Green;
            }
            catch (Exception ex)
            {
                MessageBox.Show("移除失败：" + ex.Message, "错误", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        private class ComboItem
        {
            public string Text { get; set; }
            public string Value { get; set; }
            public override string ToString() { return Text; }
        }
    }

    // ================= 设置 =================
    public class SettingsForm : Form
    {
        private readonly Overview data;
        private TextBox dirBox;
        private CheckBox keepOldBox;
        private CheckBox autoSyncBox;

        public SettingsForm(Overview overview)
        {
            data = overview;
            Text = "设置";
            Width = 640;
            Height = 400;
            StartPosition = FormStartPosition.CenterParent;
            BackColor = Theme.Bg;
            ForeColor = Theme.Text;
            Font = Theme.Base;
            Build();
        }

        private void Build()
        {
            var cfg = data.config ?? new Config();
            Controls.Add(Ui.Label("设置", 20, 16, 200, Theme.H, Theme.Text));

            Controls.Add(Ui.Label("插件下载目录", 20, 70, 200, Theme.Base, Theme.Text));
            dirBox = Ui.TextBox(20, 96, 470, cfg.downloadDir);
            Controls.Add(dirBox);
            var browse = Ui.Button("浏览…", 500, 94, 100, Theme.Panel2, Theme.Text);
            browse.Click += (s, e) =>
            {
                using (var dlg = new FolderBrowserDialog())
                {
                    if (System.IO.Directory.Exists(dirBox.Text)) dlg.SelectedPath = dirBox.Text;
                    if (dlg.ShowDialog(this) == DialogResult.OK) dirBox.Text = dlg.SelectedPath;
                }
            };
            Controls.Add(browse);

            keepOldBox = new CheckBox
            {
                Text = "下载新版本时保留旧版本文件",
                Location = new Point(20, 146),
                Width = 420,
                Checked = !cfg.deleteOldVersions,
                ForeColor = Theme.Text,
                BackColor = Color.Transparent
            };
            Controls.Add(keepOldBox);

            autoSyncBox = new CheckBox
            {
                Text = "打开时自动同步（数据不是今天时）",
                Location = new Point(20, 180),
                Width = 420,
                Checked = cfg.autoSyncOnStart,
                ForeColor = Theme.Text,
                BackColor = Color.Transparent
            };
            Controls.Add(autoSyncBox);

            var openDir = Ui.Button("打开下载目录", 20, 228, 130, Theme.Panel2, Theme.Text);
            openDir.Click += (s, e) =>
            {
                try { Api.Post<Dictionary<string, object>>("/api/open-folder", new { dir = dirBox.Text }); }
                catch (Exception ex) { MessageBox.Show(ex.Message, "错误", MessageBoxButtons.OK, MessageBoxIcon.Error); }
            };
            Controls.Add(openDir);

            var save = Ui.Button("保存", 420, 300, 90, Color.FromArgb(25, 60, 90), Theme.Accent);
            save.Click += SaveClicked;
            Controls.Add(save);
            var cancel = Ui.Button("取消", 520, 300, 90, Theme.Panel2, Theme.Text);
            cancel.Click += (s, e) => Close();
            Controls.Add(cancel);
        }

        private void SaveClicked(object sender, EventArgs e)
        {
            try
            {
                var res = Api.Put<ConfigResponse>("/api/config", new
                {
                    downloadDir = dirBox.Text.Trim(),
                    deleteOldVersions = !keepOldBox.Checked,
                    autoSyncOnStart = autoSyncBox.Checked
                });
                if (res.config != null) data.config = res.config;
                DialogResult = DialogResult.OK;
                Close();
            }
            catch (Exception ex)
            {
                MessageBox.Show("保存失败：" + ex.Message, "错误", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }
    }

    // ================= 今日更新 =================
    public class TodayForm : Form
    {
        private readonly Overview data;
        private readonly TabControl tabs = new TabControl();
        private readonly Dictionary<string, ListView> lists = new Dictionary<string, ListView>();

        public TodayForm(Overview overview)
        {
            data = overview;
            Text = "今日更新 · " + (data.todayDate ?? "");
            Width = 900;
            Height = 620;
            StartPosition = FormStartPosition.CenterParent;
            BackColor = Theme.Bg;
            ForeColor = Theme.Text;
            Font = Theme.Base;
            Build();
        }

        private void Build()
        {
            tabs.Dock = DockStyle.Fill;
            tabs.Font = Theme.Base;
            var added = data.today != null ? data.today.added : null;
            var updated = data.today != null ? data.today.updated : null;
            var all = new List<TodayItem>();
            if (added != null) all.AddRange(added);
            if (updated != null) all.AddRange(updated);
            var favs = data.repos.Where(r => data.config.favorites.Any(f => f.Equals(r.fullName, StringComparison.OrdinalIgnoreCase)))
                .Select(r => new TodayItem
                {
                    key = r.key,
                    name = r.name,
                    fullName = r.fullName,
                    categoryName = r.categoryName,
                    description = r.description,
                    tagName = r.Version,
                    kind = "favorite"
                }).ToList();

            AddTab("全部 (" + all.Count + ")", "all", all);
            AddTab("新增 (" + (added != null ? added.Count : 0) + ")", "added", added ?? new List<TodayItem>());
            AddTab("更新 (" + (updated != null ? updated.Count : 0) + ")", "updated", updated ?? new List<TodayItem>());
            AddTab("重点收藏 (" + favs.Count + ")", "favorites", favs);
            Controls.Add(tabs);
        }

        private void AddTab(string title, string key, List<TodayItem> items)
        {
            var page = new TabPage(title) { BackColor = Theme.Bg };
            var lv = new ListView
            {
                Dock = DockStyle.Fill,
                View = View.Details,
                FullRowSelect = true,
                BackColor = Theme.Panel,
                ForeColor = Theme.Text,
                BorderStyle = BorderStyle.None,
                Font = Theme.Base
            };
            lv.Columns.Add("插件", 230);
            lv.Columns.Add("分类", 140);
            lv.Columns.Add("版本", 150);
            lv.Columns.Add("说明", 300);
            foreach (var it in items)
            {
                var row = new ListViewItem(it.name ?? "");
                row.SubItems.Add(it.categoryName ?? "");
                row.SubItems.Add(it.kind == "favorite" ? "最新 " + (it.tagName ?? "-") : (string.IsNullOrEmpty(it.previousTag) ? "新版本 " + (it.tagName ?? "-") : it.previousTag + " → " + (it.tagName ?? "-")));
                row.SubItems.Add(Trim(it.description, 60));
                row.Tag = it;
                lv.Items.Add(row);
            }
            lv.DoubleClick += (s, e) =>
            {
                if (lv.SelectedItems.Count == 0) return;
                var it = lv.SelectedItems[0].Tag as TodayItem;
                if (it == null) return;
                try { Process.Start(new ProcessStartInfo("https://github.com/" + it.fullName) { UseShellExecute = true }); } catch { }
            };
            page.Controls.Add(lv);
            tabs.TabPages.Add(page);
            lists[key] = lv;
        }

        private static string Trim(string v, int len)
        {
            if (string.IsNullOrEmpty(v)) return "";
            return v.Length <= len ? v : v.Substring(0, len) + "…";
        }
    }

    // ================= 下载记录 =================
    public class HistoryForm : Form
    {
        private readonly ListView lv;

        public HistoryForm()
        {
            Text = "下载记录";
            Width = 900;
            Height = 560;
            StartPosition = FormStartPosition.CenterParent;
            BackColor = Theme.Bg;
            ForeColor = Theme.Text;
            Font = Theme.Base;
            lv = new ListView
            {
                Dock = DockStyle.Fill,
                View = View.Details,
                FullRowSelect = true,
                BackColor = Theme.Panel,
                ForeColor = Theme.Text,
                BorderStyle = BorderStyle.None,
                Font = Theme.Base
            };
            lv.Columns.Add("时间", 160);
            lv.Columns.Add("插件", 220);
            lv.Columns.Add("文件", 330);
            lv.Columns.Add("大小", 90);
            Controls.Add(lv);
            LoadHistory();
        }

        private void LoadHistory()
        {
            try
            {
                var res = Api.Get<Dictionary<string, object>>("/api/download-history");
                if (res != null && res.ContainsKey("history") && res["history"] is object[])
                {
                    foreach (var raw in (object[])res["history"])
                    {
                        var d = raw as Dictionary<string, object>;
                        if (d == null) continue;
                        var row = new ListViewItem(Str(d, "date"));
                        row.SubItems.Add(Str(d, "repoName"));
                        row.SubItems.Add(Str(d, "fileName"));
                        row.SubItems.Add(Str(d, "sizeText"));
                        lv.Items.Add(row);
                    }
                }
            }
            catch (Exception ex)
            {
                MessageBox.Show("读取下载记录失败：" + ex.Message, "错误", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }

        private static string Str(Dictionary<string, object> d, string key)
        {
            return d.ContainsKey(key) && d[key] != null ? d[key].ToString() : "";
        }
    }
}
