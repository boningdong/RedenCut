using System;
using System.IO;
using System.Runtime.InteropServices;

// Look up the locked system image's SHA-256 in the local Windows catalog store.
internal sealed class SystemCatalog : IDisposable {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct CatalogInfo {
        public uint size;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string path;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Member {
        public uint size, version;
        public string catalog, tag, path;
        public IntPtr file, hash;
        public uint length;
        public IntPtr context, admin;
    }
    [DllImport("wintrust.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern bool CryptCATAdminAcquireContext2(out IntPtr admin, IntPtr subsystem,
        string algorithm, IntPtr policy, uint flags);
    [DllImport("wintrust.dll")]
    static extern bool CryptCATAdminCalcHashFromFileHandle2(IntPtr admin, IntPtr file,
        ref uint length, [Out] byte[] hash, uint flags);
    [DllImport("wintrust.dll")]
    static extern IntPtr CryptCATAdminEnumCatalogFromHash(IntPtr admin, byte[] hash,
        uint length, uint flags, IntPtr previous);
    [DllImport("wintrust.dll")]
    static extern bool CryptCATCatalogInfoFromContext(IntPtr context, ref CatalogInfo info, uint flags);
    [DllImport("wintrust.dll")]
    static extern bool CryptCATAdminReleaseCatalogContext(IntPtr admin, IntPtr catalog, uint flags);
    [DllImport("wintrust.dll")]
    static extern bool CryptCATAdminReleaseContext(IntPtr admin, uint flags);

    readonly FileStream file;
    IntPtr admin, catalog;
    internal IntPtr Subject { get; private set; }

    internal SystemCatalog(string path) {
        file = File.OpenRead(path);
        try {
            IntPtr handle = file.SafeFileHandle.DangerousGetHandle();
            uint length = 32;
            var hash = new byte[length];
            if (!CryptCATAdminAcquireContext2(out admin, IntPtr.Zero, "SHA256", IntPtr.Zero, 0) ||
                !CryptCATAdminCalcHashFromFileHandle2(admin, handle, ref length, hash, 0) || length != 32)
                throw new InvalidDataException("Cannot hash catalog member");
            catalog = CryptCATAdminEnumCatalogFromHash(admin, hash, length, 0, IntPtr.Zero);
            var info = new CatalogInfo { size = (uint)Marshal.SizeOf(typeof(CatalogInfo)) };
            if (catalog == IntPtr.Zero || !CryptCATCatalogInfoFromContext(catalog, ref info, 0))
                throw new InvalidDataException("No system catalog");
            var member = new Member {
                size = (uint)Marshal.SizeOf(typeof(Member)), catalog = info.path, path = path,
                tag = BitConverter.ToString(hash).Replace("-", ""), file = handle, admin = admin
            };
            Subject = Marshal.AllocHGlobal((int)member.size);
            Marshal.StructureToPtr(member, Subject, false);
        } catch { Dispose(); throw; }
    }

    public void Dispose() {
        if (Subject != IntPtr.Zero) {
            Marshal.DestroyStructure(Subject, typeof(Member));
            Marshal.FreeHGlobal(Subject);
            Subject = IntPtr.Zero;
        }
        if (catalog != IntPtr.Zero) CryptCATAdminReleaseCatalogContext(admin, catalog, 0);
        if (admin != IntPtr.Zero) CryptCATAdminReleaseContext(admin, 0);
        admin = catalog = IntPtr.Zero;
        file.Dispose();
    }
}
