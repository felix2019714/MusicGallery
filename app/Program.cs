global using System.IO;
using System.Diagnostics;
using System.Text.Json;
using System.Windows;
using System.Runtime.InteropServices;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Shell;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Wpf;
using Microsoft.Web.WebView2.Core;
using LibVLCSharp.Shared;
using MediaPlayer=LibVLCSharp.Shared.MediaPlayer;


namespace MusicGallery;
sealed partial class Shell:Window
{
    // Keep the original data directory and single-instance mutex across the product rename.
    static string Home=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"MusicGallery","Music");
    static readonly string Base=AppContext.BaseDirectory;
    readonly WebView2 view=new();
    readonly Library lib=new(Home);
    Companion companion=null!;
    CancellationTokenSource? search;
    readonly DispatcherTimer timer=new(){Interval=TimeSpan.FromMilliseconds(250)};
    LibVLC? vlc;
    MediaPlayer? player;
    SystemPlayback? systemPlayback;
    string? CoverFile(Track track,JsonElement message){
        string name=message.TryGetProperty("art",out var art)?art.GetString()??"":"";
        bool remote=message.TryGetProperty("remote",out var remoteFlag)&&remoteFlag.ValueKind==JsonValueKind.True;
        if(System.Text.RegularExpressions.Regex.IsMatch(name,@"^[A-F0-9]{64}(-hd)?\.jpg$")){
            var path=Path.Combine(remote?lib.Cache.Paths.Images:lib.Covers,name);
            if(File.Exists(path))return path;
        }
        return track.Cover!=""?Path.Combine(lib.Covers,track.Cover):null;
    }
    void MediaFailure(Exception e){
        Debug.WriteLine(e);
        if(test)File.AppendAllText(Path.Combine(Home,"smtc.log"),e+"\n");
    }
    CancellationTokenSource? scan;
    bool closed;
    int playing, volume=65;
    bool test;
    bool immersive;
    WindowState previous;
    record SizePref(double Width,double Height,bool Maximized);
    string SizeFile=>Path.Combine(Home,"window.json");
    // The WebView owns the whole client area. Native sizing still uses the OS
    // move/resize loop, without reserving an opaque gutter around the artwork.
    [DllImport("user32.dll")] static extern bool ReleaseCapture();
    [DllImport("user32.dll")] static extern bool GetCursorPos(out System.Drawing.Point location);
    [DllImport("user32.dll")] static extern nint SendMessageW(nint window,uint message,nint code,nint point);
    void PublishWindowState(){
        if(view.CoreWebView2!=null)Send(new{type="windowState",max=WindowState==WindowState.Maximized,full=immersive});
    }
    void WindowCommand(string command){
        if(immersive)return;
        switch(command){
            case "close":Close();break;
            case "min":WindowState=WindowState.Minimized;break;
            case "max":WindowState=WindowState==WindowState.Maximized?WindowState.Normal:WindowState.Maximized;break;
            default:
                if(!int.TryParse(command,out int part)||part<10||part>17||WindowState!=WindowState.Normal)return;
                if(!GetCursorPos(out var pt))return;
                var pos=(int)pt.Y<<16|((int)pt.X&0xffff);
                ReleaseCapture();
                SendMessageW(new WindowInteropHelper(this).Handle,0x00A1,part,pos);
                break;
        }
    }
    static readonly JsonSerializerOptions Json=Library.Json;
    const string Page="https://music.local/index.html";

    [STAThread]
    static void Main(string[] args){
        bool testing=false;
#if DEBUG
        if(args is ["--verify",string dir]){
            Home=Path.GetFullPath(dir);testing=true;
        }
#endif
        using var mutex=new Mutex(true,testing?"Local\\MusicGallery.Verify":"Local\\MusicGallery.Desktop",out bool first);
        if(!first){MessageBox.Show("MusicGallery 或旧版 Music 已在运行。请先退出旧版，或切换到已打开的 MusicGallery。","MusicGallery");return;}
        try{
            Directory.CreateDirectory(Home);
            DesktopIdentity.Initialize(!testing);
            var app=new Application();
            var window=new Shell{test=testing};
            app.Run(window);
        }catch(Exception ex){Failure(ex,testing);}
    }
    static void Failure(Exception ex,bool testing){
        try{File.WriteAllText(Path.Combine(Home,"error.txt"),ex.ToString());}catch{}
        if(!testing)MessageBox.Show("MusicGallery 无法启动。请完整解压程序，确认已安装 Microsoft Edge WebView2 运行时。\n"+ex.Message,"MusicGallery");
    }
    Shell(){
        Title="MusicGallery";Width=Math.Min(1280,SystemParameters.WorkArea.Width*.94);Height=Math.Min(824,SystemParameters.WorkArea.Height*.94);
        MinWidth=340;MinHeight=360;ResizeMode=ResizeMode.CanResize;
        try{
            if(Library.Load<SizePref?>(SizeFile,null) is {} size){
                Width=Math.Clamp(size.Width,MinWidth,Math.Max(MinWidth,SystemParameters.WorkArea.Width));
                Height=Math.Clamp(size.Height,MinHeight,Math.Max(MinHeight,SystemParameters.WorkArea.Height));
                if(size.Maximized)WindowState=WindowState.Maximized;
            }
        }catch(Exception){}
        Closing+=(_,_)=>{
            if(test||immersive)return;
            try{
                var rect=RestoreBounds;
                Library.Save(SizeFile,JsonSerializer.Serialize(new SizePref(rect.Width,rect.Height,WindowState==WindowState.Maximized),Json));
            }catch(Exception){}
        };
        WindowStartupLocation=WindowStartupLocation.CenterScreen;
        WindowChrome.SetWindowChrome(this,new WindowChrome{CaptionHeight=0,ResizeBorderThickness=new(0),GlassFrameThickness=new(0),UseAeroCaptionButtons=false});
        StateChanged+=(_,_)=>PublishWindowState();
        Content=view;
        Theme(true);
        Loaded+=async(_,_)=>{
            try{await Init();}catch(Exception ex){Failure(ex,test);Close();}
        };
        Closed+=(_,_)=>{closed=true;WatchNetwork(false);preparation?.Cancel();scan?.Cancel();search?.Cancel();timer.Stop();systemPlayback?.Dispose();view.Dispose();player?.Dispose();vlc?.Dispose();};
    }
    void Theme(bool dark){
        Background=new SolidColorBrush(dark?Color.FromRgb(32,34,41):Color.FromRgb(242,245,251));
    }
    CoreWebView2 Web=>view.CoreWebView2;
    async Task Init(){
        Core.Initialize(Path.Combine(Base,"vlc"));
        var options=new List<string>{"--no-video","--no-osd","--no-media-library","--no-metadata-network-access","--no-sub-autodetect-file","--quiet"};
        if(test)options.Add("--aout=dummy");
        vlc=new LibVLC(options.ToArray());
        player=new(vlc);
        systemPlayback=new SystemPlayback((command,ms)=>Dispatcher.InvokeAsync(()=>{
            if(!closed&&playing!=0)Send(new{type="mediaCommand",command,ms});
        }),MediaFailure);
        var init=Task.Run(lib.Open);
        view.DefaultBackgroundColor=System.Drawing.Color.FromArgb(32,34,41);
        view.AllowExternalDrop=false;
        await view.EnsureCoreWebView2Async(await CoreWebView2Environment.CreateAsync(null,Path.Combine(Home,"WebView")));
        await init;
        companion=new(lib);
        Web.Settings.IsNonClientRegionSupportEnabled=true;
        Web.Settings.AreDefaultContextMenusEnabled=false;Web.Settings.AreDevToolsEnabled=false;
        Web.Settings.IsStatusBarEnabled=false;Web.Settings.IsZoomControlEnabled=false;Web.Settings.AreBrowserAcceleratorKeysEnabled=false;
        Web.SetVirtualHostNameToFolderMapping("music.local",Path.Combine(Base,"web"),CoreWebView2HostResourceAccessKind.DenyCors);
        Web.SetVirtualHostNameToFolderMapping("art.local",lib.Covers,CoreWebView2HostResourceAccessKind.DenyCors);
        MapCache();
        Web.NavigationStarting+=(_,e)=>e.Cancel=e.Uri!=Page;
        Web.NewWindowRequested+=(_,e)=>e.Handled=true;
        Web.WebMessageReceived+=async(_,e)=>{
            if(e.Source!=Page)return;
            try{using var doc=JsonDocument.Parse(e.WebMessageAsJson);await Message(doc.RootElement);}
            catch(Exception ex){Send(new{type="error",text=ex.Message});if(test)Failure(ex,true);}
        };
        timer.Tick+=(_,_)=>{
            if(playing==0)return;
            var state=player.State;
            var id=playing;
            if(state==VLCState.Ended||state==VLCState.Error){
                playing=0;systemPlayback?.Stop();Send(new{type=state==VLCState.Ended?"end":"failed",id});return;
            }
            if(state==VLCState.Playing||state==VLCState.Paused){
                long pos=player.Time,length=player.Length;
                systemPlayback?.Update(pos,length,state==VLCState.Paused);
                Send(new{type="time",id,sec=pos/1000d,duration=length/1000d,paused=state==VLCState.Paused});
            }
        };
        timer.Start();Web.Navigate(Page);
    }
    void MapCache(){
        Web.SetVirtualHostNameToFolderMapping("cache.local",lib.Cache.Paths.Images,CoreWebView2HostResourceAccessKind.DenyCors);
    }
    void Send(object message){if(!closed)Web.PostWebMessageAsJson(JsonSerializer.Serialize(message,Json));}
    void Sync()=>Send(new{type="library",lib.Data.Sources,lib.Data.Tracks});
    async Task Scan(string? folder){
        if(scan!=null)return;
        scan=new();var token=scan.Token;
        Send(new{type="scanning",count=0,errors=0,dir=folder??""});
        int warns=0,offline=0;
        try{
            var data=await Task.Run(()=>lib.Scan(folder,token,(count,errors,lost,dir)=>{
                warns=errors;offline=lost;
                Dispatcher.InvokeAsync(()=>{if(!token.IsCancellationRequested&&scan!=null)Send(new{type="scanning",count,errors,dir});});
            }));
            token.ThrowIfCancellationRequested();
            if(!closed){lib.Commit(data);Sync();Send(new{type="done",warns,offline});}
        }catch(OperationCanceledException){Send(new{type="cancelled"});}
        catch{Send(new{type="cancelled"});throw;}
        finally{scan.Dispose();scan=null;}
    }
    async Task Message(JsonElement m){
        string Str(string name)=>m.GetProperty(name).GetString()??"";
        int Num(string name)=>m.GetProperty(name).GetInt32();
        var p=player!;
        switch(Str("action")){
            case "window":
                var command=Str("command");
                await Dispatcher.Yield();
                WindowCommand(command);break;
            case "ready":
                WatchNetwork(true);
                PublishWindowState();
                Send(new{type="init",cache=lib.Cache.Paths,state=Library.Load(lib.State,new JsonElement?()),lib.Data.Sources,lib.Data.Tracks});
#if DEBUG
                if(test)await Verify();
#endif
                break;
            case "save":Library.Save(lib.State,m.GetProperty("state").GetRawText());break;
            case "cacheFolder":{
                bool words=Str("kind")=="lyrics",reset=m.GetProperty("reset").GetBoolean();
                string? parent=null;
                if(!reset){
                    await Dispatcher.Yield();
                    var d=new Microsoft.Win32.OpenFolderDialog{Title=words?"选择歌词缓存的存放目录":"选择封面缓存的存放目录"};
                    if(d.ShowDialog(this)!=true)break;
                    parent=d.FolderName;
                }
                search?.Cancel();preparation?.Cancel();
                await Task.Run(()=>lib.Cache.Configure(words,parent));
                if(closed)break;
                if(!words)MapCache();
                Send(new{type="cacheChanged",cache=lib.Cache.Paths});
                break;
            }
            case "prepare":await Prepare(m);break;
            case "cancelLookup":search?.Cancel();break;
            case "fullscreen":Fullscreen(m.GetProperty("enabled").GetBoolean());break;
            case "lookup":{
                search?.Cancel();
                int id=Num("id"),job=Num("job");
                if(!lib.Map.TryGetValue(id,out var track))break;
                var query=Companion.Identify(track,Str("title"),Str("artist"),Str("album"));
                string priority=Str("priority");
                bool online=m.GetProperty("online").GetBoolean(),force=m.GetProperty("force").GetBoolean();
                using var cts=new CancellationTokenSource();
                search=cts;
                var ct=cts.Token;
                void Report(Detail detail)=>Dispatcher.InvokeAsync(()=>{
                    if(!ct.IsCancellationRequested)Send(new{type="detail",job,id,detail});
                });
                try{
                    await Task.Run(()=>companion.Run(track,query,online,force,Report,ct,priority),ct);
                }catch(OperationCanceledException) when(ct.IsCancellationRequested){}
                finally{if(search==cts)search=null;}
                break;
            }
            case "theme":Theme(Str("value")=="dark");break;
            case "folder":{
                if(scan!=null)break;
                await Dispatcher.Yield();
                var d=new Microsoft.Win32.OpenFolderDialog{Title="选择音乐文件夹或硬盘",Multiselect=false};
                if(d.ShowDialog(this)==true)await Scan(Path.TrimEndingDirectorySeparator(d.FolderName));
                break;
            }
            case "drives":Send(new{type="drives",items=Drives().Select(x=>new{path=x.Name,label=x.VolumeLabel,gb=Math.Round(x.TotalSize/1073741824d,1)})});break;
            case "drive":{
                var d=Drives().FirstOrDefault(x=>x.Name==Str("path"));
                if(d!=null)await Scan(d.Name);else throw new IOException("硬盘已断开，请重新选择。"); break;
            }
            case "rescan":await Scan(null);break;
            case "cancel":scan?.Cancel();break;
            case "remove":if(scan==null){lib.Commit(lib.Remove(Str("path")));Sync();}break;
            case "reveal":
                if(lib.Map.TryGetValue(Num("id"),out var song)&&File.Exists(song.Path))
                    Process.Start(new ProcessStartInfo("explorer.exe"){ArgumentList={"/select,",song.Path}});
                else throw new IOException("找不到原文件");break;
            case "play":{
                int id=Num("id");playing=0;p.Stop();
                if(!lib.Map.TryGetValue(id,out var track)||!File.Exists(track.Path)){systemPlayback?.Stop();Send(new{type="failed",id});break;}
                using var media=new Media(vlc!,track.Path,FromType.FromPath);
                if(!p.Play(media)){systemPlayback?.Stop();Send(new{type="failed",id});break;}
                playing=id;p.Volume=volume;
                systemPlayback?.Start(track,CoverFile(track,m));break;
            }
            case "mediaArt":if(Num("id")==playing&&lib.Map.TryGetValue(playing,out var shown))systemPlayback?.SetArtwork(playing,CoverFile(shown,m));break;
            case "pause":if(playing!=0){p.SetPause(true);systemPlayback?.Update(p.Time,p.Length,true,true);}break;
            case "resume":if(playing!=0){p.SetPause(false);systemPlayback?.Update(p.Time,p.Length,false,true);}break;
            case "stop":playing=0;systemPlayback?.Stop();p.Stop();break;
            case "volume":p.Volume=volume=Math.Clamp(Num("value"),0,100);break;
            case "seek":if(playing!=0){p.Time=Math.Max(0,Num("ms"));systemPlayback?.Update(Num("ms"),p.Length,p.State==VLCState.Paused,true);}break;
        }
    }
    static IEnumerable<DriveInfo> Drives()=>DriveInfo.GetDrives().Where(d=>d.DriveType is DriveType.Fixed or DriveType.Removable && d.IsReady);
}
