using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;

namespace MusicGallery;

// SMTC publishes an AUMID. Explorer resolves the corresponding name and icon
// through the current user's Programs folder, including for a portable build.
static class DesktopIdentity
{
    public const string Id="MusicGallery.Desktop.Player";
    [DllImport("shell32.dll",CharSet=CharSet.Unicode,ExactSpelling=true)]
    static extern int SetCurrentProcessExplicitAppUserModelID(string id);
    [DllImport("shell32.dll")]
    static extern void SHChangeNotify(int change,uint flags,[MarshalAs(UnmanagedType.LPWStr)] string path,nint unused);
    [ComImport,Guid("000214F9-0000-0000-C000-000000000046"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellLinkW {
        void GetPath([Out,MarshalAs(UnmanagedType.LPWStr)] StringBuilder path,int count,nint data,uint flags);
        void GetIDList(out nint p);
        void SetIDList(nint p);
        void GetDescription(nint text,int size);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string value);
        void GetWorkingDirectory(nint text,int size);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string value);
        void GetArguments(nint text,int size);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string value);
        void GetHotkey(out short key);
        void SetHotkey(short key);
        void GetShowCmd(out int cmd);
        void SetShowCmd(int cmd);
        void GetIconLocation(nint path,int size,out int index);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string path,int index);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string path,uint flags);
        void Resolve(nint hwnd,uint flags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string path);
    }
    [StructLayout(LayoutKind.Sequential,Pack=4)]
    struct Key { public Guid Group; public uint Number; }
    [StructLayout(LayoutKind.Explicit,Size=24)]
    struct Value { [FieldOffset(0)] public ushort Type; [FieldOffset(8)] public nint Data; }
    [DllImport("ole32.dll")] static extern int PropVariantClear(ref Value value);
    [ComImport,Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPropertyStore {
        void GetCount(out uint count);
        void GetAt(uint index,out Key key);
        void GetValue(ref Key key,out Value value);
        void SetValue(ref Key key,ref Value value);
        void Commit();
    }

    public static void Initialize(bool register){
        try{
            Marshal.ThrowExceptionForHR(SetCurrentProcessExplicitAppUserModelID(Id));
            if(register&&Environment.ProcessPath is {} path)Register(path);
        }catch(Exception ex){System.Diagnostics.Debug.WriteLine(ex);}
    }
    internal static void Register(string exe){
        var dir=Environment.GetFolderPath(Environment.SpecialFolder.Programs,Environment.SpecialFolderOption.Create);
        if(string.IsNullOrWhiteSpace(dir))return;
        string file=Path.Combine(dir,"MusicGallery.lnk");
        var key=new Key{Group=new("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"),Number=5};
        var type=Type.GetTypeFromCLSID(new Guid("00021401-0000-0000-C000-000000000046"))!;
        var link=(IShellLinkW)Activator.CreateInstance(type)!;
        try{
            var store=(IPropertyStore)link;
            var persist=(IPersistFile)link;
            bool exists=File.Exists(file);
            if(exists){
                persist.Load(file,0);
                store.GetValue(ref key,out var old);
                try{
                    // Don't replace a shortcut the user already owns.
                    if(old.Type!=31||Marshal.PtrToStringUni(old.Data)!=Id)return;
                }finally{PropVariantClear(ref old);}
                var target=new StringBuilder(32768);
                link.GetPath(target,target.Capacity,0,4);
                if(string.Equals(target.ToString(),exe,StringComparison.OrdinalIgnoreCase))return;
            }
            link.SetPath(exe);
            link.SetWorkingDirectory(Path.GetDirectoryName(exe)!);
            link.SetIconLocation(exe,0);
            link.SetDescription("MusicGallery");
            var value=new Value{Type=31,Data=Marshal.StringToCoTaskMemUni(Id)};
            try{store.SetValue(ref key,ref value);store.Commit();}
            finally{PropVariantClear(ref value);}
            persist.Save(file,true);
            SHChangeNotify(exists?0x2000:2,5,file,0);
        }finally{Marshal.ReleaseComObject(link);}
    }
}
