using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;

namespace MusicGallery;

sealed partial class Shell
{
    [StructLayout(LayoutKind.Sequential)]
    struct Bounds { public int Left,Top,Right,Bottom; }
    [StructLayout(LayoutKind.Sequential)]
    struct MonitorInfo { public int Size; public Bounds Monitor,Work; public uint Flags; }
    [DllImport("user32.dll")] static extern nint MonitorFromWindow(nint hwnd,uint flags);
    [DllImport("user32.dll")] static extern bool GetMonitorInfoW(nint monitor,ref MonitorInfo info);
    [DllImport("user32.dll")] static extern bool GetWindowRect(nint hwnd,out Bounds rect);
    [DllImport("user32.dll")] static extern bool SetWindowPos(nint hwnd,nint after,int x,int y,int w,int h,uint flags);

    [ComImport,Guid("602D4995-B13A-429B-A66E-1935E44F4317"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ITaskbarList2 {
        void HrInit();
        void AddTab(nint hwnd);
        void DeleteTab(nint hwnd);
        void ActivateTab(nint hwnd);
        void SetActiveAlt(nint hwnd);
        void MarkFullscreenWindow(nint hwnd,[MarshalAs(UnmanagedType.Bool)] bool full);
    }
    static void MarkFullscreen(nint window,bool full){
        ITaskbarList2? taskbar=null;
        try{
            var type=Type.GetTypeFromCLSID(new Guid("56FDF344-FD6D-11D0-958A-006097C9A090"))!;
            taskbar=(ITaskbarList2)Activator.CreateInstance(type)!;
            taskbar.HrInit();
            taskbar.MarkFullscreenWindow(window,full);
        }catch(COMException){/* The shell may be restarting. Keep the borderless window. */}
        finally{if(taskbar!=null)Marshal.ReleaseComObject(taskbar);}
    }
    static Bounds MonitorBounds(nint hwnd){
        var info=new MonitorInfo{Size=Marshal.SizeOf<MonitorInfo>()};
        if(!GetMonitorInfoW(MonitorFromWindow(hwnd,2),ref info))throw new InvalidOperationException("无法获取显示器尺寸");
        return info.Monitor;
    }
    Bounds previousBounds;
    void Fullscreen(bool enable){
        if(immersive==enable)return;
        var hwnd=new WindowInteropHelper(this).Handle;
        if(enable){
            // Use the current monitor before leaving maximized state. All bounds are physical pixels.
            var screen=MonitorBounds(hwnd);
            previous=WindowState;
            immersive=true;
            WindowState=WindowState.Normal;
            GetWindowRect(hwnd,out previousBounds);
            WindowStyle=WindowStyle.None;
            ResizeMode=ResizeMode.NoResize;
            SetWindowPos(hwnd,0,screen.Left,screen.Top,screen.Right-screen.Left,screen.Bottom-screen.Top,0x20);
            MarkFullscreen(hwnd,true);
        }else{
            MarkFullscreen(hwnd,false);
            immersive=false;
            WindowStyle=WindowStyle.SingleBorderWindow;
            ResizeMode=ResizeMode.CanResize;
            var b=previousBounds;
            SetWindowPos(hwnd,0,b.Left,b.Top,b.Right-b.Left,b.Bottom-b.Top,0x24);
            WindowState=previous;
        }
        PublishWindowState();
    }
}
