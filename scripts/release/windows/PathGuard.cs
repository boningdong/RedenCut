using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Threading;
using Microsoft.Win32.SafeHandles;

// Pin ancestors while servicing. On cleanup, match the original object before
// changing attributes or deleting via the same handle, never via a second path lookup.
internal sealed class PathGuard : IDisposable {
    const uint ReadAttributes = 0x80, WriteAttributes = 0x100, Delete = 0x10000;
    const uint OpenReparsePoint = 0x00200000, BackupSemantics = 0x02000000;
    const uint Read = 0x80000000, ShareRead = 1, ShareWrite = 2, Existing = 3;
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern SafeFileHandle CreateFile(string path, uint access, uint share, IntPtr security,
                                           uint disposition, uint flags, IntPtr template);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateDirectory(string path, ref SecurityAttributes security);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetFileInformationByHandle(SafeFileHandle handle, out Identity info);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetFileInformationByHandle(SafeFileHandle handle, int kind,
                                                  ref BasicInfo info, int size);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetFileInformationByHandle(SafeFileHandle handle, int kind,
                                                  ref int disposition, int size);
    [StructLayout(LayoutKind.Sequential)]
    struct SecurityAttributes { public int size; public IntPtr descriptor; public int inherit; }
    [StructLayout(LayoutKind.Sequential)]
    struct BasicInfo { public long created, accessed, written, changed; public uint attributes; }
    [StructLayout(LayoutKind.Sequential)]
    struct Identity {
        public uint attributes, createdLow, createdHigh, accessedLow, accessedHigh,
                    modifiedLow, modifiedHigh, volume, sizeHigh, sizeLow, links, high, low;
    }

    readonly List<SafeFileHandle> ancestors = new List<SafeFileHandle>();
    readonly string folder;
    internal readonly string Target;
    SafeFileHandle directory;
    Identity folderId, fileId;
    bool ownsFile;
    internal FileStream File { get; private set; }
    string digest;

    static Identity Inspect(SafeFileHandle handle, bool isDirectory) {
        Identity info;
        if (handle.IsInvalid || !GetFileInformationByHandle(handle, out info))
            throw new Win32Exception(Marshal.GetLastWin32Error());
        if ((info.attributes & (uint)FileAttributes.ReparsePoint) != 0 ||
            ((info.attributes & (uint)FileAttributes.Directory) != 0) != isDirectory ||
            (!isDirectory && info.links != 1)) throw new InvalidDataException("Unsafe object");
        return info;
    }

    static Identity Match(SafeFileHandle handle, Identity expected, bool isDirectory) {
        var actual = Inspect(handle, isDirectory);
        if (actual.volume != expected.volume || actual.high != expected.high ||
            actual.low != expected.low || actual.createdHigh != expected.createdHigh ||
            actual.createdLow != expected.createdLow) throw new InvalidDataException("Object changed");
        return actual;
    }

    static SafeFileHandle Open(string path, uint access, uint share) {
        return CreateFile(path, access, share, IntPtr.Zero, Existing,
                          OpenReparsePoint | BackupSemantics, IntPtr.Zero);
    }

    static void CreatePrivate(string path) {
        var acl = new DirectorySecurity();
        acl.SetAccessRuleProtection(true, false);
        using (var user = WindowsIdentity.GetCurrent())
            acl.AddAccessRule(new FileSystemAccessRule(user.User, FileSystemRights.FullControl,
                InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit,
                PropagationFlags.None, AccessControlType.Allow));
        var pinned = GCHandle.Alloc(acl.GetSecurityDescriptorBinaryForm(), GCHandleType.Pinned);
        try {
            var security = new SecurityAttributes {
                size = Marshal.SizeOf(typeof(SecurityAttributes)), descriptor = pinned.AddrOfPinnedObject()
            };
            if (!CreateDirectory(path, ref security)) throw new Win32Exception(Marshal.GetLastWin32Error());
        } finally { pinned.Free(); }
    }

    internal PathGuard() {
        folder = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N"));
        Target = Path.Combine(folder, "Setup.exe");
        try {
            var parents = new Stack<DirectoryInfo>();
            for (var dir = Directory.GetParent(folder); dir.Parent != null; dir = dir.Parent)
                parents.Push(dir);
            foreach (var dir in parents) {
                var handle = Open(dir.FullName, ReadAttributes, ShareRead | ShareWrite);
                ancestors.Add(handle);
                Inspect(handle, true);
            }
            CreatePrivate(folder);
            directory = Open(folder, ReadAttributes, ShareRead | ShareWrite);
            folderId = Inspect(directory, true);
        } catch {
            if (directory != null) directory.Dispose();
            foreach (var handle in ancestors) handle.Dispose();
            throw;
        }
    }

    internal void Receive(Action<FileStream> transfer) {
        using (var output = System.IO.File.Open(Target, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None)) {
            fileId = Inspect(output.SafeFileHandle, false);
            ownsFile = true;
            transfer(output);
        }
        File = new FileStream(Open(Target, Read, ShareRead), FileAccess.Read);
        Match(File.SafeFileHandle, fileId, false);
        digest = Acquisition.Hash(File);
    }

    internal void Recheck() {
        foreach (var handle in ancestors) Inspect(handle, true);
        Match(directory, folderId, true);
        using (var check = new FileStream(Open(Target, Read, ShareRead), FileAccess.Read)) {
            Match(check.SafeFileHandle, fileId, false);
            if (Acquisition.Hash(check) != digest) throw new IOException("Content changed");
        }
    }

    static void Remove(string path, Identity expected, bool isDirectory) {
        using (var handle = Open(path, Delete | WriteAttributes | ReadAttributes, ShareRead)) {
            var info = Match(handle, expected, isDirectory);
            if ((info.attributes & (uint)FileAttributes.ReadOnly) != 0) {
                var basic = new BasicInfo { attributes = info.attributes & ~(uint)FileAttributes.ReadOnly };
                if (basic.attributes == 0) basic.attributes = (uint)FileAttributes.Normal;
                if (!SetFileInformationByHandle(handle, 0, ref basic, Marshal.SizeOf(typeof(BasicInfo))))
                    throw new Win32Exception(Marshal.GetLastWin32Error());
            }
            int delete = 1;
            if (!SetFileInformationByHandle(handle, 4, ref delete, sizeof(int)))
                throw new Win32Exception(Marshal.GetLastWin32Error());
        }
    }

    internal bool CleanupFailed { get; private set; }
    public void Dispose() {
        if (directory == null) return;
        try {
            if (File != null) File.Dispose();
            for (int attempt = 0; ; attempt++) {
                try {
                    if (ownsFile) {
                        foreach (var handle in ancestors) Inspect(handle, true);
                        Match(directory, folderId, true);
                        Remove(Target, fileId, false);
                        ownsFile = false;
                    }
                    directory.Dispose();
                    Remove(folder, folderId, true);
                    return;
                } catch (Win32Exception) {
                    if (attempt >= 10) throw;
                    Thread.Sleep(100);
                }
            }
        } catch (Exception) {
            CleanupFailed = true;
        } finally {
            directory.Dispose();
            directory = null;
            foreach (var handle in ancestors) handle.Dispose();
        }
    }
}
