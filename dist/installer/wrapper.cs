using System;
using System.IO;
using System.IO.Compression;
using System.Diagnostics;
using System.Reflection;
using System.Windows.Forms;

namespace PS5PluginHub
{
    internal static class Program
    {
        private static readonly string InstallDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "PS5-Plugin-Hub");

        [STAThread]
        private static void Main(string[] args)
        {
            try
            {
                string exePath = Assembly.GetExecutingAssembly().Location;
                byte[] exeData = File.ReadAllBytes(exePath);

                // 拼接在 exe 尾部的 ZIP：定位第一个 PK\x03\x04
                int zipStart = -1;
                for (int i = 0; i < exeData.Length - 4; i++)
                {
                    if (exeData[i] == 0x50 && exeData[i + 1] == 0x4B &&
                        exeData[i + 2] == 0x03 && exeData[i + 3] == 0x04)
                    {
                        zipStart = i;
                        break;
                    }
                }
                if (zipStart < 0)
                {
                    MessageBox.Show("安装包数据不完整，请重新下载。", "PS5 插件更新中心",
                        MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return;
                }

                byte[] zipBytes = new byte[exeData.Length - zipStart];
                Array.Copy(exeData, zipStart, zipBytes, 0, zipBytes.Length);

                Directory.CreateDirectory(InstallDir);
                StopInstalledProcesses();

                string tempZip = Path.Combine(Path.GetTempPath(),
                    "ps5-hub-" + Guid.NewGuid().ToString("N") + ".zip");
                File.WriteAllBytes(tempZip, zipBytes);
                try
                {
                    using (ZipArchive archive = ZipFile.OpenRead(tempZip))
                    {
                        foreach (ZipArchiveEntry entry in archive.Entries)
                        {
                            if (entry.FullName.EndsWith("/") || entry.FullName.EndsWith("\\"))
                                continue;

                            string destPath = Path.Combine(InstallDir, entry.FullName);
                            string destDir = Path.GetDirectoryName(destPath);
                            if (!Directory.Exists(destDir)) Directory.CreateDirectory(destDir);

                            // 与安装器一致：用户数据与已同步的页面数据不覆盖，避免升级后数据回退
                            string rel = entry.FullName.Replace('/', '\\');
                            if ((rel.StartsWith("local\\downloads\\", StringComparison.OrdinalIgnoreCase) ||
                                rel.StartsWith("local\\logs\\", StringComparison.OrdinalIgnoreCase) ||
                                rel.StartsWith("local\\state\\", StringComparison.OrdinalIgnoreCase) ||
                                rel.StartsWith("local\\site\\data\\", StringComparison.OrdinalIgnoreCase)) &&
                                File.Exists(destPath))
                                continue;

                            ExtractEntry(entry, destPath);
                        }
                    }
                }
                finally
                {
                    try { File.Delete(tempZip); } catch { }
                }

                // 清理腾位过程中留下的 .old 文件
                try
                {
                    foreach (string oldFile in Directory.GetFiles(InstallDir, "*.old", SearchOption.AllDirectories))
                    {
                        try { File.Delete(oldFile); } catch { }
                    }
                }
                catch { }

                string desktopExe = Path.Combine(InstallDir, "PS5HubDesktop.exe");
                if (File.Exists(desktopExe))
                {
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = desktopExe,
                        WorkingDirectory = InstallDir,
                        UseShellExecute = true
                    });
                }
                else
                {
                    string startBat = Path.Combine(InstallDir, "start.bat");
                    if (File.Exists(startBat))
                    {
                        Process.Start(new ProcessStartInfo
                        {
                            FileName = "cmd.exe",
                            Arguments = "/c start \"\" \"" + startBat + "\"",
                            WorkingDirectory = InstallDir,
                            UseShellExecute = false,
                            CreateNoWindow = true
                        });
                    }
                    else
                    {
                        MessageBox.Show("解压完成，但未找到主程序，请重新下载安装包。", "PS5 插件更新中心",
                            MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    }
                }
            }
            catch (Exception ex)
            {
                string logPath = Path.Combine(Path.GetTempPath(), "ps5-hub-error.log");
                try { File.WriteAllText(logPath, ex.ToString()); } catch { }
                MessageBox.Show("启动失败：" + ex.Message + "\n\n日志：" + logPath,
                    "PS5 插件更新中心", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        /// <summary>解压单个文件；被占用时停止进程、改名腾位并重试</summary>
        private static void ExtractEntry(ZipArchiveEntry entry, string destPath)
        {
            try { entry.ExtractToFile(destPath, true); return; }
            catch (IOException) { }

            StopInstalledProcesses();

            for (int i = 0; i < 6; i++)
            {
                try { entry.ExtractToFile(destPath, true); return; }
                catch (IOException)
                {
                    try
                    {
                        if (File.Exists(destPath))
                        {
                            string oldPath = destPath + ".old";
                            if (File.Exists(oldPath)) File.Delete(oldPath);
                            File.Move(destPath, oldPath);
                        }
                    }
                    catch { }
                    System.Threading.Thread.Sleep(700);
                }
            }
            entry.ExtractToFile(destPath, true);
        }

        /// <summary>停止正在运行的桌面程序与本地 node 服务，避免文件占用</summary>
        private static void StopInstalledProcesses()
        {
            try
            {
                foreach (Process p in Process.GetProcessesByName("PS5HubDesktop"))
                {
                    try { p.Kill(); } catch { }
                }
            }
            catch { }

            try
            {
                using (var searcher = new System.Management.ManagementObjectSearcher(
                    "SELECT ProcessId,CommandLine FROM Win32_Process WHERE Name='node.exe'"))
                {
                    foreach (System.Management.ManagementObject mo in searcher.Get())
                    {
                        string cmd = Convert.ToString(mo["CommandLine"]);
                        if (string.IsNullOrEmpty(cmd)) continue;
                        if (cmd.IndexOf(InstallDir, StringComparison.OrdinalIgnoreCase) >= 0 ||
                            cmd.IndexOf("local\\scripts\\server.js", StringComparison.OrdinalIgnoreCase) >= 0 ||
                            cmd.IndexOf("local/scripts/server.js", StringComparison.OrdinalIgnoreCase) >= 0)
                        {
                            try { Process.GetProcessById(Convert.ToInt32(mo["ProcessId"])).Kill(); } catch { }
                        }
                    }
                }
            }
            catch { }

            System.Threading.Thread.Sleep(1200);
        }
    }
}
