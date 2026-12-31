using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Threading;

internal static class Acquisition {
    const string Source = "https://download.visualstudio.microsoft.com/download/pr/78d061c5-9ef3-42ab-98ed-3309d1095dc4/9C02C9ED120F671B900E6B9471D890E3B2414117A7E53F4AE2E855466FA2B7C9/VC_redist.x64.exe";
    const string Digest = "9C02C9ED120F671B900E6B9471D890E3B2414117A7E53F4AE2E855466FA2B7C9";
    const int Size = 18863624;
    internal const string InstallArguments = "/install /norestart";

    // Building a launch description grants no permission to run it.
    internal static ProcessStartInfo InstallPlan(string protectedPath) {
        if (!Path.IsPathRooted(protectedPath) || Path.GetFullPath(protectedPath) != protectedPath)
            throw new InvalidDataException();
        return new ProcessStartInfo(protectedPath, InstallArguments) {
            UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(protectedPath)
        };
    }

    internal static void CheckResponse(HttpStatusCode status, string uri, long length) {
        if (status != HttpStatusCode.OK || uri != Source || length != Size)
            throw new InvalidDataException();
    }

    internal static string Hash(Stream input) {
        input.Position = 0;
        using (var sha = SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(input)).Replace("-", "");
    }

    // Dormant until live integration has separate clearance. No alternate URLs.
    static void Download(Stream output, CancellationToken token) {
        var request = (HttpWebRequest)WebRequest.Create(Source);
        request.AllowAutoRedirect = false;
        request.UseDefaultCredentials = false;
        request.Proxy = null;
        request.Timeout = request.ReadWriteTimeout = 15000;
        using (var deadline = CancellationTokenSource.CreateLinkedTokenSource(token))
        using (deadline.Token.Register(request.Abort)) {
            deadline.CancelAfter(120000);
            using (var response = (HttpWebResponse)request.GetResponse()) {
                CheckResponse(response.StatusCode, response.ResponseUri.AbsoluteUri, response.ContentLength);
                using (var input = response.GetResponseStream()) {
                    byte[] buffer = new byte[65536];
                    int count;
                    while ((count = input.Read(buffer, 0, buffer.Length)) != 0) {
                        deadline.Token.ThrowIfCancellationRequested();
                        if (output.Length + count > Size) throw new InvalidDataException();
                        output.Write(buffer, 0, count);
                    }
                    if (output.Length != Size) throw new EndOfStreamException();
                }
            }
        }
    }

    internal static void Verify(string path, FileStream locked) {
        if (Hash(locked) != Digest) throw new InvalidDataException();
        var info = FileVersionInfo.GetVersionInfo(path);
        if (info.ProductName != "Microsoft Visual C++ v14 Redistributable (x64) - 14.52.37029" ||
            info.CompanyName != "Microsoft Corporation" || info.FileVersion != "14.52.37029.0" ||
            info.ProductVersion != "14.52.37029.0") throw new InvalidDataException();
        Trust.Verify(path);
    }

    static string PrivateDirectory() {
        string path = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N"));
        var acl = new DirectorySecurity();
        acl.SetAccessRuleProtection(true, false);
        acl.AddAccessRule(new FileSystemAccessRule(WindowsIdentity.GetCurrent().User,
            FileSystemRights.FullControl, InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit,
            PropagationFlags.None, AccessControlType.Allow));
        if (Directory.Exists(path)) throw new IOException();
        Directory.CreateDirectory(path, acl);
        return path;
    }

    internal static Outcome Run(CancellationToken token, Action handoff) {
#if !INERT_FIXTURE
        return Outcome.Unmet;
#else
        string folder = PrivateDirectory();
        string path = Path.Combine(folder, "Setup.exe");
        bool active = false, created = false;
        Outcome error = Outcome.Transfer;
        try {
            using (var output = File.Open(path, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                created = true;
                Fixture.Transfer(output, token);
            }
            error = Outcome.Trust;
            using (var guard = new PathGuard(path)) {
                token.ThrowIfCancellationRequested();
                Fixture.Verify(path, guard.File, token);
                token.ThrowIfCancellationRequested();
                Outcome state = Prerequisite.Probe();
                if (state != Outcome.Absent) return state;
                using (var controller = Process.GetCurrentProcess())
                    if (!SystemProbe.Released(controller)) return Outcome.Infrastructure;
                handoff();
                token.ThrowIfCancellationRequested();
                guard.Recheck();
                error = Outcome.Infrastructure;
                var plan = InstallPlan(path);
                plan.Arguments = "standin";
                using (var child = Process.Start(plan)) {
                    active = true;
                    child.WaitForExit();
                    active = false;
                    return RuntimePolicy.Completion(child.ExitCode, Prerequisite.Probe);
                }
            }
        } catch (Exception) {
            return token.IsCancellationRequested ? Outcome.Cancel : error;
        } finally {
            if (!active) {
                if (created) File.Delete(path);
                Directory.Delete(folder);
            }
        }
#endif
    }
}
