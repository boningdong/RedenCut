#if INERT_FIXTURE
using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Threading;
using Microsoft.Win32;

internal static class Fixture {
    const string Root = @"C:\Fixture\";
    static string Scenario { get { return File.ReadAllText(Root + "case").Trim(); } }
    static string Executable { get { return Process.GetCurrentProcess().MainModule.FileName; } }
    static void Log(string text) { File.AppendAllText(Root + "trace", text + "\r\n"); }
    static void Assert(bool condition) { if (!condition) throw new InvalidOperationException(); }

    internal static Outcome Observation() {
        Log("child " + Process.GetCurrentProcess().Id + " " + Scenario);
        if (File.Exists(Root + "changed")) {
            if (Scenario == "race-ready") return Outcome.Ready;
            if (Scenario == "race-invalid") return Outcome.Unmet;
        }
        if (Scenario == "ready" || (Scenario == "success" && File.Exists(Root + "done")))
            return RuntimePolicy.Decide(RuntimePolicy.Registration, null, RuntimePolicy.Cpp, RuntimePolicy.OpenMp);
        if (Scenario == "invalid") return Outcome.Unmet;
        if (Scenario == "crash") return (Outcome)0;
        return SystemProbe.Run();
    }

    internal static Outcome Interact() {
        Log("interactive");
        return Prerequisite.FixtureOffer();
    }

    internal static void Transfer(Stream output, CancellationToken token) {
        Log("transfer " + ((FileStream)output).Name);
        if (Scenario == "offline") throw new IOException();
        if (Scenario == "cancel-transfer") token.WaitHandle.WaitOne(15000);
        token.ThrowIfCancellationRequested();
        using (var source = File.OpenRead(Executable)) source.CopyTo(output);
    }

    internal static void Verify(string path, FileStream locked, CancellationToken token) {
        if (Scenario == "cancel-verify") {
            Log("verifying");
            token.WaitHandle.WaitOne(15000);
            token.ThrowIfCancellationRequested();
        }
        if (Scenario == "digest") {
            try { Acquisition.Verify(path, locked); }
            catch (InvalidDataException) { Log("pin mismatch"); throw; }
            throw new InvalidOperationException();
        }
        if (Scenario == "trust") {
            try { Trust.VerifySystem(path); }
            catch (Exception ex) {
                Log("unsigned denied: " + ex.Message);
                throw;
            }
            Log("UNEXPECTED trusted unsigned image");
            throw new InvalidDataException();
        }
        using (var source = File.OpenRead(Executable))
            Assert(Acquisition.Hash(source) == Acquisition.Hash(locked));
        bool blocked = false;
        try { File.Delete(path); } catch (IOException) { blocked = true; }
        Assert(blocked);
        blocked = false;
        try { using (File.OpenWrite(path)) {} } catch (IOException) { blocked = true; }
        Assert(blocked);
        Log("locked");
        if (Scenario.StartsWith("race-")) File.WriteAllText(Root + "changed", Scenario);
    }

    internal static int Service() {
        Log("standin " + Process.GetCurrentProcess().Id);
        switch (Scenario) {
            case "busy": return 1618;
            case "deny": return 1223;
            case "unknown": return 9191;
            case "restart": return 3010;
            case "reboot": return 1641;
            case "success": File.WriteAllText(Root + "done", "ready"); return 0;
            case "waiting": Thread.Sleep(3500); Log("leaving"); return 1602;
            default: return 0;
        }
    }

    static void DeniedKey() {
        const string path = @"Software\RCFixture\Denied";
        using (var key = Registry.CurrentUser.CreateSubKey(path)) {
            var restricted = key.GetAccessControl();
            var saved = restricted.GetSecurityDescriptorBinaryForm();
            restricted.AddAccessRule(new RegistryAccessRule(WindowsIdentity.GetCurrent().User,
                RegistryRights.QueryValues, AccessControlType.Deny));
            bool denied = false;
            try {
                key.SetAccessControl(restricted);
                RuntimePolicy.Read(Registry.CurrentUser, path);
            } catch (UnauthorizedAccessException) { denied = true; }
            catch (System.Security.SecurityException) { denied = true; }
            finally {
                restricted.SetSecurityDescriptorBinaryForm(saved, AccessControlSections.Access);
                key.SetAccessControl(restricted);
            }
            Assert(denied);
            Log("denied synthetic registry key did not become absence");
        }
    }

    internal static int SelfTest() {
        try {
            Assert(SystemProbe.Native() && SystemProbe.Run() == Outcome.Absent);
            var floor = new Version(14, 52, 37029, 0);
            var newer = new Version(14, 53, 0, 0);
            foreach (var text in new[] { "v14.52.37029.00", "14.52.37029.0", "14.052.37029.000" })
                Assert(RuntimePolicy.Parse(text) == floor);
            foreach (var text in new[] { null, "14.52.37029", "V14.52.37029.0", "14.52.65536.0",
                    "14.52.37029.-1", "14.52.37029.0 ", "14.52.37029.0.0", "14.52.37029.0\n" })
                Assert(RuntimePolicy.Parse(text) == null);
            Assert(RuntimePolicy.Decide(floor, floor, newer, floor) == Outcome.Ready);
            Assert(RuntimePolicy.Decide(newer, null, newer, newer) == Outcome.Ready);
            Assert(RuntimePolicy.Decide(floor, newer, floor, floor) == Outcome.Unmet);
            Assert(RuntimePolicy.Decide(floor, floor, null, floor) == Outcome.Unmet);
            Assert(RuntimePolicy.Decide(floor, null, floor, new Version(14,52,37028,9)) == Outcome.Unmet);
            foreach (var status in new[] { HttpStatusCode.Redirect, HttpStatusCode.OK }) {
                bool rejected = false;
                try { Acquisition.CheckResponse(status, "", 18863624); }
                catch (InvalidDataException) { rejected = true; }
                Assert(rejected);
            }
            Assert(Acquisition.InstallArguments == "/install /norestart");
            DeniedKey();
            using (var key = Registry.CurrentUser.CreateSubKey(@"Software\RCFixture\Mock")) {
                key.SetValue("Installed", 1);
                key.SetValue("Version", "v14.52.37029.00");
                Assert(RuntimePolicy.Read(Registry.CurrentUser, @"Software\RCFixture\Mock") == floor);
                key.SetValue("Installed", "1");
                bool rejected = false;
                try { RuntimePolicy.Read(Registry.CurrentUser, @"Software\RCFixture\Mock"); }
                catch (InvalidOperationException) { rejected = true; }
                Assert(rejected);
                key.SetValue("Installed", 1);
                key.SetValue("Minor", 51);
                rejected = false;
                try { RuntimePolicy.Read(Registry.CurrentUser, @"Software\RCFixture\Mock"); }
                catch (InvalidOperationException) { rejected = true; }
                Assert(rejected);
            }
            Registry.CurrentUser.DeleteSubKeyTree(@"Software\RCFixture");
            var system = Path.Combine(Environment.SystemDirectory, "version.dll");
            Trust.VerifySystem(system);
            Log("cache-only Windows trust PASS " + system);
            File.WriteAllText(Root + "version.dll", "inert invalid private shadow");
            try { SystemProbe.CheckOrigin(system); }
            finally { File.Delete(Root + "version.dll"); }
            Log("system origin with invalid private shadow " + system);
            Assert(SystemProbe.Released(Process.GetCurrentProcess()));
            Log("selftest native numeric registry origin released PASS");
            return 0;
        } catch (Exception ex) { Log(ex.ToString()); return 1; }
    }
}
#endif
