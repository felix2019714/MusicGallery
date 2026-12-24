using System.Text.Json;
using System.Net.NetworkInformation;
using System.Collections.Concurrent;

namespace MusicGallery;

sealed partial class Shell
{
    CancellationTokenSource? preparation;
    void WatchNetwork(bool enabled){
        NetworkChange.NetworkAvailabilityChanged-=NetworkChanged;
        if(enabled&&!test)NetworkChange.NetworkAvailabilityChanged+=NetworkChanged;
    }
    void NetworkChanged(object? sender,NetworkAvailabilityEventArgs e){
        Dispatcher.InvokeAsync(()=>{
            if(closed)return;
            if(!e.IsAvailable){preparation?.Cancel();return;}
            companion.ResetNetworkErrors();
            Send(new{type="networkRestored"});
        });
    }
    // Snapshot on the UI thread. A rescan can safely replace lib.Map while work runs.
    async Task Prepare(JsonElement m){
        preparation?.Cancel();
        using var stop=new CancellationTokenSource();
        preparation=stop;
        var ct=stop.Token;
        int batch=m.GetProperty("batch").GetInt32();
        string priority=m.GetProperty("priority").GetString()??"file";
        bool online=m.GetProperty("online").GetBoolean();
        var wanted=m.GetProperty("ids").EnumerateArray().Select(x=>x.GetInt32()).ToHashSet();
        var library=m.GetProperty("library").EnumerateArray().Select(x=>x.GetInt32()).ToHashSet();
        int current=m.GetProperty("current").GetInt32();
        var retry=new ConcurrentDictionary<int,byte>();
        var hints=m.GetProperty("hints").Clone();
        var snapshot=lib.Data.Tracks.ToArray();
        var worker=companion;
        void Notify(object value)=>Dispatcher.InvokeAsync(()=>{if(!closed&&!ct.IsCancellationRequested)Send(value);});
        Lookup Query(Track track){
            if(!hints.TryGetProperty(track.Id.ToString(),out var hint))return Companion.Identify(track,"","","");
            string Field(string name)=>hint.TryGetProperty(name,out var v)?v.GetString()??"":"";
            return Companion.Identify(track,Field("title"),Field("artist"),Field("album"));
        }
        try{
            await Task.Run(async ()=>{
                // Restore existing covers without re-querying the network or reading audio.
                var covers=new Dictionary<int,string>();
                foreach(var t in snapshot){
                    ct.ThrowIfCancellationRequested();
                    if(t.Cover!=""||t.Missing)continue;
                    var hit=lib.Cache.Read(t.Id,"image",Query(t));
                    if(hit!=null)covers[t.Id]=hit.Value;
                    if(covers.Count>=64){Notify(new{type="cachedCovers",batch,covers});covers=new();}
                }
                if(covers.Count>0)Notify(new{type="cachedCovers",batch,covers});
                if(!online||!test&&!NetworkInterface.GetIsNetworkAvailable())return;
                // The slow artwork services must not hold up the lyric backlog.
                var jobs=snapshot.Where(t=>library.Contains(t.Id)&&!t.Missing)
                    .OrderByDescending(t=>t.Id==current).ThenByDescending(t=>wanted.Contains(t.Id)).ToArray();
                var remaining=new ConcurrentDictionary<int,int>();
                foreach(var t in jobs)if(wanted.Contains(t.Id))remaining[t.Id]=t.Cover==""?2:1;
                Task Pass(string kind,int concurrency){
                    var work=jobs.Where(t=>kind=="lyrics"||wanted.Contains(t.Id)&&t.Cover=="");
                    return Parallel.ForEachAsync(work,new ParallelOptions{MaxDegreeOfParallelism=concurrency,CancellationToken=ct},async (track,token)=>{
                        bool pace=false;
                        try{
                            await worker.Run(track,Query(track),true,false,detail=>{
                                if(detail.Status=="error"||detail.Source.Contains("缓存写入失败"))retry[track.Id]=1;
                                if(detail.Kind=="image"&&detail.Value.Length>0)
                                    Notify(new{type="preparedArt",batch,id=track.Id,detail});
                                pace=!detail.Source.StartsWith("本地")&&!detail.Source.StartsWith("内嵌");
                            },token,priority,kind);
                        }catch(Exception) when(!token.IsCancellationRequested){retry[track.Id]=1;pace=true;}
                        if(wanted.Contains(track.Id)&&remaining.AddOrUpdate(track.Id,0,(_,n)=>n-1)==0&&!retry.ContainsKey(track.Id))
                            Notify(new{type="prepared",batch,id=track.Id});
                        if(pace)await Task.Delay(550,token);
                    });
                }
                await Task.WhenAll(Pass("lyrics",2),Pass("image",1));
            },ct);
        }catch(OperationCanceledException) when(ct.IsCancellationRequested){}
        finally{
            if(preparation==stop)preparation=null;
            if(!ct.IsCancellationRequested)Notify(new{type="prepareDone",batch,retry=retry.Keys.ToArray()});
        }
    }
}
