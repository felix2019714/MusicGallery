using Windows.Media;
using Windows.Storage;
using Windows.Storage.Streams;
using Transport=Windows.Media.SystemMediaTransportControls;
using SessionHost=Windows.Media.Playback.MediaPlayer;
using Status=Windows.Media.MediaPlaybackStatus;

namespace MusicGallery;

// LibVLC is the only playback engine. The WinRT object hosts the desktop
// media session without ever opening an audio source.
sealed class SystemPlayback(Action<string,long> dispatch,Action<Exception> log):IDisposable
{
    SessionHost? host;
    Transport? controls;
    Track? current;
    string? artwork;
    int revision;
    long duration,lastMs=-1,lastTick;
    Status status=Status.Closed;
    public int Id=>current?.Id??0;
    void Connect(){
        if(controls!=null)return;
        host=new SessionHost();
        host.CommandManager.IsEnabled=false;
        var c=host.SystemMediaTransportControls;
        c.IsPlayEnabled=c.IsPauseEnabled=c.IsNextEnabled=c.IsPreviousEnabled=c.IsStopEnabled=true;
        c.ButtonPressed+=Button;
        c.PlaybackPositionChangeRequested+=Position;
        controls=c;
    }
    void Button(Transport sender,SystemMediaTransportControlsButtonPressedEventArgs e){
        string op=e.Button switch{
            SystemMediaTransportControlsButton.Play=>"play",
            SystemMediaTransportControlsButton.Pause=>"pause",
            SystemMediaTransportControlsButton.Next=>"next",
            SystemMediaTransportControlsButton.Previous=>"prev",
            SystemMediaTransportControlsButton.Stop=>"stop",
            _=>""
        };
        if(op!=""&&current!=null)dispatch(op,0);
    }
    void Position(Transport sender,PlaybackPositionChangeRequestedEventArgs e){
        if(current!=null)dispatch("seek",Math.Max(0,(long)e.RequestedPlaybackPosition.TotalMilliseconds));
    }
    public void Start(Track song,string? path){
        try{
            Connect();
            current=song;artwork=null;revision++;lastMs=-1;
            duration=(long)(song.Duration*1000);
            var c=controls!;
            c.IsEnabled=true;
            var display=c.DisplayUpdater;
            display.ClearAll();
            display.Type=MediaPlaybackType.Music;
            var music=display.MusicProperties;
            music.Title=song.Title;
            music.Artist=song.Artist;
            music.AlbumTitle=song.Album;
            music.TrackNumber=song.Number;
            display.Update();
            c.PlaybackStatus=status=Status.Changing;
            Update(0,duration,false,true);
            SetArtwork(song.Id,path);
        }catch(Exception ex){log(ex);Dispose();}
    }
    public async void SetArtwork(int id,string? path){
        if(controls==null||id!=Id||string.IsNullOrEmpty(path)||artwork==path)return;
        artwork=path;
        int ticket=++revision;
        try{
            var file=await StorageFile.GetFileFromPathAsync(path);
            if(controls==null||ticket!=revision||id!=Id)return;
            var d=controls.DisplayUpdater;
            d.Thumbnail=RandomAccessStreamReference.CreateFromFile(file);
            d.Update();
        }catch(Exception ex){if(ticket==revision){artwork=null;log(ex);}}
    }
    public void Update(long ms,long length,bool paused,bool force=false){
        if(controls==null||current==null)return;
        try{
            var next=paused?Status.Paused:Status.Playing;
            if(next!=status){controls.PlaybackStatus=status=next;force=true;}
            if(length>0&&duration!=length){duration=length;force=true;}
            if(duration<=0)return;
            ms=Math.Clamp(ms,0,duration);
            long now=Environment.TickCount64;
            if(!force&&Math.Abs(ms-lastMs)<1800&&(paused||now-lastTick<1000))return;
            controls.UpdateTimelineProperties(new SystemMediaTransportControlsTimelineProperties{
                StartTime=TimeSpan.Zero,MinSeekTime=TimeSpan.Zero,
                Position=TimeSpan.FromMilliseconds(ms),EndTime=TimeSpan.FromMilliseconds(duration),
                MaxSeekTime=TimeSpan.FromMilliseconds(duration)
            });
            lastTick=now;lastMs=ms;
        }catch(Exception ex){log(ex);}
    }
    public void Stop(){
        revision++;current=null;artwork=null;
        if(controls==null)return;
        try{
            controls.PlaybackStatus=status=Status.Stopped;
            controls.DisplayUpdater.ClearAll();
            controls.DisplayUpdater.Update();
            controls.IsEnabled=false;
        }catch(Exception ex){log(ex);}
    }
    public void Dispose(){
        Stop();
        if(controls!=null){
            try{controls.ButtonPressed-=Button;controls.PlaybackPositionChangeRequested-=Position;}catch(Exception ex){log(ex);}
            controls=null;
        }
        try{host?.Dispose();}catch(Exception ex){log(ex);}
        host=null;
    }
}
