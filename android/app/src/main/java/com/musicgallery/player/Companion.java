package com.musicgallery.player;

import android.content.*;
import android.database.Cursor;
import android.net.*;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Pattern;
import static com.musicgallery.player.Gallery.*;

class Companion {
    final Gallery app;
    final ContentResolver cr;
    final File cache;
    final SharedPreferences prefs;
    final ExecutorService foreground=Executors.newFixedThreadPool(2);
    Future<?> visibleTask;
    final ExecutorService providers=Executors.newFixedThreadPool(3);
    final ExecutorService diagnostics=Executors.newFixedThreadPool(2);
    final ExecutorService background=Executors.newSingleThreadExecutor();
    final ExecutorService exports=Executors.newSingleThreadExecutor();
    volatile int batch;
    volatile boolean online,routeReady;
    private final Map<String,Long> misses=new ConcurrentHashMap<>();
    private static final Pattern TIMED=Pattern.compile("\\[\\d{1,3}:\\d{1,2}(?:[.,:]\\d+)?\\]|<p\\s[^>]*begin=");
    Companion(Gallery app){
        this.app=app;cr=app.getContentResolver();
        cache=new File(app.getFilesDir(),"matches");cache.mkdirs();
        prefs=app.getSharedPreferences("cache",0);
    }
    // One playback request survives opening and closing the player. Only the
    // attached WebView job may receive results, including after a rapid skip.
    private volatile JSONObject current;
    private JSONObject currentTrack,words,picture;
    private int listener;
    private boolean pendingLyrics;
    private volatile Thread indexer;

    synchronized void prioritize(int id){prioritize(id,app.state);}
    private void prioritize(int id,JSONObject state){
        // A tap can request the visible page before LibVLC finishes opening.
        if(listener!=0&&current!=null&&current.optInt("id")==id&&currentTrack==app.tracks.get(id))return;
        JSONObject hints=state.optJSONObject("hints");
        JSONObject hint=hints==null?null:hints.optJSONObject(""+id);
        JSONObject request=json("id",id,"priority",state.optString("priority","file"),
                "online",state.optBoolean("online",true));
        if(hint!=null)for(String field:new String[]{"title","artist","album"})
            put(request,field,hint.optString(field));
        lookup(request,0);
    }

