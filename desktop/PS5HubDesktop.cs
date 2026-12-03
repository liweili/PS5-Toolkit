using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace PS5Hub
{
    /// <summary>本地数据服务（Node.js）生命周期管理</summary>
    internal static class Backend
    {
        public const string Base = "http://127.0.0.1:8123";
        private static Process proc;

        public static bool IsAlive()
        {
            try
            {
                using (var wc = new WebClient())
                {
                    wc.Proxy = null;
                    string s = wc.DownloadString(Base + "/api/ping");
                    return s != null && s.IndexOf("ok", StringComparison.OrdinalIgnoreCase) >= 0;
                }
            }
            catch { return false; }
        }

        public static void EnsureRunning()
        {
            if (IsAlive()) return;

            string root = AppDomain.CurrentDomain.BaseDirectory;
            string node = Path.Combine(root, "node.exe");
            if (!File.Exists(node)) node = @"C:\Program Files\nodejs\node.exe";
            if (!File.Exists(node)) throw new Exception("未找到 node.exe，请重新安装本软件。");

            string script = Path.Combine(root, "local", "scripts", "server.js");
            if (!File.Exists(script)) throw new Exception("未找到本地服务脚本：" + script);

            var psi = new ProcessStartInfo(node, "--use-system-ca \"" + script + "\"")
            {
                WorkingDirectory = root,
                UseShellExecute = false,
                CreateNoWindow = true
            };
            proc = Process.Start(psi);

            for (int i = 0; i < 80; i++)
            {
                Thread.Sleep(250);
                if (IsAlive()) return;
            }
            throw new Exception("本地数据服务启动超时，请检查安装是否完整。");
        }

        public static void Stop()
        {
            try { if (proc != null && !proc.HasExited) proc.Kill(); } catch { }
        }
    }

    /// <summary>主窗口：内嵌浏览器内核承载原界面，独立桌面窗口</summary>
    internal class MainForm : Form
    {
        private readonly WebView2 web;
        private readonly Label splash;

        public string SelfTestReport { get; private set; }

        public MainForm()
        {
            Text = "PS5 插件更新中心";
            Width = 1440;
            Height = 900;
            MinimumSize = new Size(1024, 660);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(15, 17, 21);
            Font = new Font("Microsoft YaHei UI", 9F);

            string iconPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app.ico");
            if (File.Exists(iconPath)) { try { Icon = new Icon(iconPath); } catch { } }

            splash = new Label
            {
                Text = "正在启动本地数据服务…",
                Dock = DockStyle.Fill,
                TextAlign = ContentAlignment.MiddleCenter,
                ForeColor = Color.FromArgb(160, 170, 185),
                BackColor = Color.FromArgb(15, 17, 21)
            };
            Controls.Add(splash);

            web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(15, 17, 21) };
            Controls.Add(web);
            web.BringToFront();

            Load += async (s, e) =>
            {
                Program.Dbg("load", "begin");
                RestoreWindow();
                Program.Dbg("load", "bounds=" + Bounds + " state=" + WindowState);
                try
                {
                    string dataDir = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                        "PS5-Plugin-Hub", "webview-data");
                    Directory.CreateDirectory(dataDir);
                    Program.Dbg("load", "dataDir=" + dataDir);
                    var env = await CoreWebView2Environment.CreateAsync(null, dataDir);
                    Program.Dbg("load", "env ready");
                    await web.EnsureCoreWebView2Async(env);
                    Program.Dbg("load", "webview ready");

                    web.CoreWebView2.Settings.IsStatusBarEnabled = false;
                    web.CoreWebView2.Settings.AreDevToolsEnabled = false;
                    web.CoreWebView2.Settings.IsZoomControlEnabled = true;

                    web.CoreWebView2.NewWindowRequested += (a, b) =>
                    {
                        b.Handled = true;
                        try { Process.Start(b.Uri); } catch { }
                    };
                    web.CoreWebView2.NavigationCompleted += (a, b) =>
                    {
                        splash.Visible = false;
                        SelfTestReport = b.IsSuccess ? "page loaded: " + web.Source
                                                     : "page failed: " + (b.WebErrorStatus.ToString());
                        if (!b.IsSuccess) WebError(b.WebErrorStatus.ToString());
                    };

                    web.Source = new Uri(Backend.Base + "/");
                }
                catch (Exception ex)
                {
                    Program.Dbg("load-ex", ex.ToString());
                    splash.Text = "界面初始化失败：" + ex.Message;
                }
            };
        }

        private void WebError(string status)
        {
            splash.Visible = true;
            splash.Text = "页面加载失败：" + status + "\r\n请关闭窗口后重新打开。";
        }

        private static string StateFile
        {
            get
            {
                return Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "PS5-Plugin-Hub", "window.txt");
            }
        }

        /// <summary>恢复上次的窗口位置与大小</summary>
        private void RestoreWindow()
        {
            try
            {
                if (!File.Exists(StateFile)) return;
                string[] p = File.ReadAllText(StateFile).Split(',');
                if (p.Length < 5) return;
                int x, y, w, h;
                if (!int.TryParse(p[0], out x) || !int.TryParse(p[1], out y) ||
                    !int.TryParse(p[2], out w) || !int.TryParse(p[3], out h)) return;

                var rect = new Rectangle(x, y, w, h);
                bool onScreen = false;
                foreach (var s in Screen.AllScreens)
                {
                    if (s.WorkingArea.IntersectsWith(rect)) { onScreen = true; break; }
                }
                if (!onScreen) return;
                if (w < MinimumSize.Width || h < MinimumSize.Height) return;

                StartPosition = FormStartPosition.Manual;
                Bounds = rect;
                if (p[4].Trim() == "1") WindowState = FormWindowState.Maximized;
            }
            catch { }
        }

        /// <summary>关闭时记录当前窗口位置、大小与最大化状态</summary>
        private void SaveWindow()
        {
            try
            {
                Rectangle b = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
                Directory.CreateDirectory(Path.GetDirectoryName(StateFile));
                File.WriteAllText(StateFile, string.Join(",", new[] {
                    b.X.ToString(), b.Y.ToString(), b.Width.ToString(), b.Height.ToString(),
                    WindowState == FormWindowState.Maximized ? "1" : "0"
                }));
            }
            catch { }
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            SaveWindow();
            base.OnFormClosing(e);
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            base.OnFormClosed(e);
            if (SelfTestReport == null) Backend.Stop();
        }
    }

    internal static class Program
    {
        private static Mutex mutex;

        public static void Dbg(string tag, string msg)
        {
            try
            {
                File.AppendAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "crash.log"),
                    DateTime.Now.ToString("HH:mm:ss") + " [" + tag + "] " + msg + "\r\n");
            }
            catch { }
        }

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
                try
                {
                    int self = Process.GetCurrentProcess().Id;
                    foreach (var p in Process.GetProcessesByName("PS5HubDesktop"))
                    {
                        if (p.Id == self || p.MainWindowHandle == IntPtr.Zero) continue;
                        ShowWindow(p.MainWindowHandle, 9);
                        SetForegroundWindow(p.MainWindowHandle);
                        break;
                    }
                }
                catch { }
                return;
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.ThreadException += (s, e) => Program.Dbg("ui-ex", e.Exception.ToString());
            AppDomain.CurrentDomain.UnhandledException += (s, e) => Program.Dbg("domain-ex", Convert.ToString(e.ExceptionObject));

            try { Backend.EnsureRunning(); }
            catch (Exception ex)
            {
                MessageBox.Show(ex.Message, "启动失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            var args = Environment.GetCommandLineArgs();
            if (Array.IndexOf(args, "--selftest") >= 0) { RunSelfTest(); return; }

            Application.Run(new MainForm());
            Backend.Stop();
        }

        /// <summary>自检：加载页面并报告结果，用于安装后验证</summary>
        private static void RunSelfTest()
        {
            var log = new StringBuilder();
            var f = new MainForm();
            var timer = new System.Windows.Forms.Timer { Interval = 9000 };
            timer.Tick += (s, e) =>
            {
                timer.Stop();
                log.AppendLine("ping=" + Backend.IsAlive());
                log.AppendLine(f.SelfTestReport ?? "no navigation completed");
                log.AppendLine(f.SelfTestReport != null && f.SelfTestReport.StartsWith("page loaded") ? "ALL PASS" : "FAIL");
                try
                {
                    File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "selftest.log"),
                        log.ToString(), Encoding.UTF8);
                }
                catch { }
                f.Close();
            };
            f.Shown += (s, e) => { Program.Dbg("selftest", "shown"); timer.Start(); };
            Application.Run(f);
        }
    }
}
