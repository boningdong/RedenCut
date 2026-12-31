using System;
using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.Win32;

internal enum Outcome {
    Ready = 7110, Absent = 7111, Cancel = 1602, Restart = 3010,
    Unmet = 5101, Infrastructure = 5102, Transfer = 5103, Trust = 5104,
    Servicing = 5105, RebootInitiated = 5106
}

internal static class RuntimePolicy {
    // Independent supported thresholds. Do not derive any of these from the acquisition pin.
    internal static readonly Version Registration = new Version(14, 52, 37029, 0);
    internal static readonly Version Cpp = new Version(14, 52, 37029, 0);
    internal static readonly Version OpenMp = new Version(14, 52, 37029, 0);
    internal const string Key = @"SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64";

    internal static Version Parse(string raw) {
        if (raw == null || raw.Length > 64 || !Regex.IsMatch(raw, @"\Av?[0-9]+(?:\.[0-9]+){3}\z"))
            return null;
        string[] parts = raw.TrimStart('v').Split('.');
        var values = new ushort[4];
        for (int i = 0; i < 4; i++)
            if (!ushort.TryParse(parts[i], NumberStyles.None, CultureInfo.InvariantCulture, out values[i]))
                return null;
        return new Version(values[0], values[1], values[2], values[3]);
    }

    // Null denotes confirmed absence only. Access failures and invalid records must stop Setup.
    internal static Version Read(RegistryKey root, string path) {
        using (var key = root.OpenSubKey(path)) {
            if (key == null) return null;
            if (key.GetValueKind("Installed") != RegistryValueKind.DWord ||
                !object.Equals(key.GetValue("Installed"), 1) ||
                key.GetValueKind("Version") != RegistryValueKind.String)
                throw new InvalidOperationException();
            var version = Parse(key.GetValue("Version") as string);
            if (version == null) throw new InvalidOperationException();
            string[] names = { "Major", "Minor", "Bld", "Rbld" };
            int[] fields = { version.Major, version.Minor, version.Build, version.Revision };
            for (int i = 0; i < fields.Length; i++) {
                var value = key.GetValue(names[i]);
                if (value != null && (key.GetValueKind(names[i]) != RegistryValueKind.DWord ||
                    !value.Equals(fields[i]))) throw new InvalidOperationException();
            }
            return version;
        }
    }

    static bool Meets(Version value, Version floor) {
        return value != null && value.Major == 14 && value >= floor;
    }

    internal static Outcome Decide(Version native, Version redirected, Version cpp, Version openMp) {
        if (native == null && redirected == null && cpp == null && openMp == null)
            return Outcome.Absent;
        if (redirected != null && redirected != native) return Outcome.Unmet;
        return Meets(native, Registration) && Meets(cpp, Cpp) && Meets(openMp, OpenMp)
            ? Outcome.Ready : Outcome.Unmet;
    }

    internal static Outcome Completion(int code, Func<Outcome> probe) {
        switch (code) {
            case 0: return probe() == Outcome.Ready ? Outcome.Ready : Outcome.Servicing;
            case 1223: case 1602: return Outcome.Cancel;
            case 3010: return Outcome.Restart;
            case 1641: return Outcome.RebootInitiated;
            default: return Outcome.Servicing;
        }
    }
}
