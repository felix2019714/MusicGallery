package com.musicgallery.player;

import android.app.Instrumentation;
import android.os.Bundle;
import org.json.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import static com.musicgallery.player.Gallery.json;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

// No external calls unless explicitly opted into the public-domain text probe.
public class LookupChecks extends Instrumentation {
    boolean live,publicProbe;
    @Override public void onCreate(Bundle args){super.onCreate(args);live="true".equals(args.getString("live"));publicProbe="public".equals(args.getString("live"));start();}
    static class Stub extends Companion {
        int mode;
        Stub(Gallery g){super(g);online=true;}
        @Override byte[] get(String url,int limit)throws IOException{
            String body;
            if(url.startsWith("https://lrclib.net/")){
                if(mode==1||mode==3)throw new IOException("offline");
                if(mode==2&&!url.contains("?q="))body="[]";
                else body="[{\"trackName\":\"Gallery Test\",\"artistName\":\"A\",\"duration\":180,\"syncedLyrics\":\"[00:01]wrong\"},"+
                      "{\"trackName\":\"Gallery Test\",\"artistName\":\"A\",\"duration\":20,\"syncedLyrics\":\"[00:01]test\"}]";
            }else if(url.contains("/api/search/")){
                if(mode==3&&!url.endsWith("%20A"))throw new AssertionError("Lead artist");
                body=mode==1||mode==3?"{\"result\":{\"songs\":[{\"id\":123,\"name\":\"Gallery Test\",\"duration\":20000,\"artists\":[{\"name\":\"A\"}]}]}}":"{\"result\":{}}";
            }else if(url.contains("/song/lyric?")&&url.endsWith("id=123")){
                body="{\"lrc\":{\"lyric\":\"[00:01]fallback\"}}";
            }else throw new AssertionError("Unexpected request");
            return body.getBytes(StandardCharsets.UTF_8);
        }
    }
    static class Delayed extends Companion {
        final CountDownLatch started=new CountDownLatch(1),release=new CountDownLatch(1);
        final AtomicInteger playing=new AtomicInteger(),other=new AtomicInteger();
        Delayed(Gallery app){super(app);}
        @Override boolean connected(){return true;}
        @Override String load(String key){return "";}
        @Override void save(String key,String value){}
        @Override String[] matchLyrics(String title,String artist,String album,double duration,boolean visible)throws Exception{
            if(!visible){other.incrementAndGet();return new String[]{"",""};}
            playing.incrementAndGet();
            started.countDown();
            if(!release.await(4,TimeUnit.SECONDS))throw new IOException("timeout");
            return new String[]{"[00:01]"+title,"test"};
        }
    }
    void priorityCheck(Gallery app)throws Exception{
        for(int i=0;i<100&&!app.ready;i++)Thread.sleep(20);
        if(!app.ready)throw new AssertionError("Gallery not ready");
        Delayed delayed=new Delayed(app);
        BlockingQueue<JSONObject> results=new LinkedBlockingQueue<>();
        JSONObject original=app.state;
        runOnMainSync(()->{
            app.state=json("online",true);
            app.receiver=m->{if("detail".equals(m.optString("type"))&&
                "lyrics".equals(m.optJSONObject("detail").optString("kind")))results.add(m);};
            for(int id:new int[]{-1,-2})app.tracks.put(id,json("id",id,"title","Test"+id,"cover","stub"));
        });
        try{
            delayed.prioritize(-1);
            if(!delayed.started.await(2,TimeUnit.SECONDS))throw new AssertionError("No playback search");
            delayed.command("prepare",json("online",true,"batch",42,"library",new JSONArray().put(-2)));
            delayed.command("lookup",json("id",-1,"online",true,"priority","file","job",7));
            delayed.command("cancelLookup",json());
            delayed.command("lookup",json("id",-1,"online",true,"priority","file","job",8));
            Thread.sleep(120);
            if(delayed.other.get()!=0)throw new AssertionError("Indexing did not yield");
            delayed.release.countDown();
            delayed.visibleTask.get(2,TimeUnit.SECONDS);
            delayed.background.submit(()->{}).get(2,TimeUnit.SECONDS);
            JSONObject event=results.poll(2,TimeUnit.SECONDS);
            if(event==null||event.optInt("job")!=8||delayed.playing.get()!=1||delayed.other.get()!=1)
                throw new AssertionError("Priority or attachment");
            delayed.command("lookup",json("id",-1,"online",true,"priority","file","job",9));
            event=results.poll(2,TimeUnit.SECONDS);
            if(event==null||event.optInt("job")!=9||delayed.playing.get()!=1)throw new AssertionError("Replay");
            delayed.command("lookup",json("id",-2,"online",false,"priority","file","job",10));
            delayed.visibleTask.get(2,TimeUnit.SECONDS);
            if(delayed.playing.get()!=1)throw new AssertionError("Local-only request");
        }finally{
            delayed.release.countDown();
            delayed.foreground.shutdownNow();delayed.background.shutdownNow();
            runOnMainSync(()->{app.receiver=null;app.state=original;app.tracks.remove(-1);app.tracks.remove(-2);});
        }
    }
    @Override public void onStart(){
        Bundle result=new Bundle();
        try{
            Gallery app=(Gallery)getTargetContext().getApplicationContext();
            if(publicProbe){
                Companion probe=new Companion(app);
                probe.online=true;
                long begin=android.os.SystemClock.elapsedRealtime();
                String[] hit=probe.matchLyrics("Auld Lang Syne","","",0,true);
                result.putLong("elapsedMs",android.os.SystemClock.elapsedRealtime()-begin);
                if(!hit[0].contains("[00:"))throw new AssertionError("Missing timecodes");
                result.putString("source",hit[1]);finish(-1,result);return;
            }
            if(live){
                Companion probe=new Companion(app);
                probe.online=true;
                result.putBoolean("connected",probe.connected());
                try{
                    result.putBoolean("chineseMetadata",probe.textCandidate("稳稳的幸福","陈奕迅",222)>0);
                    // Check only the existence of timestamped text. Do not log any lyrics.
                    result.putBoolean("chineseTimedText",!probe.textLyrics("稳稳的幸福","陈奕迅",222).isEmpty());
                    result.putBoolean("spanishMetadata",probe.textCandidate("Despacito (Versión Urbana/Sky)","Luis Fonsi",223)>0);
                    result.putBoolean("spanishTimedText",!probe.textLyrics("Despacito (Versión Urbana/Sky)","Luis Fonsi",223).isEmpty());
                }catch(Exception ex){result.putString("metadataError",ex.getClass().getSimpleName()+" "+Companion.reason(ex));}
                String[] hit=probe.matchLyrics("Auld Lang Syne","","",0,true);
                result.putString("source",hit[1]);
                result.putInt("textLength",hit[0].length());
                if(!hit[0].contains("[00:"))throw new AssertionError("Missing timecodes");
                long candidate=probe.textCandidate("Mood (Lil Ghost Remix)",Companion.leadArtist("24kGoldn, iann dior & Lil Ghost"),197);
                result.putBoolean("remixMetadata",candidate>0);
                if(candidate<=0)throw new AssertionError("No matching remix");
                if(!result.getBoolean("chineseMetadata")||!result.getBoolean("spanishMetadata"))
                    throw new AssertionError("Missing metadata");
                finish(-1,result);return;
            }
            priorityCheck(app);
            result.putString("playback","PASS priority, single request, replay, local only");
            Stub stub=new Stub(app);
            for(int mode=0;mode<3;mode++){
                stub.mode=mode;
                String[] value=stub.matchLyrics("03. Gallery Test (feat. B)","A & B","",20);
                String expected=mode==1?"[00:01]fallback":"[00:01]test";
                if(!expected.equals(value[0]))throw new AssertionError("query "+mode);
                String key=Gallery.hash("fixture-"+mode)+".lrc";
                stub.save(key,value[0]);
                if(!expected.equals(stub.load(key)))throw new AssertionError("cache "+mode);
            }
            if(!stub.matchLyrics("Gallery Test","Other","",20)[0].isEmpty())throw new AssertionError("artist");
            stub.mode=3;
            if(!stub.matchLyrics("Gallery Test","A, B & C","",20,true)[0].equals("[00:01]fallback"))
                throw new AssertionError("Multiple artists");
            if(!Companion.leadArtist("24kGoldn, iann dior & Lil Ghost").equals("24kGoldn"))throw new AssertionError();
            if(!Companion.leadArtist("甲，乙、丙").equals("甲"))throw new AssertionError();
            result.putString("checks","PASS exact, fallback, broad, duration, artist, cache, multiple artists");
            finish(-1,result);
        }catch(Throwable e){result.putString("failure",e.getClass().getSimpleName()+" "+e.getMessage());finish(0,result);}
    }
}
