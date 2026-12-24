using System.Buffers.Binary;
using System.Text.Json;
using System.Windows.Media.Imaging;
using System.Security.Cryptography;

namespace MusicGallery;

record Track(int Id, string Path, long Stamp, long Size, long Added, string Title, string Artist,
    string Album, string Genre, uint Year, uint Number, uint Disc, double Duration, int Rate, string Cover, bool Missing=false, string Digest="");

record Catalog(List<string> Sources, List<Track> Tracks, int Next=1);

sealed class Library(string home)
{
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    public Catalog Data { get; private set; } = new([],[]);
    public Dictionary<int,Track> Map {get;private set;} = [];
    public MediaCache Cache {get;}=new(home);
    public string Covers => Path.Combine(home,"art");
    string Index => Path.Combine(home,"library.json");
    public string State => Path.Combine(home,"state.json");
    public static void Save(string path, string data)
    {
        File.WriteAllText(path+".tmp",data);
        if(File.Exists(path)) File.Replace(path+".tmp",path,path+".bak",true);
        else File.Move(path+".tmp",path);
    }
    public static T Load<T>(string path,T empty)
    {
        if(!File.Exists(path))return empty;
        try {return JsonSerializer.Deserialize<T>(File.ReadAllBytes(path),Json) ?? empty;}
        catch(JsonException) {return JsonSerializer.Deserialize<T>(File.ReadAllBytes(path+".bak"),Json) ?? empty;}
    }
    public void Open(){
        Directory.CreateDirectory(Covers);
        Cache.Open();
        Data=Load(Index,Data);
        Map=Data.Tracks.ToDictionary(x=>x.Id);
    }
    public void Commit(Catalog data){
        Save(Index,JsonSerializer.Serialize(data,Json));
        Data=data;
        Map=data.Tracks.ToDictionary(x=>x.Id);
    }
    public static bool Under(string path,string root) =>
        path.StartsWith(Path.EndsInDirectorySeparator(root)?root:root+"\\",StringComparison.OrdinalIgnoreCase);
    public Catalog Remove(string root){
        var sources=Data.Sources.Where(s=>s!=root).ToList();
        return new(sources,Data.Tracks.Where(t=>sources.Any(s=>Under(t.Path,s))).ToList(),Data.Next);
    }

