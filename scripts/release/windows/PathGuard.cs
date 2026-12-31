using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

internal sealed class PathGuard : IDisposable {
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern SafeFileHandle CreateFile(string path, uint access, uint share, IntPtr security,
                                           uint disposition, uint flags, IntPtr template);
    [DllImport("kernel32.dll")]
    static extern bool GetFileInformationByHandle(SafeFileHandle handle, out Identity info);
    [StructLayout(LayoutKind.Sequential)]
    struct Identity {
        public uint attributes, createdLow, createdHigh, accessedLow, accessedHigh,
                    modifiedLow, modifiedHigh, volume, sizeHigh, sizeLow, links, high, low;
    }
    readonly List<SafeFileHandle> directories = new List<SafeFileHandle>();
    internal readonly FileStream File;
    readonly string digest;

    public PathGuard(string path) {
        try {
            var parents = new Stack<DirectoryInfo>();
            for (var dir = Directory.GetParent(path); dir.Parent != null; dir = dir.Parent)
                parents.Push(dir);
            foreach (var dir in parents) {
                // OPEN_EXISTING, BACKUP_SEMANTICS | OPEN_REPARSE_POINT; deny rename/delete.
                var handle = CreateFile(dir.FullName, 0x80, 3, IntPtr.Zero, 3, 0x02200000, IntPtr.Zero);
                directories.Add(handle);
                Identity info;
                if (handle.IsInvalid || !GetFileInformationByHandle(handle, out info) ||
                    (info.attributes & 0x400) != 0) throw new IOException();
            }
            File = Open(path);
            digest = Acquisition.Hash(File);
        } catch { Dispose(); throw; }
    }

    static FileStream Open(string path) {
        if ((System.IO.File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
            throw new IOException();
        return System.IO.File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read);
    }

    internal void Recheck() {
        using (var check = Open(File.Name)) {
            Identity a, b;
            if (!GetFileInformationByHandle(File.SafeFileHandle, out a) ||
                !GetFileInformationByHandle(check.SafeFileHandle, out b) ||
                a.links != 1 || a.volume != b.volume || a.high != b.high || a.low != b.low ||
                Acquisition.Hash(check) != digest) throw new IOException();
        }
    }

    public void Dispose() {
        if (File != null) File.Dispose();
        foreach (var dir in directories) dir.Dispose();
    }
}
