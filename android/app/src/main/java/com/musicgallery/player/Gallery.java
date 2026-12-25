package com.musicgallery.player;

import android.app.Application;
import android.net.*;
import android.os.*;
import android.util.AtomicFile;
import android.util.Log;
import org.json.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Consumer;

public final class Gallery extends Application {
    final Handler main = new Handler(Looper.getMainLooper());
    final ExecutorService storage = Executors.newSingleThreadExecutor();
    final ExecutorService scans = Executors.newSingleThreadExecutor();
    final Map<Integer,JSONObject> tracks = new ConcurrentHashMap<>();
    JSONObject state = new JSONObject(), library = json("tracks",new JSONArray(),"sources",new JSONArray(),"next",1);
    File art;
    volatile boolean scanning, cancelled, ready;
    Consumer<JSONObject> receiver;
    Companion extras;

    @Override public void onCreate() {
        super.onCreate();
        art = new File(getFilesDir(), "art");
        art.mkdirs();
        extras = new Companion(this);
        storage.execute(() -> {
            JSONObject saved = read("state"), index = read("library");
            main.post(() -> {
                if(saved != null) state = saved;
                if(index != null && index.optJSONArray("tracks") != null) library = index;
                index();
                ready = true;
                init();
                scans.execute(()->{
                    File[] covers=art.listFiles((dir,name)->name.matches("[A-F0-9]{64}\\.jpg"));
                    if(covers!=null)for(File cover:covers)Library.thumbnail(this,cover.getName());
                });
            });
        });
        getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(new ConnectivityManager.NetworkCallback(){
            @Override public void onAvailable(Network network){ emit(json("type","networkRestored")); }
        });
    }

    static JSONObject put(JSONObject o,String k,Object value) {
        try { return o.put(k,value); } catch(JSONException e){ throw new IllegalArgumentException(e); }
    }
    static JSONObject json(Object... fields) {
        JSONObject o = new JSONObject();
        for(int i=0;i<fields.length;i+=2) put(o,(String)fields[i],fields[i+1]);
        return o;
    }
    static JSONObject copy(JSONObject obj) {
        try { return new JSONObject(obj.toString()); } catch(JSONException e){ throw new IllegalArgumentException(e); }
    }
    static byte[] bytes(InputStream stream,int limit) throws IOException {
        if(stream==null) throw new FileNotFoundException();
        try(InputStream in=stream; ByteArrayOutputStream out=new ByteArrayOutputStream()) {
            byte[] buf=new byte[32768]; int n;
            while((n=in.read(buf))!=-1){
                if(out.size()+n>limit) throw new IOException("Too large");
                out.write(buf,0,n);
            }
            return out.toByteArray();
        }
    }
    static String hex(byte[] data){
        char[] out=new char[data.length*2];
        String digits="0123456789ABCDEF";
        for(int i=0;i<data.length;i++){out[2*i]=digits.charAt((data[i]&255)>>4);out[2*i+1]=digits.charAt(data[i]&15);}
        return new String(out);
    }
    static String hash(String s){
        try{return hex(MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8)));}
        catch(Exception e){throw new IllegalStateException(e);}
    }
    private JSONObject read(String name){
        try{return new JSONObject(new String(file(name).readFully(),StandardCharsets.UTF_8));}
        catch(FileNotFoundException ignored){return null;}
        catch(Exception e){Log.e("Gallery","Read "+name,e);return null;}
    }
    private AtomicFile file(String name){return new AtomicFile(new File(getFilesDir(),name+".json"));}
    void persist(String name,JSONObject object){
        String text=object.toString();
        storage.execute(()->{
            AtomicFile dest=file(name);
            FileOutputStream out=null;
            try{
                out=dest.startWrite();out.write(text.getBytes(StandardCharsets.UTF_8));dest.finishWrite(out);
            }catch(IOException e){dest.failWrite(out);error("保存资料库失败，请检查可用空间");}
        });
    }
    void save(JSONObject value){
        // The service can advance the queue even when WebView is suspended.
        for(String key:new String[]{"plays","history","current"})
            if(state.has(key))put(value,key,state.opt(key));
        state=value;persist("state",state);
    }
    void emit(JSONObject event){
        if(Looper.myLooper()!=main.getLooper()){main.post(()->emit(event));return;}
        if(receiver!=null)receiver.accept(event);
    }
    void error(String message){emit(json("type","error","text",message));}
    void init(){
        if(!ready||receiver==null)return;
        sendLibrary("init");
        if(scanning)emit(json("type","scanning","count",0));
    }
    void sendLibrary(String type){
        JSONArray sources=new JSONArray(),roots=library.optJSONArray("sources");
        for(int i=0;i<roots.length();i++)sources.put(roots.optJSONObject(i).optString("label"));
        emit(json("type",type,"tracks",library.optJSONArray("tracks"),"sources",sources,
                  "version",BuildConfig.VERSION_NAME,"state",state,"cache",extras.paths()));
    }
    private void index(){
        tracks.clear();
        JSONArray all=library.optJSONArray("tracks");
        for(int i=0;i<all.length();i++){
            JSONObject t=all.optJSONObject(i);tracks.put(t.optInt("id"),t);
        }
        if(!tracks.containsKey(state.optInt("current")))put(state,"current",0);
    }
    void scan(String uri,String remove){
        if(scanning){error("正在扫描，请稍候");return;}
        scanning=true;cancelled=false;
        emit(json("type","scanning","count",0));
        scans.execute(()->{
            try{
                Library scanner=new Library(this,copy(library));
                JSONObject fresh=scanner.run(uri,remove);
                main.post(()->{
                    scanning=false;
                    if(cancelled){emit(json("type","cancelled"));return;}
                    library=fresh;index();persist("library",fresh);
                    if(remove!=null)scanner.releaseRemoved();
                    sendLibrary("library");
                    emit(json("type","done","offline",scanner.offline,"warns",scanner.warnings));
                });
            }catch(Exception e){
                Log.w("Gallery","Index",e);
                main.post(()->{
                    scanning=false;emit(json("type","cancelled"));
                    if(!cancelled)error("无法读取来源，请重新授权文件夹或设备音乐");
                });
            }
        });
    }
}
