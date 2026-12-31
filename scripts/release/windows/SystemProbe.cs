using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32;

internal static class SystemProbe {
    [DllImport("kernel32.dll")]
    static extern bool IsWow64Process2(IntPtr process, out ushort machine, out ushort native);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr LoadLibraryEx(string path, IntPtr file, uint flags);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern uint GetModuleFileName(IntPtr module, StringBuilder path, int capacity);
    [DllImport("kernel32.dll")]
    static extern bool FreeLibrary(IntPtr module);
    [DllImport("kernel32.dll")]
    static extern bool SetThreadErrorMode(uint mode, out uint previous);

    internal static bool Native() {
        ushort machine, native;
        return Environment.Is64BitProcess &&
            IsWow64Process2(new IntPtr(-1), out machine, out native) &&
            machine == 0 && native == 0x8664;
    }

    internal static void CheckOrigin(string path) {
        const uint SearchSystem32 = 0x800;
        // A bad image must return an error without a loader dialog on a hidden desktop.
        const uint FailCriticalErrors = 1;
        uint previous, ignored;
        if (!SetThreadErrorMode(FailCriticalErrors, out previous)) throw new InvalidOperationException();
        IntPtr module;
        try { module = LoadLibraryEx(path, IntPtr.Zero, SearchSystem32); }
        finally { SetThreadErrorMode(previous, out ignored); }
        if (module == IntPtr.Zero) throw new InvalidOperationException();
        try {
            var actual = new StringBuilder(1024);
            uint length = GetModuleFileName(module, actual, actual.Capacity);
            if (length == 0 || length >= actual.Capacity ||
                !String.Equals(path, actual.ToString(), StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException();
        } finally {
            if (!FreeLibrary(module)) throw new InvalidOperationException();
        }
    }

    internal static void RequireX64(BinaryReader reader) {
        if (reader.ReadUInt16() != 0x5a4d) throw new InvalidDataException();
        reader.BaseStream.Position = 0x3c;
        reader.BaseStream.Position = reader.ReadUInt32();
        if (reader.ReadUInt32() != 0x4550 || reader.ReadUInt16() != 0x8664)
            throw new InvalidDataException();
    }

    static Version Component(string name) {
        string path = Path.Combine(Environment.SystemDirectory, name);
        FileAttributes attributes;
        try { attributes = File.GetAttributes(path); }
        catch (FileNotFoundException) { return null; }
        if ((attributes & (FileAttributes.Directory | FileAttributes.ReparsePoint)) != 0)
            throw new InvalidDataException();
        using (var file = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read))
        using (var reader = new BinaryReader(file)) {
            RequireX64(reader);
            Trust.VerifySystem(path);
            CheckOrigin(path);
            var info = FileVersionInfo.GetVersionInfo(path);
            return new Version(info.FileMajorPart, info.FileMinorPart, info.FileBuildPart, info.FilePrivatePart);
        }
    }

    static Version Registration(RegistryView view) {
        using (var root = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, view))
            return RuntimePolicy.Read(root, RuntimePolicy.Key);
    }

    internal static Outcome Run() {
        try {
            if (!Native()) return Outcome.Unmet;
            return RuntimePolicy.Decide(Registration(RegistryView.Registry64),
                Registration(RegistryView.Registry32), Component("msvcp140.dll"), Component("vcomp140.dll"));
        } catch (Exception) { return Outcome.Unmet; }
    }

    internal static bool Released(Process process) {
        foreach (ProcessModule module in process.Modules)
            if (String.Equals(module.ModuleName, "msvcp140.dll", StringComparison.OrdinalIgnoreCase) ||
                String.Equals(module.ModuleName, "vcomp140.dll", StringComparison.OrdinalIgnoreCase))
                return false;
        return true;
    }
}