    static readonly HashSet<string> Extensions=new(StringComparer.OrdinalIgnoreCase){
        ".mp3",".flac",".wav",".m4a",".aac",".ogg",".opus",".wma",".aif",".aiff",".ape",".wv",".alac",".mpc",".oga",".m4b",".dsf",".dff"
    };
    static readonly HashSet<string> SystemDirs=new(StringComparer.OrdinalIgnoreCase){
        "$RECYCLE.BIN","System Volume Information","Recovery","Windows","Program Files","Program Files (x86)","ProgramData","$WinREAgent","Windows.old"
    };
    public Catalog Scan(string? add,CancellationToken token,Action<int,int,int,string> progress)
    {
        var sources=Data.Sources.Select(Path.GetFullPath).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        if(add!=null)add=Path.GetFullPath(add);
        if(add!=null&&!sources.Contains(add,StringComparer.OrdinalIgnoreCase)) sources.Add(add);
        var byPath=Data.Tracks.ToDictionary(x=>x.Path,StringComparer.OrdinalIgnoreCase);
        var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var dirs=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        int next=Data.Next, errors=0, offline=0, count=0;
        var watch=System.Diagnostics.Stopwatch.StartNew();
        var todo=new Stack<string>(sources);
        while(todo.TryPop(out var dir)){
            token.ThrowIfCancellationRequested();
            if(!dirs.Add(dir))continue;
            if(!Directory.Exists(dir)){offline++;continue;}
            try{
                bool root=Path.GetPathRoot(dir)==dir;
                foreach(var f in new DirectoryInfo(dir).EnumerateFileSystemInfos()){
                    token.ThrowIfCancellationRequested();
                    if(watch.ElapsedMilliseconds>160){
                        progress(count,errors,offline,dir);watch.Restart();
                    }
                    if((f.Attributes&(FileAttributes.ReparsePoint|FileAttributes.Offline))!=0)continue;
                    if(f is DirectoryInfo){
                        if(!(root&&SystemDirs.Contains(f.Name)) && !Under(f.FullName,home) &&
                            !string.Equals(f.FullName,home,StringComparison.OrdinalIgnoreCase))
                            todo.Push(f.FullName);
                        continue;
                    }
                    if(!Extensions.Contains(f.Extension)||!seen.Add(f.FullName))continue;
                    try{
                        var file=(FileInfo)f;
                        byPath.TryGetValue(file.FullName,out var old);
                        if(old!=null && file.Length==old.Size && file.LastWriteTimeUtc.Ticks==old.Stamp)
                            byPath[file.FullName]=old with {Missing=false};
                        else{
                            var t=Read(file,old,old?.Id??next++,out bool fallback);
                            byPath[file.FullName]=t;
                            if(fallback)errors++;
                        }
                        count++;
                    }catch(Exception ex) when(ex is IOException or UnauthorizedAccessException){errors++;}
                }
            }catch(Exception ex) when(ex is IOException or UnauthorizedAccessException){errors++;}
        }
        foreach(var t in Data.Tracks){
            token.ThrowIfCancellationRequested();
            if(!seen.Contains(t.Path))byPath[t.Path]=t with{Missing=!File.Exists(t.Path)};
        }
        // Only hash size collisions. A rescan reuses results for unchanged files.
        foreach(var group in byPath.Values.Where(x=>!x.Missing&&x.Size>0).GroupBy(x=>x.Size).Where(g=>g.Count()>1).ToList()){
            foreach(var t in group.Where(x=>x.Digest=="")){
                token.ThrowIfCancellationRequested();
                if(watch.ElapsedMilliseconds>180){progress(count,errors,offline,"正在核对重复文件");watch.Restart();}
                try{
                    using var stream=File.OpenRead(t.Path);
                    var digest=SHA256.HashDataAsync(stream,token).AsTask().GetAwaiter().GetResult();
                    byPath[t.Path]=t with{Digest=Convert.ToHexString(digest)};
                }catch(IOException){}catch(UnauthorizedAccessException){}
            }
        }
        progress(count,errors,offline,"");
        return new(sources,byPath.Values.ToList(),next);
    }
    Track Read(FileInfo file,Track? old,int id,out bool fallback){
        string title=Path.GetFileNameWithoutExtension(file.Name),artist="",album="",genre="",cover="";
        uint year=0,no=0,disc=0;
        double duration=0;
        int rate=0;
        fallback=false;
        try{
            using var audio=TagLib.File.Create(file.FullName);
            var t=audio.Tag;
            title=string.IsNullOrWhiteSpace(t.Title)?title:t.Title.Trim();
            artist=t.JoinedPerformers;
            if(string.IsNullOrWhiteSpace(artist))artist=t.JoinedAlbumArtists;
            album=t.Album??"";genre=t.FirstGenre??"";year=t.Year;no=t.Track;disc=t.Disc;
            rate=audio.Properties.AudioBitrate;
            duration=Math.Max(0,audio.Properties.Duration.TotalSeconds);
            if(file.Extension.Equals(".mp3",StringComparison.OrdinalIgnoreCase))
                duration=FrameDuration(file)??duration;
            var picture=t.Pictures.FirstOrDefault(x=>x.Type==TagLib.PictureType.FrontCover)??t.Pictures.FirstOrDefault();
            if(picture!=null)cover=Thumbnail(picture.Data.Data);
        }catch(Exception){fallback=true;}
        if(cover==""){
            foreach(var name in new[]{"cover.jpg","folder.jpg","cover.png","front.jpg"}){
                var p=Path.Combine(file.DirectoryName!,name);
                try{if(new FileInfo(p) is {Exists:true,Length:<12000000}){cover=Thumbnail(File.ReadAllBytes(p));break;}}catch(IOException){}catch(UnauthorizedAccessException){}
            }
        }
        return new(id,file.FullName,file.LastWriteTimeUtc.Ticks,file.Length,old?.Added??DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            title,artist??"",album,genre,year,no,disc,duration,rate,cover);
    }
    // In some MP3 files the Info frame has a different bitrate from the audio.
    // Use its frame count instead of extrapolating from that single bitrate.
    static double? FrameDuration(FileInfo file){
        using var input=file.OpenRead();
        Span<byte> b=stackalloc byte[64];
        if(input.Read(b)<64)return null;
        if(b.StartsWith("ID3"u8)){
            long len=10;
            for(int i=6;i<10;i++)len+=(long)(b[i]&127)<<(7*(9-i));
            input.Position=len;
            if(input.Read(b)<64)return null;
        }
        if(b[0]!=255||(b[1]&0xe6)!=0xe2)return null;
        int v=b[1]>>3&3,index=b[2]>>2&3;
        if(index==3||v==1)return null;
        int rate=(index switch{0=>44100,1=>48000,_=>32000})/(v==3?1:v==2?2:4);
        bool mono=b[3]>>6==3;
        int offset=4+(v==3?(mono?17:32):(mono?9:17));
        var marker=b[offset..];
        if(!(marker.StartsWith("Xing"u8)||marker.StartsWith("Info"u8))||(marker[7]&1)==0)return null;
        var frames=BinaryPrimitives.ReadUInt32BigEndian(marker[8..]);
        var length=frames*(v==3?1152d:576d)/rate;
        return length is >0 and <604800?length:null;
    }
    public string Thumbnail(byte[] data,int size=384,string? folder=null){
        if(data.Length is 0 or > 20000000)return "";
        try{
            string name=Convert.ToHexString(SHA256.HashData(data))+(size==384?"":"-hd")+".jpg",path=Path.Combine(folder??Covers,name);
            if(folder!=null)Directory.CreateDirectory(folder);
            if(!File.Exists(path)){
                using var ms=new MemoryStream(data);
                var image=new BitmapImage();
                image.BeginInit();image.CacheOption=BitmapCacheOption.OnLoad;image.DecodePixelWidth=size;
                image.StreamSource=ms;image.EndInit();image.Freeze();
                var encoder=new JpegBitmapEncoder{QualityLevel=90};
                encoder.Frames.Add(BitmapFrame.Create(image));
                var tmp=path+Guid.NewGuid().ToString("N")+".tmp";
                using(var stream=File.Create(tmp))encoder.Save(stream);
                File.Move(tmp,path,true);
            }
            return name;
        }catch(Exception){return "";}
    }
}
