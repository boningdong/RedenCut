using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

internal static class Prerequisite {
    [DllImport("kernel32.dll")]
    static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")]
    static extern IntPtr GetThreadDesktop(uint thread);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern bool GetUserObjectInformation(IntPtr desktop, int index, out int value,
                                                int length, out int needed);

    internal static string Text(string english, string chinese) {
        return CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "zh" ? chinese : english;
    }

    static bool Interactive() {
        if (!Environment.UserInteractive) return false;
        // A visible station can contain an inactive desktop. Query our own borrowed handle.
        const int UOI_IO = 6;
        IntPtr desktop = GetThreadDesktop(GetCurrentThreadId());
        int receiving, needed;
        return desktop != IntPtr.Zero &&
            GetUserObjectInformation(desktop, UOI_IO, out receiving, sizeof(int), out needed) &&
            receiving == 1;
    }

    internal static Outcome Probe() {
        var start = new ProcessStartInfo(Application.ExecutablePath, "probe") {
            UseShellExecute = false, WorkingDirectory = Environment.SystemDirectory
        };
        using (var child = Process.Start(start)) {
            if (!child.WaitForExit(15000)) {
                child.Kill(); // Only our own read-only probe, never the servicing process.
                return Outcome.Infrastructure;
            }
            var code = (Outcome)child.ExitCode;
            if (code != Outcome.Absent && code != Outcome.Ready && code != Outcome.Unmet)
                return Outcome.Infrastructure;
            return code;
        }
    }

    static string Guidance(Outcome result) {
        switch (result) {
            case Outcome.Restart:
                return Text("Restart Windows manually and rerun Setup.", "请手动重启 Windows 后重新安装。");
            case Outcome.Transfer:
                return Text("Download failed. Check your connection or ask IT to provision Microsoft Visual C++ v14 x64 offline and rerun Setup.",
                            "下载失败。请检查网络连接，或让管理员离线安装 Microsoft Visual C++ v14 x64 后重试。");
            case Outcome.Trust:
                return Text("Microsoft Setup could not be verified. Nothing was launched. Contact IT.",
                            "无法验证 Microsoft 安装程序。未启动安装。请联系管理员。");
            case Outcome.Servicing:
            case Outcome.RebootInitiated:
                return Text("Check Microsoft Setup and restart status before retrying. Contact IT if unsure.",
                            "请先检查 Microsoft 安装程序和重启状态，再重试。如有疑问，请联系管理员。");
            default:
                return Text("Ask IT to install or repair Microsoft Visual C++ v14 x64 14.52.37029.0 or later, then rerun Setup.",
                            "请联系管理员安装或修复 Microsoft Visual C++ v14 x64 14.52.37029.0 或更新版本后重试。");
        }
    }

    static Outcome Offer() {
        const string title = "RedenCut Setup";
        string message = Text(
            "Speech requires Microsoft Visual C++ v14 x64 14.52.37029.0. Download from download.visualstudio.microsoft.com and open Microsoft Setup? This changes shared software for all users. Microsoft will ask for separate license acceptance and may request administrator access or a restart. Offline: ask IT to provision the runtime and rerun Setup.",
            "语音功能需要 Microsoft Visual C++ v14 x64 14.52.37029.0。是否从 download.visualstudio.microsoft.com 下载并打开 Microsoft 安装程序？这将更改所有用户的共享组件。请单独确认 Microsoft 许可条款，可能需要管理员授权或重新启动。离线时请联系管理员安装组件后重试。");
        if (MessageBox.Show(message, title, MessageBoxButtons.OKCancel, MessageBoxIcon.Question,
                            MessageBoxDefaultButton.Button2) != DialogResult.OK) return Outcome.Cancel;
        using (var cancel = new CancellationTokenSource())
        using (var worker = new BackgroundWorker())
        using (var window = new Form { Text = title, Width = 450, Height = 150,
                                       StartPosition = FormStartPosition.CenterScreen }) {
            var label = new Label { Text = Text("Downloading and verifying…", "正在下载并验证…"), Dock = DockStyle.Top };
            var button = new Button { Text = Text("Cancel", "取消"), Dock = DockStyle.Bottom };
            var progress = new ProgressBar { Style = ProgressBarStyle.Marquee, Dock = DockStyle.Top };
            window.Controls.AddRange(new Control[] { progress, label, button });
            window.CancelButton = button;
            bool finished = false, servicing = false;
            Outcome result = Outcome.Infrastructure;
            button.Click += delegate { cancel.Cancel(); };
            window.FormClosing += delegate(object sender, FormClosingEventArgs args) {
                args.Cancel = !finished;
                if (!servicing && !finished) cancel.Cancel();
            };
            worker.DoWork += delegate(object sender, DoWorkEventArgs args) {
                args.Result = Acquisition.Run(cancel.Token, delegate {
                    window.Invoke((Action)delegate {
                        servicing = true;
                        button.Enabled = false;
                        label.Text = Text("Continue in Microsoft Setup.", "请在 Microsoft 安装程序中继续。");
                    });
                });
            };
            worker.RunWorkerCompleted += delegate(object sender, RunWorkerCompletedEventArgs args) {
                if (args.Error == null) result = (Outcome)args.Result;
                finished = true;
                window.Close();
            };
            window.Shown += delegate { worker.RunWorkerAsync(); };
            window.ShowDialog();
            return result;
        }
    }

    static Outcome Check(bool interactive) {
        Outcome result = Probe();
        bool canPrompt = interactive && Interactive();
#if INERT_FIXTURE
        Fixture.RecordMode(interactive, canPrompt);
#endif
        if (!canPrompt) return result == Outcome.Absent ? Outcome.Unmet : result;
        if (result == Outcome.Absent) {
#if INERT_FIXTURE
            result = Fixture.Interact();
#else
            // No production acquisition entry point until independent activation.
            result = Outcome.Unmet;
#endif
        }
        if (result != Outcome.Ready && result != Outcome.Cancel && Interactive()) {
            string message = Text("RedenCut was not installed. ", "未安装 RedenCut。") + Guidance(result);
            MessageBox.Show(message + " (" + (int)result + ")", "RedenCut Setup");
        }
        return result;
    }

    [STAThread]
    static int Main(string[] args) {
        try {
            if (args.Length != 1 || !SystemProbe.Native()) return (int)Outcome.Infrastructure;
#if INERT_FIXTURE
            if (args[0] == "selftest") return Fixture.SelfTest();
            if (args[0] == "standin") return Fixture.Service();
            if (args[0] == "probe") return (int)Fixture.Observation();
#else
            if (args[0] == "probe") return (int)SystemProbe.Run();
#endif
            if (args[0] != "detect" && args[0] != "interactive") return (int)Outcome.Infrastructure;
            return (int)Check(args[0] == "interactive");
        } catch (Exception) { return (int)Outcome.Infrastructure; }
    }

#if INERT_FIXTURE
    internal static Outcome FixtureOffer() { return Offer(); }
#endif
}
