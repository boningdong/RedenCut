#if INERT_FIXTURE
using System;
using System.IO;
using System.Net;
using System.Security.Cryptography.X509Certificates;
using System.Threading;

// Inject inputs only at the transport and Windows certificate-provider boundaries.
// No connection, trust-store changes, replacement URL or positive trust override.
internal static class NativeFaults {
    sealed class TimeoutStream : MemoryStream {
        public override int Read(byte[] buffer, int offset, int count) {
            throw new WebException("Fixture timeout", WebExceptionStatus.Timeout);
        }
    }

    internal static void Transfer(string scenario, Stream output, CancellationToken token) {
        switch (scenario) {
            case "redirect":
                Acquisition.CheckResponse(HttpStatusCode.Redirect, Acquisition.Source, Acquisition.Size);
                break;
            case "oversize":
                Acquisition.CheckResponse(HttpStatusCode.OK, Acquisition.Source, Acquisition.Size + 1);
                break;
            case "short":
            case "timeout":
                Acquisition.CheckResponse(HttpStatusCode.OK, Acquisition.Source, Acquisition.Size);
                using (var input = scenario == "short" ? new MemoryStream(new byte[1]) : new TimeoutStream())
                    Acquisition.CopyResponse(input, output, token);
                break;
        }
    }

    internal static void Signature(string scenario) {
        switch (scenario) {
            case "signer": Trust.RequireSigner(false, "Other publisher", true); break;
            case "timestamp": Trust.RequireSigner(false, "Microsoft Corporation", false); break;
            case "revoked":
            case "unknown-revocation":
                var status = scenario == "revoked" ? X509ChainStatusFlags.Revoked :
                    X509ChainStatusFlags.RevocationStatusUnknown;
                Trust.RequireChain(false, new[] { new X509ChainStatus { Status = status } });
                break;
        }
    }

    static void Reject<T>(Action action) where T : Exception {
        try { action(); }
        catch (T) { return; }
        throw new InvalidOperationException("Unsafe acceptance of " + typeof(T).Name);
    }

    internal static void WindowsBoundaries() {
        string temp = Environment.GetEnvironmentVariable("TMP");
        try {
            Environment.SetEnvironmentVariable("TMP", @"C:\Fixture\junction");
            Reject<InvalidDataException>(() => { using (new PathGuard()) {} });
        } finally { Environment.SetEnvironmentVariable("TMP", temp); }
        using (var image = new BinaryReader(File.OpenRead(Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.SystemX86), "version.dll"))))
            Reject<InvalidDataException>(() => SystemProbe.RequireX64(image));

        // Simulate replacement after releasing the read lock. Never delete the substitute.
        var guard = new PathGuard();
        string saved = guard.Target + ".original";
        using (guard) {
            guard.Receive(stream => stream.WriteByte(1));
            guard.File.Dispose();
            File.Move(guard.Target, saved);
            File.WriteAllText(guard.Target, "foreign");
            Reject<InvalidDataException>(guard.Recheck);
        }
        if (!guard.CleanupFailed || File.ReadAllText(guard.Target) != "foreign")
            throw new InvalidOperationException("Replacement not preserved");
        File.Delete(guard.Target);
        File.Delete(saved);
        Directory.Delete(Path.GetDirectoryName(saved));
    }

    internal static void SelfTest() {
        Acquisition.CheckResponse(HttpStatusCode.OK, Acquisition.Source, Acquisition.Size);
        Reject<InvalidDataException>(() => Acquisition.CheckResponse(HttpStatusCode.OK, "", Acquisition.Size));
        foreach (string fault in new[] { "redirect", "oversize" })
            Reject<InvalidDataException>(() => Transfer(fault, Stream.Null, CancellationToken.None));
        Reject<EndOfStreamException>(() => Transfer("short", Stream.Null, CancellationToken.None));
        Reject<WebException>(() => Transfer("timeout", Stream.Null, CancellationToken.None));
        Trust.RequireSigner(false, "Microsoft Corporation", true);
        Trust.RequireChain(true, new X509ChainStatus[0]);
        foreach (string fault in new[] { "signer", "timestamp", "revoked", "unknown-revocation" })
            Reject<InvalidDataException>(() => Signature(fault));
        Reject<InvalidDataException>(() => Trust.RequireChain(true, new[] {
            new X509ChainStatus { Status = X509ChainStatusFlags.OfflineRevocation }
        }));
    }
}
#endif
