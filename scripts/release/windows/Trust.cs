// Windows trust policy: online for acquisition, cache-only for existing system files.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography.X509Certificates;

internal static class Trust {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  struct FileInfoW { public uint size; public string path; public IntPtr file, subject; }
  [StructLayout(LayoutKind.Sequential)]
  struct Settings { public uint size, index, flags, secondary, verified; public IntPtr policy; }
  [StructLayout(LayoutKind.Sequential)]
  struct Data {
    public uint size; public IntPtr callbacks, client;
    public uint ui, revocation, choice; public IntPtr file;
    public uint action; public IntPtr state, url; public uint flags, context; public IntPtr settings;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct Signer {
    public uint size, timeLow, timeHigh, count; public IntPtr chain;
    public uint type; public IntPtr signer; public uint error, counters; public IntPtr timestamps;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct Cert { public uint size; public IntPtr context; }
  [DllImport("wintrust.dll", ExactSpelling=true)]
  static extern int WinVerifyTrust(IntPtr hwnd, ref Guid action, ref Data data);
  [DllImport("wintrust.dll", ExactSpelling=true)]
  static extern IntPtr WTHelperProvDataFromStateData(IntPtr state);
  [DllImport("wintrust.dll", ExactSpelling=true)]
  static extern IntPtr WTHelperGetProvSignerFromChain(IntPtr provider, uint index, bool counter, uint number);

  internal static void RequireSigner(bool timestamp, string publisher, bool countersigned) {
    if (!timestamp && publisher != "Microsoft Corporation")
      throw new InvalidDataException("Publisher mismatch");
    if (!timestamp && !countersigned)
      throw new InvalidDataException("Missing trusted timestamp");
  }

  internal static void RequireChain(bool built, X509ChainStatus[] status) {
    if (!built || status == null || Array.Exists(status, item => item.Status != X509ChainStatusFlags.NoError))
      throw new InvalidDataException("Chain or revocation check failed");
  }

  static string Chain(IntPtr provider, bool timestamp, DateTime time) {
    var p = WTHelperGetProvSignerFromChain(provider,0,timestamp,0);
    if(p==IntPtr.Zero) throw new Exception("Missing signer or timestamp");
    var signer=(Signer)Marshal.PtrToStructure(p,typeof(Signer));
    if(signer.error!=0 || signer.count==0)
      throw new Exception("Untrusted or untimestamped");
    var cert=(Cert)Marshal.PtrToStructure(signer.chain,typeof(Cert));
    using(var leaf=new X509Certificate2(cert.context))
    using(var chain=new X509Chain()) {
      RequireSigner(timestamp,leaf.GetNameInfo(X509NameType.SimpleName,false),signer.counters!=0);
      chain.ChainPolicy.RevocationMode=X509RevocationMode.Online;
      chain.ChainPolicy.RevocationFlag=X509RevocationFlag.ExcludeRoot;
      chain.ChainPolicy.VerificationTime=time;
      chain.ChainPolicy.ApplicationPolicy.Add(new System.Security.Cryptography.Oid(
        timestamp ? "1.3.6.1.5.5.7.3.8" : "1.3.6.1.5.5.7.3.3"));
      RequireChain(chain.Build(leaf),chain.ChainStatus);
      string result=timestamp?"timestamp":"publisher";
      foreach(X509ChainElement item in chain.ChainElements)
        result+=" | "+item.Certificate.Subject+" "+item.Certificate.Thumbprint;
      return result+" revocation=Online/ExcludeRoot OK";
    }
  }
  internal static void VerifySystem(string path) {
    try { Verify(path, true); }
    catch (NoEmbeddedSignature) {
      using(var catalog = new SystemCatalog(path)) Verify(path, true, catalog);
    }
  }
  sealed class NoEmbeddedSignature : Exception {}
  internal static string Verify(string path, bool system = false, SystemCatalog catalog = null) {
    var action=new Guid("00AAC56B-CD44-11D0-8CC2-00C04FC295EE");
    var f=new FileInfoW{size=(uint)Marshal.SizeOf(typeof(FileInfoW)),path=path};
    var s=new Settings{size=(uint)Marshal.SizeOf(typeof(Settings)),flags=3};
    var d=new Data{size=(uint)Marshal.SizeOf(typeof(Data)),ui=2,revocation=system ? 0u : 1u,choice=1,
      flags=system ? 0x1000u : 0x80u, file=Marshal.AllocHGlobal((int)f.size),settings=Marshal.AllocHGlobal((int)s.size)};
    Marshal.StructureToPtr(f,d.file,false);
    IntPtr original=d.file;
    if(catalog!=null) { d.choice=2; d.file=catalog.Subject; }
    string report="";
    try {
      uint count=1;
      for(uint i=0;i<count;i++) {
        s.index=i; s.flags=i==0?3u:1u;
        Marshal.StructureToPtr(s,d.settings,false);
        d.action=1; d.state=IntPtr.Zero;
        try {
          int status=WinVerifyTrust(new IntPtr(-1),ref action,ref d);
          if (system && i==0 && catalog==null && status==unchecked((int)0x800B0100))
            throw new NoEmbeddedSignature();
          if(status!=0) throw new Exception("WinVerifyTrust "+status.ToString("X8"));
          s=(Settings)Marshal.PtrToStructure(d.settings,typeof(Settings));
          if(s.verified!=i || s.secondary>16) throw new Exception("Signature index");
          if(i==0) count=1+s.secondary;
          var provider=WTHelperProvDataFromStateData(d.state);
          if(provider==IntPtr.Zero) throw new Exception("No provider");
          var ptr=WTHelperGetProvSignerFromChain(provider,0,false,0);
          if(ptr==IntPtr.Zero) throw new Exception("No primary signer");
          var primary=(Signer)Marshal.PtrToStructure(ptr,typeof(Signer));
          if (system) {
            if(primary.error!=0 || primary.count==0) throw new InvalidDataException();
            var cert=(Cert)Marshal.PtrToStructure(primary.chain,typeof(Cert));
            using(var leaf=new X509Certificate2(cert.context)) {
              var publisher=leaf.GetNameInfo(X509NameType.SimpleName,false);
              if(publisher!="Microsoft Windows Software Compatibility Publisher" &&
                 publisher!="Microsoft Corporation" && publisher!="Microsoft Windows")
                throw new InvalidDataException();
            }
            continue;
          }
          var time=DateTime.FromFileTimeUtc(((long)primary.timeHigh<<32)|primary.timeLow);
          report+="signature "+(i+1)+"/"+count+" verified at "+time.ToString("o")+"\n"+
            Chain(provider,false,time)+"\n"+Chain(provider,true,time)+"\n";
        } finally { d.action=2; WinVerifyTrust(new IntPtr(-1),ref action,ref d); }
      }
    } finally {
      Marshal.DestroyStructure(original,typeof(FileInfoW));
      Marshal.FreeHGlobal(original); Marshal.FreeHGlobal(d.settings);
    }
    return report;
  }
}
