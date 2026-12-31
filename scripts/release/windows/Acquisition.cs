using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Threading;

internal static class Acquisition {
    internal const string Source = "https://download.visualstudio.microsoft.com/download/pr/78d061c5-9ef3-42ab-98ed-3309d1095dc4/9C02C9ED120F671B900E6B9471D890E3B2414117A7E53F4AE2E855466FA2B7C9/VC_redist.x64.exe";
    const string Digest = "9C02C9ED120F671B900E6B9471D890E3B2414117A7E53F4AE2E855466FA2B7C9";
    internal const int Size = 18863624;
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
        if (status != HttpStatusCode.OK || uri != Source || length > Size || length < 0)
            throw new InvalidDataException();
        if (length < Size) throw new EndOfStreamException();
    }

    internal static void CopyResponse(Stream input, Stream output, CancellationToken deadline) {
        byte[] buffer = new byte[65536];
        int count;
        while ((count = input.Read(buffer, 0, buffer.Length)) != 0) {
            deadline.ThrowIfCancellationRequested();
            if (output.Length + count > Size) throw new InvalidDataException();
            output.Write(buffer, 0, count);
        }
        if (output.Length != Size) throw new EndOfStreamException();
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
                using (var input = response.GetResponseStream())
                    CopyResponse(input, output, deadline.Token);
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

    internal static Outcome Run(CancellationToken token, Action handoff) {
#if !INERT_FIXTURE
        return Outcome.Unmet;
#else
        var guard = new PathGuard();
        Outcome result;
        using (guard) result = RunFixture(guard, token, handoff);
        if (guard.CleanupFailed) {
            Fixture.ReportCleanupFailure();
            if (result == Outcome.Ready) return Outcome.Infrastructure;
        }
        return result;
#endif
    }

#if INERT_FIXTURE
    static Outcome RunFixture(PathGuard guard, CancellationToken token, Action handoff) {
        Outcome error = Outcome.Transfer;
        try {
            guard.Receive(output => Fixture.Transfer(output, token));
            error = Outcome.Trust;
            token.ThrowIfCancellationRequested();
            Fixture.Verify(guard.Target, guard.File, token);
            token.ThrowIfCancellationRequested();
            Outcome state = Prerequisite.Probe();
            if (state != Outcome.Absent) return state;
            using (var controller = Process.GetCurrentProcess())
                if (!SystemProbe.Released(controller)) return Outcome.Infrastructure;
            handoff();
            token.ThrowIfCancellationRequested();
            guard.Recheck();
            error = Outcome.Infrastructure;
            var plan = InstallPlan(guard.Target);
            plan.Arguments = "standin";
            Fixture.ConfigureLaunch(plan);
            using (var child = Process.Start(plan)) {
                error = Outcome.Servicing;
                WaitForCompletion(child);
                return RuntimePolicy.Completion(child.ExitCode, Prerequisite.Probe);
            }
        } catch (InvalidDataException) { return Outcome.Trust; }
        catch (Exception) {
            return token.IsCancellationRequested ? Outcome.Cancel : error;
        }
    }

    // Do not leave the guard's scope after an interrupted wait. Retain the original
    // process handle (never reacquire by PID) and only proceed after verified exit.
    static void WaitForCompletion(Process child) {
        try {
            Fixture.BeforeWait();
            child.WaitForExit();
            return;
        } catch (Exception) {
            for (;;) {
                try { if (child.HasExited) return; }
                catch (System.ComponentModel.Win32Exception) { }
                catch (InvalidOperationException) { }
                Thread.Sleep(100);
            }
        }
    }
#endif
}
