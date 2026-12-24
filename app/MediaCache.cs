using System.Text.Json;
using System.Text.RegularExpressions;
using System.Text;
using System.Security.Cryptography;

namespace MusicGallery;

record CachePaths(string Lyrics,string Images);
record MatchLink(int TrackId,string File,string Source,string Status,Lookup? Song=null);

sealed class MediaCache(string home)
{
    string Config=>Path.Combine(home,"cache-paths.json");
    CachePaths Defaults=>new(Path.Combine(home,"cache","Lyrics"),Path.Combine(home,"cache","Covers"));
    public CachePaths Paths {get;private set;}=new("","");
    public void Open(){
        Paths=Library.Load(Config,Defaults);
        foreach(string dir in new[]{Paths.Lyrics,Paths.Images}){
            try{Directory.CreateDirectory(dir);}catch(IOException){}catch(UnauthorizedAccessException){}
        }
    }
    public void Configure(bool words,string? parent){
        string old=words?Paths.Lyrics:Paths.Images;
        string dest=parent==null?(words?Defaults.Lyrics:Defaults.Images):
            Path.Combine(parent,words?"MusicGallery-Lyrics":"MusicGallery-Covers");
        if(old.Equals(dest,StringComparison.OrdinalIgnoreCase))return;
        Directory.CreateDirectory(dest);
        // Only copy MusicGallery cache entries. Keep the previous location intact.
        using(var probe=new FileStream(Path.Combine(dest,Guid.NewGuid()+".probe"),FileMode.CreateNew,FileAccess.Write,FileShare.None,1,FileOptions.DeleteOnClose)){}
        if(Directory.Exists(old)){
            foreach(var path in Directory.EnumerateFiles(old)){
                string name=Path.GetFileName(path);
                if(!Regex.IsMatch(name,@"^(?:track-\d+-[A-F0-9]{64}\.(?:json|lrc|txt)|[A-F0-9]{64}-hd\.jpg)$"))continue;
                if((File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)continue;
                var target=Path.Combine(dest,name);
                if(!File.Exists(target))File.Copy(path,target);
            }
        }
        var next=words?Paths with{Lyrics=dest}:Paths with{Images=dest};
        Library.Save(Config,JsonSerializer.Serialize(next,Library.Json));
        Paths=next;
    }
    static string Key(string kind,Lookup q)=>Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(kind+JsonSerializer.Serialize(q))));
    public string Folder(string kind)=>kind=="image"?Paths.Images:Paths.Lyrics;
    static string Stem(int id,string kind,Lookup q)=>"track-"+id+"-"+Key(kind,q);
    public void Write(int id,Lookup q,Detail match){
        string dir=Folder(match.Kind),stem=Stem(id,match.Kind,q);
        Directory.CreateDirectory(dir);
        string file=match.Value;
        if(match.Kind=="lyrics"){
            file=stem+(Companion.Timed(match.Value)?".lrc":".txt");
            Library.Save(Path.Combine(dir,file),match.Value);
        }
        Library.Save(Path.Combine(dir,stem+".json"),JsonSerializer.Serialize(new MatchLink(id,file,match.Source,match.Status,q),Library.Json));
    }
    public Detail? Read(int id,string kind,Lookup q){
        try{
            string dir=Folder(kind),stem=Stem(id,kind,q),path=Path.Combine(dir,stem+".json");
            if(File.Exists(path)){
                var link=Library.Load<MatchLink?>(path,null);
                if(link==null||link.TrackId!=id)return null;
                bool image=kind=="image";
                if(image?!Regex.IsMatch(link.File,@"^[A-F0-9]{64}-hd\.jpg$"):link.File!=stem+".lrc"&&link.File!=stem+".txt")return null;
                string file=Path.Combine(dir,link.File);
                if(!File.Exists(file))return null;
                return new(kind,image?link.File:File.ReadAllText(file),link.Source,link.Status);
            }
            // Import v0.2 metadata-keyed entries on first use.
            var legacy=Path.Combine(home,"matches",Key(kind,q)+".json");
            if(!File.Exists(legacy))return null;
            var old=JsonSerializer.Deserialize<Detail>(File.ReadAllText(legacy));
            if(old==null||old.Kind!=kind)return null;
            if(kind=="image"){
                if(!Regex.IsMatch(old.Value,@"^[A-F0-9]{64}-hd\.jpg$"))return null;
                Directory.CreateDirectory(dir);
                var jpg=Path.Combine(dir,old.Value);
                if(!File.Exists(jpg))File.Copy(Path.Combine(home,"art",old.Value),jpg);
            }
            Write(id,q,old);
            return old;
        }catch(Exception){return null;}
    }
}
