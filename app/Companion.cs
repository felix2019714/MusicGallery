using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Collections.Concurrent;


namespace MusicGallery;

record Lookup(string Title,string Artist,string Album,double Duration);
record Detail(string Kind,string Value,string Source,string Status="ok");

sealed class Companion(Library lib,HttpMessageHandler? handler=null)
{

    readonly HttpClient http=new(handler??new HttpClientHandler {UseCookies=false,MaxAutomaticRedirections=5,AutomaticDecompression=System.Net.DecompressionMethods.All}){
        Timeout=TimeSpan.FromSeconds(10), MaxResponseContentBufferSize=10_000_000
    };
    sealed class Pace(int interval){
        readonly SemaphoreSlim mutex=new(1,1);
        long last=-interval;
        public async Task Wait(CancellationToken ct){
            await mutex.WaitAsync(ct);
            try{
                long wait=interval-(Environment.TickCount64-last);
                if(wait>0)await Task.Delay((int)wait,ct);
                last=Environment.TickCount64;
            }finally{mutex.Release();}
        }
    }
    static readonly Pace archivePace=new(1100),storePace=new(3100);
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,ExactSpelling=true)]
    static extern int LCMapStringW(uint locale,uint flags,string source,int count,[Out] char[] target,int capacity);
    static string Clean(string s){
        s=Regex.Replace(s.Normalize(NormalizationForm.FormKC).ToLowerInvariant(),@"[^\p{L}\p{N}]","");
        if(s.Any(c=>c>='一'&&c<='鿿')){
            const uint simplified=0x02000000;
            var chars=new char[s.Length*2];
            int count=LCMapStringW(0x0804,simplified,s,s.Length,chars,chars.Length);
            if(count>0)return new string(chars,0,count);
        }
        return s;
    }
    static string BaseTitle(string s)=>Clean(Regex.Replace(s,@"[（(【\[][^）)】\]]*(?:电影|電影|电视剧|電視劇|主题曲|主題曲|插曲|片尾曲|片头曲|片頭曲|原声带|原聲帶|soundtrack)[^）)】\]]*[）)】\]]","",RegexOptions.IgnoreCase));
    readonly SemaphoreSlim[] gates=Enumerable.Range(0,512).Select(_=>new SemaphoreSlim(1,1)).ToArray();
    readonly ConcurrentDictionary<(int,string),(Lookup query,string status,long until)> misses=new();
    static string Get(JsonElement item,string key)=>item.ValueKind==JsonValueKind.Object&&item.TryGetProperty(key,out var v)&&v.ValueKind==JsonValueKind.String?v.GetString()??"":"";
    static IEnumerable<JsonElement> Items(JsonElement item,string key)=>
        item.TryGetProperty(key,out var list)&&list.ValueKind==JsonValueKind.Array?list.EnumerateArray():[];
    static string Clip(string value){
        value=Regex.Replace(value,@"[\p{Cc}\\/]+"," ").Trim();
        return value.Length>160?value[..160]:value;
    }
    public static Lookup Identify(Track t,string title,string artist,string album){
        if(title.Length>0)return new(Clip(title),Clip(artist),Clip(album),t.Duration);
        title=t.Title;artist=t.Artist;
        if(title==Path.GetFileNameWithoutExtension(t.Path)){
            title=Regex.Replace(title,@"^\s*\d{1,3}[.、\s_-]+\s*(?=\D)","");
            var parts=Regex.Split(title,@"\s+[-–—]\s+");
            if(parts.Length==2 && (artist==""||Clean(artist)==Clean(parts[0]))){
                artist=parts[0];title=parts[1];
            }
        }
        return new(Clip(title),Clip(artist),Clip(t.Album),t.Duration);
    }
    static string ReadText(string path){
        if(new FileInfo(path) is not {Exists:true,Length:>0 and <1500000})return "";
        var data=File.ReadAllBytes(path);
        try{
            using var r=new StreamReader(new MemoryStream(data),new UTF8Encoding(false,true),true);
            return r.ReadToEnd().Trim();
        }catch(DecoderFallbackException){
            Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
            return Encoding.GetEncoding(54936).GetString(data).Trim();
        }
    }
    public static bool Timed(string text)=>Regex.IsMatch(text,@"\[\d{1,3}:\d{1,2}(?:[.,:]\d+)?\]|<p\s[^>]*begin=");
    (Detail? lyric,Detail? art) Local(Track track,string preference,bool readArt=true){
        string lyric="",source="",image="",artSource="";
        foreach(var ext in new[]{".lrc",".ttml"}){
            try{lyric=ReadText(Path.ChangeExtension(track.Path,ext));}catch(Exception){}
            if(lyric.Length>0){source="本地 "+ext[1..].ToUpperInvariant();break;}
        }
        var sidecar=lyric.Length>0?new Detail("lyrics",lyric,source):null;
        lyric="";
        try{
            using var audio=TagLib.File.Create(track.Path);
            if(lyric.Length==0){
                if(audio.GetTag(TagLib.TagTypes.Id3v2) is TagLib.Id3v2.Tag id3){
                    var frame=id3.GetFrames<TagLib.Id3v2.SynchronisedLyricsFrame>()
                        .FirstOrDefault(f=>f.Format==TagLib.Id3v2.TimestampFormat.AbsoluteMilliseconds);
                    if(frame!=null){
                        lyric=string.Join("\n",frame.Text.Select(w=>$"[{w.Time/60000:00}:{w.Time/1000%60:00}.{w.Time%1000:000}]{w.Text}"));
                        source="内嵌 SYLT";
                    }
                }
            }
            if(lyric.Length==0){
                lyric=audio.Tag.Lyrics?.Trim()??"";
                source="内嵌歌词";
            }
            var pics=audio.Tag.Pictures;
            var pic=pics.FirstOrDefault(p=>p.Type==TagLib.PictureType.FrontCover)??pics.FirstOrDefault();
            if(readArt&&pic!=null){image=lib.Thumbnail(pic.Data.Data,1024);artSource="内嵌封面";}
        }catch(Exception){}
        if(readArt&&image==""){
            var dir=Path.GetDirectoryName(track.Path)!;
            foreach(var stem in new[]{Path.GetFileNameWithoutExtension(track.Path),"cover","folder","front","album"}){
                foreach(var ext in new[]{".jpg",".png",".jpeg",".webp"}){
                    try{
                        var path=Path.Combine(dir,stem+ext);
                        if(new FileInfo(path) is {Exists:true,Length:>0 and <20000000,LinkTarget:null})
                            image=lib.Thumbnail(File.ReadAllBytes(path),1024);
                    }catch(Exception){}
                    if(image!="")break;
                }
                if(image!=""){artSource="本地封面";break;}
            }
        }
        if(readArt&&image==""&&track.Cover!=""&&File.Exists(Path.Combine(lib.Covers,track.Cover))){
            image=track.Cover;artSource="本地封面";
        }
        var embedded=lyric.Length>0?new Detail("lyrics",lyric,source):null;
        var chosen=preference=="embedded"?embedded??sidecar:sidecar??embedded;
        // Prefer the selected local source when both have a usable timeline.
        if(chosen!=null&&!Timed(chosen.Value)){
            var other=chosen==embedded?sidecar:embedded;
            if(other!=null&&Timed(other.Value))chosen=other;
        }
        return (chosen,image.Length>0?new("image",image,artSource):null);
    }
    public void ResetNetworkErrors(){
        foreach(var pair in misses)if(pair.Value.status=="error")misses.TryRemove(pair.Key,out _);
    }
    public async Task Run(Track t,Lookup lookup,bool online,bool force,Action<Detail> report,CancellationToken ct,string preference="file",string? only=null){
        if(only!=null){
            var cached=lib.Cache.Read(t.Id,only,lookup);
            if(cached!=null&&(only=="image"||cached.Status=="instrumental"||Timed(cached.Value)))return;
        }
        var (words,art)=Local(t,preference,only!="lyrics");
        ct.ThrowIfCancellationRequested();
        async Task Resolve(string kind,Detail? local){
            if(local!=null&&(kind=="image"||preference!="network"&&Timed(local.Value))){report(local);return;}
            // A playback request joins an in-progress import, then reads its result.
            // Lyrics and artwork have separate locks so neither has to wait for the other.
            var gate=gates[(t.Id&255)*2+(kind=="image"?1:0)];
            await gate.WaitAsync(ct);
            try{
                var hit=lib.Cache.Read(t.Id,kind,lookup);
                if(hit!=null)hit=hit with{Source=hit.Source+" · 缓存"};
                Detail? Best(Detail? candidate){
                    if(local!=null&&(candidate==null||!Timed(candidate.Value))&&(Timed(local.Value)||preference!="network"))return local;
                    return candidate??local;
                }
                bool needsTimeline=kind=="lyrics"&&hit?.Status=="ok"&&!Timed(hit.Value);
                if(hit!=null&&(!online||!force&&!needsTimeline)){report(Best(hit)!);return;}
                if(!online||lookup.Title==""){report(local??new(kind,"","","offline"));return;}
                try{
                    var key=(t.Id,kind);
                    if(!force&&misses.TryGetValue(key,out var miss)&&miss.query==lookup&&miss.until>Environment.TickCount64){
                        report(Best(hit)??new(kind,"","",miss.status));return;
                    }
                    // Display untimed words immediately while looking for their timeline.
                    if(kind=="lyrics"&&Best(hit) is {Status:"ok"} draft)report(draft);
                    var match=kind=="lyrics"?await Lyrics(lookup,ct):await Artwork(lookup,ct);
                    ct.ThrowIfCancellationRequested();
                    if(match==null){
                        misses[key]=(lookup,"none",Environment.TickCount64+1_800_000);
                        report(Best(hit)??new(kind,"","","none"));return;
                    }
                    if(kind=="lyrics"&&!Timed(match.Value))misses[key]=(lookup,"none",Environment.TickCount64+1_800_000);
                    else misses.TryRemove(key,out _);
                    if(hit!=null&&kind=="lyrics"&&Timed(hit.Value)&&!Timed(match.Value)){report(hit);return;}
                    try{lib.Cache.Write(t.Id,lookup,match);}
                    catch(Exception){match=match with{Source=match.Source+" · 缓存写入失败"};}
                    report(Best(match)!);
                }catch(Exception) when(!ct.IsCancellationRequested){
                    misses[(t.Id,kind)]=(lookup,"error",Environment.TickCount64+60_000);
                    report(only==null?Best(hit)??new(kind,"","","error"):new(kind,"","","error"));
                }
            }finally{gate.Release();}
        }
        if(only=="lyrics")await Resolve("lyrics",words);
        else if(only=="image")await Resolve("image",art);
        else await Task.WhenAll(Resolve("lyrics",words),Resolve("image",art));
    }
    async Task<byte[]?> Request(string url,bool image,CancellationToken ct){
        for(int n=0;n<2;n++){
            if(url.StartsWith("https://musicbrainz.org/"))await archivePace.Wait(ct);
            using var request=new HttpRequestMessage(HttpMethod.Get,url);
            request.Headers.UserAgent.ParseAdd($"MusicGalleryDesktop/{typeof(Companion).Assembly.GetName().Version!.ToString(3)} (Windows x64)");
            request.Headers.Accept.ParseAdd(image?"image/*":"application/json");
            using var response=await http.SendAsync(request,ct);
            if(response.StatusCode==System.Net.HttpStatusCode.NotFound)return null;
            if(n==0&&(int)response.StatusCode is 429 or 503){
                var delay=response.Headers.RetryAfter?.Delta??TimeSpan.FromSeconds(1.5);
                if(delay.TotalSeconds>6)response.EnsureSuccessStatusCode();
                await Task.Delay(delay,ct);continue;
            }
            response.EnsureSuccessStatusCode();
            var type=response.Content.Headers.ContentType?.MediaType;
            if(image?type?.StartsWith("image/")!=true:type!="application/json"&&!(request.RequestUri?.Host=="music.163.com"&&type=="text/plain")&&!(request.RequestUri?.Host=="itunes.apple.com"&&type=="text/javascript"))throw new InvalidDataException();
            return await response.Content.ReadAsByteArrayAsync(ct);
        }
        return null;
    }
    async Task<Detail?> Lyrics(Lookup q,CancellationToken ct){
        string url="https://lrclib.net/api/search?track_name="+Uri.EscapeDataString(q.Title);
        if(q.Artist!="")url+="&artist_name="+Uri.EscapeDataString(q.Artist);
        var data=await Request(url,false,ct);
        if(data==null)return null;
        using var doc=JsonDocument.Parse(data);
        double best=-1;
        Detail? result=null;
        foreach(var r in doc.RootElement.EnumerateArray()){
            if(BaseTitle(Get(r,"trackName"))!=BaseTitle(q.Title))continue;
            var artist=Clean(Get(r,"artistName"));
            if(q.Artist!=""&&!artist.Contains(Clean(q.Artist)))continue;
            double delta=q.Duration>0&&r.TryGetProperty("duration",out var d)&&d.ValueKind==JsonValueKind.Number?
                Math.Abs(q.Duration-d.GetDouble()):double.MaxValue;
            bool sameAlbum=q.Album!=""&&Clean(q.Album)==Clean(Get(r,"albumName"));
            if(q.Artist==""&&!sameAlbum&&delta>3)continue;
            if(delta is >12 and <double.MaxValue && !sameAlbum)continue;
            string synced=Get(r,"syncedLyrics"),plain=Get(r,"plainLyrics");
            bool timed=Timed(synced);
            if(!timed&&plain=="")plain=synced;
            bool instrumental=r.TryGetProperty("instrumental",out var inst)&&inst.ValueKind==JsonValueKind.True;
            if(!timed&&string.IsNullOrWhiteSpace(plain)&&!instrumental)continue;
            double score=(timed?30:0)+(timed&&Regex.IsMatch(synced,@"<\d+:\d+")?8:0)+(sameAlbum?4:0)+Math.Max(0,5-delta)+(artist==Clean(q.Artist)?4:0);
            if(score<=best)continue;
            best=score;result=new("lyrics",timed?synced:plain,"LRCLIB",instrumental&&!timed&&plain==""?"instrumental":"ok");
        }
        return result;
    }
    static string Phrase(string s)=>"\""+s.Replace("\""," ")+"\"";
    async Task<Detail?> AlbumImage(Lookup q,CancellationToken ct){
        // Query catalogue metadata only. Do not follow stream or preview links.
        bool album=q.Album!="" && q.Artist!="";
        string subject=album?q.Album:q.Title;
        string term=Uri.EscapeDataString((subject+" "+q.Artist).Trim());
        var data=await Request($"https://music.163.com/api/search/get?s={term}&type={(album?10:1)}&offset=0&limit=10",false,ct);
        if(data==null)return null;
        using var doc=JsonDocument.Parse(data);
        if(!doc.RootElement.TryGetProperty("result",out var result)||result.ValueKind!=JsonValueKind.Object)return null;
        foreach(var entry in Items(result,album?"albums":"songs")){
            if(Clean(Get(entry,"name"))!=Clean(subject))continue;
            var names=Items(entry,"artists").Select(a=>Clean(Get(a,"name"))).ToList();
            if(entry.TryGetProperty("artist",out var a))names.Add(Clean(Get(a,"name")));
            if(q.Artist!=""&&!names.Contains(Clean(q.Artist))&&!string.Join("",names).Contains(Clean(q.Artist)))continue;
            if(q.Artist==""&&(!entry.TryGetProperty("duration",out var len)||!len.TryGetInt32(out int ms)||q.Duration<1||Math.Abs(ms/1000d-q.Duration)>3))continue;
            var meta=entry;
            if(!album&&!entry.TryGetProperty("album",out meta))continue;
            string href=Get(meta,"picUrl");
            if(href==""&&!album&&meta.TryGetProperty("id",out var number)&&number.TryGetInt64(out var albumId)){
                var info=await Request($"https://music.163.com/api/album/{albumId}",false,ct);
                if(info==null)return null;
                using var detail=JsonDocument.Parse(info);
                if(detail.RootElement.TryGetProperty("album",out var record))href=Get(record,"picUrl");
            }
            if(!Uri.TryCreate(href,UriKind.Absolute,out var url)||!url.Host.EndsWith(".music.126.net",StringComparison.OrdinalIgnoreCase)||
                !url.IsDefaultPort||url.UserInfo!=""||!url.AbsolutePath.EndsWith(".jpg",StringComparison.OrdinalIgnoreCase))continue;
            var bytes=await Request("https://"+url.Host+url.AbsolutePath+"?param=900y900",true,ct);
            if(bytes==null)continue;
            string image=lib.Thumbnail(bytes,1024,lib.Cache.Paths.Images);
            if(image!="")return new("image",image,"网易云音乐");
        }
        return null;
    }
    // Catalogue search only. Only the artwork URL is accepted, never a media preview.
    async Task<Detail?> StoreCover(Lookup q,CancellationToken ct){
        var term=Uri.EscapeDataString((q.Title+" "+q.Artist).Trim());
        string market=Regex.IsMatch(q.Title+q.Artist,@"[一-鿿]")?"hk":"us";
        var data=await Request($"https://itunes.apple.com/search?entity=song&term={term}&country={market}&limit=20",false,ct);
        if(data==null)return null;
        using var doc=JsonDocument.Parse(data);
        string title=BaseTitle(q.Title),artist=Clean(q.Artist),album=Clean(q.Album);
        if(title.Length==0)return null;
        var candidates=new List<(int score,Uri image)>();
        foreach(var row in Items(doc.RootElement,"results")){
            if(BaseTitle(Get(row,"trackName"))!=title)continue;
            string who=Clean(Get(row,"artistName"));
            bool exact=artist!=""&&who==artist;
            bool sameAlbum=album!=""&&Clean(Get(row,"collectionName"))==album;
            double delta=q.Duration>0&&row.TryGetProperty("trackTimeMillis",out var ms)&&ms.TryGetInt32(out var n)?Math.Abs(q.Duration-n/1000d):double.MaxValue;
            if(!exact&&!(artist.Length>0&&who.Contains(artist))&&!(artist==""&&(sameAlbum||delta<=3)))continue;
            if(!sameAlbum&&delta is >12 and <double.MaxValue)continue;
            if(!Uri.TryCreate(Get(row,"artworkUrl100"),UriKind.Absolute,out var uri)||uri.Scheme!="https"||
               !uri.IsDefaultPort||uri.UserInfo!=""||!uri.Host.EndsWith(".mzstatic.com",StringComparison.OrdinalIgnoreCase)||
               !uri.AbsolutePath.StartsWith("/image/")||!uri.AbsolutePath.EndsWith(".jpg",StringComparison.OrdinalIgnoreCase))continue;
            candidates.Add(((exact?4:0)+(sameAlbum?10:0)+(delta<=3?5:0),uri));
        }
        foreach(var (_,uri) in candidates.OrderByDescending(x=>x.score).DistinctBy(x=>x.image).Take(2)){
            var bytes=await Request(uri.AbsoluteUri.Replace("/100x100bb.jpg","/600x600bb.jpg"),true,ct);
            if(bytes==null)continue;
            string image=lib.Thumbnail(bytes,1024,lib.Cache.Paths.Images);
            if(image!="")return new("image",image,"iTunes");
        }
        return null;
    }
    internal async Task<Detail?> Artwork(Lookup q,CancellationToken ct){
        try{
            using var fast=CancellationTokenSource.CreateLinkedTokenSource(ct);
            fast.CancelAfter(TimeSpan.FromSeconds(4));
            var image=await AlbumImage(q,fast.Token);
            if(image!=null)return image;
        }catch(Exception) when(!ct.IsCancellationRequested){}
        try{
            if(handler==null)await storePace.Wait(ct);
            using var fallback=CancellationTokenSource.CreateLinkedTokenSource(ct);
            fallback.CancelAfter(TimeSpan.FromSeconds(6));
            var image=await StoreCover(q,fallback.Token);
            if(image!=null)return image;
        }catch(Exception) when(!ct.IsCancellationRequested){}
        var candidates=new List<(string kind,string id,int score)>();
        async Task Search(bool byAlbum){
            string entity=byAlbum?"release-group":"recording";
            string query=(byAlbum?"releasegroup:"+Phrase(q.Album):"recording:"+Phrase(q.Title))+
                (q.Artist==""?"":" AND artist:"+Phrase(q.Artist));
            var bytes=await Request("https://musicbrainz.org/ws/2/"+entity+"/?fmt=json&limit=8&query="+Uri.EscapeDataString(query),false,ct);
            if(bytes==null)return;
            using var doc=JsonDocument.Parse(bytes);
            foreach(var item in Items(doc.RootElement,entity+"s")){
                if(Clean(Get(item,"title"))!=Clean(byAlbum?q.Album:q.Title))continue;
                string artist=Clean(string.Join(" ",Items(item,"artist-credit").Select(x=>Get(x,"name"))));
                if(q.Artist!=""&&!artist.Contains(Clean(q.Artist)))continue;
                if(byAlbum)candidates.Add((entity,Get(item,"id"),8));
                else{
                    bool close=item.TryGetProperty("length",out var length)&&length.TryGetInt32(out var ms)&&Math.Abs(ms/1000d-q.Duration)<4;
                    foreach(var r in Items(item,"releases")){
                        bool same=q.Album!=""&&Clean(Get(r,"title"))==Clean(q.Album);
                        if(q.Artist==""&&!same&&!close)continue;
                        int score=(same?8:0)+(close?4:0)+(Get(r,"status")=="Official"?1:0);
                        if(r.TryGetProperty("release-group",out var group))candidates.Add(("release-group",Get(group,"id"),score+1));
                        candidates.Add(("release",Get(r,"id"),score));
                    }
                }
            }
        }
        if(q.Album!=""&&q.Artist!="")await Search(true);
        for(int pass=0;pass<2;pass++){
            if(pass==1){candidates.Clear();await Search(false);}
            foreach(var candidate in candidates.OrderByDescending(x=>x.score).DistinctBy(x=>x.id).Take(3)){
                if(!Guid.TryParse(candidate.id,out var id))continue;
                var data=await Request($"https://coverartarchive.org/{candidate.kind}/{id:D}/front-500",true,ct);
                if(data==null)continue;
                var file=lib.Thumbnail(data,1024,lib.Cache.Paths.Images);
                if(file!="")return new("image",file,"Cover Art Archive");
            }
        }
        return null;
    }
}