    private boolean reusable(JSONObject m){
        if(current==null||m.optBoolean("force")||currentTrack!=app.tracks.get(m.optInt("id")))return false;
        for(String k:new String[]{"id","online","priority","title","artist","album"})
            if(!m.optString(k).equals(current.optString(k)))return false;
        return pendingLyrics||words!=null&&"ok".equals(words.optString("status"));
    }
    private void lookup(JSONObject m,int job){
        int id=m.optInt("id");
        if(reusable(m)){
            if(job!=0){
                listener=job;
                if(words!=null)deliver(id,words);
                if(picture!=null)deliver(id,picture);
            }
            return;
        }
        if(visibleTask!=null)visibleTask.cancel(true);
        current=m;currentTrack=app.tracks.get(id);listener=job;
        words=picture=null;pendingLyrics=true;
        online=m.optBoolean("online");
        visibleTask=foreground.submit(()->{
            try{
                if(active(m,false))resolve(m,id,m,false);
            }catch(RuntimeException ex){
                detail(m,id,false,"lyrics","","","error");
            }finally{releaseIndex(m);}
        });
    }
    private synchronized void releaseIndex(JSONObject m){
        if(current==m){pendingLyrics=false;notifyAll();}
    }
    private synchronized void yieldToPlayback() throws InterruptedException{
        while(pendingLyrics)wait();
    }
    private void deliver(int id,JSONObject detail){
        if(listener!=0)app.emit(json("type","detail","id",id,"job",listener,"detail",detail));
    }
    synchronized void command(String action,JSONObject m){
        if(action.equals("checkNetwork")){diagnose(m);return;}
        if(action.equals("cancelLookup")){listener=0;return;}
        if(action.equals("lookup")){
            lookup(m,m.optInt("job"));
        }else{
            online=m.optBoolean("online");
            if(m.optBoolean("playing")&&app.tracks.containsKey(m.optInt("current")))
                prioritize(m.optInt("current"),m);
            int token=batch=m.optInt("batch");
            background.execute(()->{
                indexer=Thread.currentThread();
                LinkedHashSet<Integer> ids=new LinkedHashSet<>();
                Set<Integer> pending=new HashSet<>();
                for(String key:new String[]{"ids","library"}){
                    JSONArray list=m.optJSONArray(key);
                    if(list!=null)for(int i=0;i<list.length();i++)ids.add(list.optInt(i));
                    if(key.equals("ids"))pending.addAll(ids);
                }
                JSONObject hints=m.optJSONObject("hints");
                for(int id:ids){
                    try{yieldToPlayback();}catch(InterruptedException e){Thread.currentThread().interrupt();return;}
                    if(token!=batch)return;
                    try{resolve(m,id,hints==null?null:hints.optJSONObject(""+id),true);}
                    catch(RuntimeException ignored){ /* skip unreadable entries, keep indexing */ }
                    if(pending.contains(id))app.emit(json("type","prepared","batch",token,"id",id));
                }
                app.emit(json("type","prepareDone","batch",token));
            });
        }
    }
    private String text(String uri){
        if(uri.isEmpty())return "";
        try{return Tags.decode(bytes(cr.openInputStream(Uri.parse(uri)),1500000));}
        catch(Exception ignored){return "";}
    }
    private static boolean timed(String s){return TIMED.matcher(s).find();}
    private void resolve(JSONObject m,int id,JSONObject hint,boolean preparing){
        JSONObject t=app.tracks.get(id);
        if(t==null)return;
        boolean manual=hint!=null&&!hint.optString("title").isEmpty();
        JSONObject tags=manual?hint:t;
        String title=tags.optString("title"),artist=tags.optString("artist"),album=tags.optString("album");
        if(!manual&&artist.isEmpty()&&title.contains(" - ")){
            String[] parts=title.split(" - ",2);artist=parts[0];title=parts[1];
        }
        String key=hash(id+"\n"+title+"\n"+artist+"\n"+album);
        String priority=m.optString("priority");
        boolean force=m.optBoolean("force");
        if(preparing&&(!online||!connected())){
            String cover=load(key+".image");
            if(t.optString("cover").isEmpty()&&!cover.isEmpty()&&new File(app.art,cover).isFile())
                detail(m,id,true,"image",cover,"网络封面","ok");
            return;
        }
        // Explicit searches should not block on a document provider or SD card.
        boolean direct=force&&!m.optBoolean("refreshFiles")&&online;
        if(m.optBoolean("refreshFiles"))t=new Library(app,new JSONObject()).refreshed(t);
        // A cached timecode can be shown before slow storage providers respond.
        String saved=load(key+".lrc"),savedArt=load(key+".image");
        if(!force&&timed(saved)){
            if(!preparing)detail(m,id,false,"lyrics",saved,"联网缓存","ok");
            if(preparing&&!t.optString("cover").isEmpty())return;
        }
        boolean cachedFirst=!force&&priority.equals("network")&&timed(saved);
        String side=direct||cachedFirst?"":text(t.optString("lyric")),embedded="";
        if(!direct&&!cachedFirst&&(!timed(side)||priority.equals("embedded"))){
            try{embedded=Tags.lyrics(cr.openInputStream(Uri.parse(t.optString("uri"))));}
            catch(Exception ignored){}
        }
        boolean embed=!embedded.isEmpty()&&(side.isEmpty()||timed(embedded)&&!timed(side)||
            priority.equals("embedded")&&(timed(embedded)||!timed(side)));
        String local=embed?embedded:side,source=embed?"内嵌歌词":"本地歌词";
        String lyrics=local,art=t.optString("cover"),artSource="本地封面";
        if(!saved.isEmpty()&&(local.isEmpty()||timed(saved)&&(!timed(local)||priority.equals("network")))){
            lyrics=saved;source="联网缓存";
        }
        if(art.isEmpty()&&savedArt.matches("[A-F0-9]{64}\\.jpg")&&new File(app.art,savedArt).exists()){
            art=savedArt;artSource="网络封面";
        }
        if(!preparing&&!lyrics.isEmpty()&&!direct)detail(m,id,false,"lyrics",lyrics,source,"ok");
        if(!art.isEmpty()&&(!preparing||t.optString("cover").isEmpty()))
            detail(m,id,preparing,"image",art,artSource,"ok");
        // Connectivity callbacks can lag the actual route, particularly on resume.
        // A foreground request must get a chance to reach the service.
        boolean live=online&&m.optBoolean("online")&&!title.trim().isEmpty();
        boolean lookup=force||!timed(local)||priority.equals("network");
        String status=!online?"local":"none";
        if(live&&lookup&&(force||!timed(saved))&&(!preparing||allowed(key,force))&&active(m,preparing)){
            try{
                String[] match=matchLyrics(title,artist,album,t.optDouble("duration",0),!preparing);
                if(!active(m,preparing))return;
                String result=match[0];
                if(!timed(result))misses.put(key,System.currentTimeMillis());
                if(!result.isEmpty()&&(timed(result)||lyrics.isEmpty())){
                    lyrics=result;source=match[1];
                    if(!preparing)detail(m,id,false,"lyrics",lyrics,source,"ok");
                    save(key+".lrc",lyrics);
                }
            }catch(UnknownHostException e){status="dns";}
            catch(SocketTimeoutException e){status="timeout";}
            catch(javax.net.ssl.SSLException e){status="tls";}
            catch(Exception e){status=reason(e);}
        }
        if(!preparing){
            if(direct&&!lyrics.isEmpty()&&source.equals("联网缓存")&&!status.equals("none"))
                app.emit(json("type","lookupNotice","job",m.optInt("job"),"status",status));
            detail(m,id,false,"lyrics",lyrics,source,lyrics.isEmpty()?status:"ok");
        }
        if(!preparing)releaseIndex(m);
        status=live?"none":"offline";
        if(live&&online&&(art.isEmpty()||force&&t.optString("cover").isEmpty())&&allowed(key+"a",force)&&active(m,preparing)){
            try{
                String match="";
                artist=leadArtist(artist);title=baseTitle(title);
                if(!artist.isEmpty())try{match=albumArt(title,artist);}catch(Exception ignored){}
                artSource="网易云音乐";
                if(match.isEmpty()&&active(m,preparing)){match=cover(title,artist,album);artSource="iTunes";}
                if(!match.isEmpty()){
                    art=match;save(key+".image",art);
                    detail(m,id,preparing,"image",art,artSource,"ok");
                }else misses.put(key+"a",System.currentTimeMillis());
            }catch(Exception e){status="error";}
        }
        if(!preparing&&art.isEmpty())detail(m,id,false,"image","",artSource,status);
    }
    boolean active(JSONObject m,boolean prep){return prep?batch==m.optInt("batch"):current==m;}
    boolean allowed(String key,boolean force){return force||System.currentTimeMillis()-misses.getOrDefault(key,0L)>1800000;}
    boolean connected(){
        ConnectivityManager cm=app.getSystemService(ConnectivityManager.class);
        NetworkCapabilities c=cm.getNetworkCapabilities(cm.getActiveNetwork());
        return c!=null&&c.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
    }
    synchronized void detail(JSONObject m,int id,boolean prep,String kind,String value,String source,String status){
        if(!active(m,prep)||prep&&!kind.equals("image"))return;
        JSONObject data=json("kind",kind,"source",source,"value",value,"status",status);
        if(prep){
            app.emit(json("type","preparedArt","id",id,"batch",m.optInt("batch"),"detail",data));
            return;
        }
        if(kind.equals("lyrics")){
            if(words!=null&&words.optString("value").equals(value)&&words.optString("source").equals(source))return;
            words=data;
        }else picture=data;
        deliver(id,data);
    }
    private final Map<String,Long> nextRequest=new HashMap<>();
    void pace(String host) throws InterruptedException{
        while(true){
            if(Thread.currentThread()==indexer)yieldToPlayback();
            long wait;
            synchronized(nextRequest){
                long now=android.os.SystemClock.elapsedRealtime();
                wait=nextRequest.getOrDefault(host,0L)-now;
                if(wait<=0){nextRequest.put(host,now+550);return;}
            }
            Thread.sleep(wait);
        }
    }
    static String reason(Exception ex){
        if(ex instanceof UnknownHostException)return "dns";
        if(ex instanceof SocketTimeoutException)return "timeout";
        if(ex instanceof javax.net.ssl.SSLException)return "tls";
        String msg=String.valueOf(ex.getMessage());
        if(msg.contains("EPERM")||msg.contains("EACCES")||ex instanceof SecurityException)return "blocked";
        if(msg.startsWith("HTTP "))return msg;
        if(ex instanceof JSONException)return "format";
        return "error";
    }
    private void diagnose(JSONObject m){
        int request=m.optInt("request");
        ConnectivityManager cm=app.getSystemService(ConnectivityManager.class);
        NetworkCapabilities caps=cm.getNetworkCapabilities(cm.getActiveNetwork());
        String link=caps==null?"系统未报告活动网络":
            caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)?"VPN":
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)?"无线局域网":
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)?"移动网络":"其他网络";
        boolean granted=app.checkSelfPermission(android.Manifest.permission.INTERNET)==android.content.pm.PackageManager.PERMISSION_GRANTED;
        app.emit(json("type","networkTest","request",request,"key","link","value",link+(granted?" · 已有联网权限":" · 未授权联网")));
        if(!online||!m.optBoolean("online"))return;
        for(String key:new String[]{"netease","lrclib"})diagnostics.execute(()->{
            String outcome="ok";
            try{
                if(key.equals("netease")){
                    String url="https://music.163.com/api/search/get?type=1&limit=1&s=Auld%20Lang%20Syne";
                    JSONObject j=new JSONObject(new String(get(url,750000),StandardCharsets.UTF_8));
                    if(j.optInt("code")!=200||!j.has("result"))outcome="format";
                }else{
                    new JSONArray(new String(get("https://lrclib.net/api/search?q=Auld%20Lang%20Syne",4000000),StandardCharsets.UTF_8));
                }
            }catch(Exception e){outcome=reason(e);}
            app.emit(json("type","networkTest","request",request,"key",key,"value",outcome));
        });
    }
    byte[] get(String url,int limit)throws Exception{
        try{return request(url,limit);}
        catch(UnknownHostException|ConnectException e){
            // A wake-up or network handover can temporarily leave DNS without a route.
            if(!online||Thread.currentThread().isInterrupted())throw e;
            routeReady=false;
            Thread.sleep(650);
            return request(url,limit);
        }
    }
    private byte[] request(String url,int limit)throws Exception{
        // Let Android finish attaching the app to its default network at startup.
        // Still attempt the real request if the capability report is stale.
        if(!routeReady){
            long end=android.os.SystemClock.elapsedRealtime()+1500;
            while(!connected()&&android.os.SystemClock.elapsedRealtime()<end){
                if(!online)throw new InterruptedIOException();
                Thread.sleep(100);
            }
            routeReady=true;
        }
        pace(new URL(url).getHost());
        if(!online||Thread.currentThread().isInterrupted())throw new InterruptedIOException();
        HttpURLConnection c=(HttpURLConnection)new URL(url).openConnection();
        try{
            c.setConnectTimeout(3000);c.setReadTimeout(3500);c.setInstanceFollowRedirects(false);
            c.setRequestProperty("User-Agent","MusicGallery/"+BuildConfig.VERSION_NAME+" (Android; https://github.com/felix2019714/MusicGallery)");
            if(url.startsWith("https://music.163.com/"))c.setRequestProperty("Referer","https://music.163.com/");
            int code=c.getResponseCode();
            if(code==429)throw new IOException("HTTP 429");
            if(code!=200)throw new IOException("HTTP "+code);
            return bytes(c.getInputStream(),limit);
        }finally{c.disconnect();}
    }
    static String clean(String s){return java.text.Normalizer.normalize(s,java.text.Normalizer.Form.NFKD)
        .toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]","");}
    static int score(JSONObject row,String title,String artist,String album){
        if(!clean(baseTitle(row.optString("trackName"))).equals(clean(baseTitle(title))))return -1;
        String who=clean(row.optString("artistName")),wanted=clean(artist);
        if(!wanted.isEmpty()&&(who.isEmpty()||!who.contains(wanted)&&!wanted.contains(who)))return -1;
        return clean(album).equals(clean(row.optString("albumName",row.optString("collectionName"))))?4:1;
    }
    // Keep the title meaningful while ignoring track numbers and distribution suffixes.
    static String baseTitle(String s){
        return s.replaceFirst("^\\s*\\d{1,3}[.、_ -]+(?=\\D)","")
            .replaceAll("(?i)\\s*[(（\\[]\\s*(?:feat\\.?|ft\\.?|with |remaster|explicit|official |电影|电视剧|原声带)[^\\]）)]*[\\]）)]","").trim();
    }
    static String leadArtist(String raw){
        String artist=raw.replace('\u0000',',').trim();
        if(artist.matches("(?i)未知艺人|未知艺术家|<unknown>|unknown( artist)?"))return "";
        return artist.split("(?i)\\s*(?:[,，、;；]| feat\\.? | ft\\.? | & | / |＆)\\s*",2)[0].trim();
    }
    String[] matchLyrics(String name,String singers,String album,double sec)throws Exception{
        return matchLyrics(name,singers,album,sec,false);
    }
    String[] matchLyrics(String name,String singers,String album,double sec,boolean visible)throws Exception{
        final String title=baseTitle(name).isEmpty()?name:baseTitle(name),artist=leadArtist(singers);
        // Do not make a visible lookup wait for a timeout on the first host.
        if(!visible)return matchSerial(title,artist,album,sec,false);
        CompletionService<String[]> done=new ExecutorCompletionService<>(providers);
        Future<String[]> primary=done.submit(()->matchSerial(title,artist,album,sec,true));
        Future<String[]> secondary=done.submit(()->new String[]{textLyrics(title,artist,sec),"网易云音乐"});
        String[] plain={"",""};
        Exception failure=null;
        try{
            long deadline=android.os.SystemClock.elapsedRealtime()+8500;
            for(int i=0;i<2;i++){
                Future<String[]> f=done.poll(Math.max(1,deadline-android.os.SystemClock.elapsedRealtime()),TimeUnit.MILLISECONDS);
                if(f==null){failure=new SocketTimeoutException();break;}
                try{
                    String[] answer=f.get();
                    if(timed(answer[0]))return answer;
                    if(!answer[0].isEmpty())plain=answer;
                }catch(ExecutionException ex){
                    failure=ex.getCause() instanceof Exception?(Exception)ex.getCause():new IOException(ex);
                }
            }
            if(plain[0].isEmpty()&&failure!=null)throw failure;
            return plain;
        }finally{primary.cancel(true);secondary.cancel(true);}
    }
    private String[] matchSerial(String title,String artist,String album,double sec,boolean lrclibOnly)throws Exception{
        String plain="";
        Exception failure=null;
        // The indexer uses a single provider at a time. Try the local catalogue
        // first for Chinese titles instead of waiting on an overseas timeout.
        boolean chineseFirst=!lrclibOnly&&title.matches(".*[一-龥].*")&&(!artist.isEmpty()||sec>0);
        for(int step=0;step<3;step++){
            int attempt=chineseFirst&&step<2?1-step:step;
            if(attempt==1&&lrclibOnly)continue;
            if(!online||Thread.currentThread().isInterrupted())throw new InterruptedIOException();
            try{
                String value=attempt==1?textLyrics(title,artist,sec):search(title,artist,album,sec,attempt==2);
                if(timed(value))return new String[]{value,attempt==1?"网易云音乐":"LRCLIB"};
                if(!value.isEmpty()&&plain.isEmpty())plain=value;
            }catch(InterruptedException e){Thread.currentThread().interrupt();throw e;}
            catch(Exception e){failure=e;}
        }
        if(plain.isEmpty()&&failure!=null)throw failure;
        return new String[]{plain,"LRCLIB"};
    }
    // Request timed text only after confirming metadata. No song URL is resolved.
    long textCandidate(String title,String artist,double sec)throws Exception{
        String url="https://music.163.com/api/search/get?type=1&limit=12&s="+Uri.encode((title+" "+artist).trim());
        JSONObject response=new JSONObject(new String(get(url,1800000),StandardCharsets.UTF_8));
        if(response.optInt("code",200)!=200)throw new IOException("Search unavailable");
        JSONObject result=response.getJSONObject("result");
        JSONArray songs=result.optJSONArray("songs");
        if(songs==null)return 0;
        long id=0;double best=Double.MAX_VALUE;
        for(int i=0;i<songs.length();i++){
            JSONObject row=songs.getJSONObject(i);
            if(!clean(baseTitle(row.optString("name"))).equals(clean(title)))continue;
            JSONArray artists=row.optJSONArray("artists");
            boolean same=false;
            if(artists!=null)for(int j=0;j<artists.length();j++)
                if(clean(artists.getJSONObject(j).optString("name")).equals(clean(artist)))same=true;
            double duration=row.optLong("duration")/1000.0;
            double delta=sec>0&&duration>0?Math.abs(sec-duration):5;
            if(artist.isEmpty()?(sec<=0||delta>3):(!same||delta>12))continue;
            if(delta<best){best=delta;id=row.optLong("id");}
        }
        return id;
    }
    String textLyrics(String title,String artist,double sec)throws Exception{
        if(artist.isEmpty()&&sec<=0)return ""; // No candidate can pass the duration/artist guard.
        long id=textCandidate(title,artist,sec);
        if(id<=0)return "";
        String endpoint="https://music.163.com/api/song/lyric?lv=1&kv=-1&tv=-1&id="+id;
        JSONObject data=new JSONObject(new String(get(endpoint,1500000),StandardCharsets.UTF_8));
        if(data.optInt("code",200)!=200)throw new IOException("HTTP "+data.optInt("code"));
        JSONObject lrc=data.optJSONObject("lrc");
        if(lrc==null||lrc.isNull("lyric"))return "";
        String words=lrc.optString("lyric");
        return timed(words)&&words.length()<500000?words:"";
    }
    String search(String title,String artist,String album,double sec,boolean broad)throws Exception{
        String url="https://lrclib.net/api/search?"+(broad?"q=":"track_name=")+Uri.encode(title);
        if(!broad&&!artist.isEmpty())url+="&artist_name="+Uri.encode(artist);
        JSONArray rows=new JSONArray(new String(get(url,4000000),StandardCharsets.UTF_8));
        String result="";int best=-1;
        for(int i=0;i<rows.length();i++){
            JSONObject row=rows.getJSONObject(i);
            int rank=score(row,title,artist,album);if(rank<0)continue;
            double delta=Math.abs(row.optDouble("duration",sec)-sec);
            if(sec>0&&delta>(artist.isEmpty()?4:Math.max(12,sec*.1)))continue;
            if(delta<3)rank+=3;
            String value=row.isNull("syncedLyrics")?"":row.optString("syncedLyrics");
            if(timed(value))rank+=20;
            else if(!row.isNull("plainLyrics"))value=row.optString("plainLyrics");
            if(rank>best&&!value.isEmpty()&&value.length()<500000){best=rank;result=value;}
        }
        return result;
    }
    String albumArt(String title,String artist)throws Exception{
        String url="https://music.163.com/api/search/get?type=1&limit=10&s="+Uri.encode(title+" "+artist);
        JSONArray songs=new JSONObject(new String(get(url,1500000),StandardCharsets.UTF_8))
                .getJSONObject("result").getJSONArray("songs");
        for(int i=0;i<songs.length();i++){
            JSONObject row=songs.getJSONObject(i);
            if(!clean(row.optString("name")).equals(clean(title)))continue;
            JSONArray artists=row.getJSONArray("artists");
            StringBuilder names=new StringBuilder();
            for(int a=0;a<artists.length();a++)names.append(artists.getJSONObject(a).optString("name"));
            if(!clean(names.toString()).contains(clean(artist)))continue;
            JSONObject album=row.getJSONObject("album");
            String image=album.optString("picUrl");
            if(image.isEmpty()&&album.optLong("id")>0){
                String detail="https://music.163.com/api/album/"+album.optLong("id");
                image=new JSONObject(new String(get(detail,2500000),StandardCharsets.UTF_8))
                        .getJSONObject("album").optString("picUrl");
            }
            if(image.matches("https?://[a-zA-Z0-9.-]+\\.music\\.126\\.net/[^?#]+\\.jpg"))
                return Library.picture(app,get(image.replaceFirst("^http:","https:")+"?param=900y900",10000000));
        }
        return "";
    }
    String cover(String title,String artist,String album)throws Exception{
        String url="https://itunes.apple.com/search?entity=song&country=cn&limit=15&term="+Uri.encode(title+" "+artist);
        JSONArray rows=new JSONObject(new String(get(url,1500000),StandardCharsets.UTF_8)).getJSONArray("results");
        int best=-1;String match="";
        for(int i=0;i<rows.length();i++){
            JSONObject row=rows.getJSONObject(i);
            int rank=score(row,title,artist,album);
            if(rank>best){best=rank;match=row.optString("artworkUrl100");}
        }
        if(!match.matches("https://[a-zA-Z0-9.-]+\\.mzstatic\\.com/[^?#]+"))return "";
        return Library.picture(app,get(match.replace("100x100bb","800x800bb"),10000000));
    }
    String load(String key){
        try{return new String(bytes(new FileInputStream(new File(cache,key)),2000000),StandardCharsets.UTF_8);}
        catch(Exception e){return "";}
    }
    void save(String key,String value)throws IOException{
        File file=new File(cache,key);
        try(FileOutputStream out=new FileOutputStream(file)){out.write(value.getBytes(StandardCharsets.UTF_8));}
        String kind=key.endsWith(".image")?"images":"lyrics";
        String dest=prefs.getString(kind,"");
        if(!dest.isEmpty())exports.execute(()->{
            try{export(Uri.parse(dest),file);}catch(Exception e){app.error("缓存副本写入失败，请检查目录权限");}
        });
    }
    boolean uses(String tree){return tree.equals(prefs.getString("lyricsTree",""))||tree.equals(prefs.getString("imagesTree",""));}
    JSONObject paths(){return json("lyrics",prefs.getString("lyricsLabel","应用内 · 歌词"),"images",prefs.getString("imagesLabel","应用内 · 封面"));}
    private Uri child(Uri dir,String name)throws Exception{
        Uri list=DocumentsContract.buildChildDocumentsUriUsingTree(dir,DocumentsContract.getDocumentId(dir));
        try(Cursor c=cr.query(list,new String[]{Document.COLUMN_DOCUMENT_ID,Document.COLUMN_DISPLAY_NAME},null,null,null)){
            if(c==null)throw new IOException();
            while(c.moveToNext())if(name.equals(c.getString(1)))return DocumentsContract.buildDocumentUriUsingTree(dir,c.getString(0));
        }
        return null;
    }
    void export(Uri dir,File file)throws Exception{
        boolean img=file.getName().endsWith(".image");
        File src=img?new File(app.art,load(file.getName())):file;
        if(!src.isFile())return;
        String name=img?src.getName():file.getName().replace(".lrc","-"+hash(load(file.getName())).substring(0,10)+".lrc");
        if(child(dir,name)!=null)return;
        Uri uri=DocumentsContract.createDocument(cr,dir,img?"image/jpeg":"text/plain",name);
        if(uri==null)throw new IOException();
        try(OutputStream out=cr.openOutputStream(uri);InputStream in=new FileInputStream(src)){
            byte[] buf=new byte[32768];int n;while((n=in.read(buf))!=-1)out.write(buf,0,n);
        }
    }
    void change(String kind,Uri tree){
        exports.execute(()->{
            try{
                SharedPreferences.Editor edit=prefs.edit();
                if(tree==null)edit.remove(kind).remove(kind+"Tree").remove(kind+"Label");
                else{
                    boolean img=kind.equals("images");
                    Uri parent=DocumentsContract.buildDocumentUriUsingTree(tree,DocumentsContract.getTreeDocumentId(tree));
                    String name=img?"MusicGallery-Covers":"MusicGallery-Lyrics";
                    Uri dir=child(parent,name);
                    if(dir==null)dir=DocumentsContract.createDocument(cr,parent,Document.MIME_TYPE_DIR,name);
                    if(dir==null)throw new IOException();
                    File[] files=cache.listFiles();
                    if(files!=null)for(File file:files)if(file.getName().endsWith(img?".image":".lrc"))export(dir,file);
                    edit.putString(kind,dir.toString()).putString(kind+"Tree",tree.toString())
                        .putString(kind+"Label",DocumentsContract.getTreeDocumentId(tree)+"/"+name);
                }
                edit.apply();app.emit(json("type","cacheChanged","cache",paths()));
            }catch(Exception e){app.error("缓存目录不可写，请选择其他位置");}
        });
    }
}
