package com.musicgallery.player;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.*;
import android.os.*;
import android.net.Uri;
import org.json.*;
import org.videolan.libvlc.*;
import java.io.*;
import java.util.*;
import static com.musicgallery.player.Gallery.*;
import static android.media.session.PlaybackState.*;

public final class Playback extends Service {
    static final String CHANNEL="music";
    final class Local extends Binder {Playback service(){return Playback.this;}}
    final Handler handler=new Handler(Looper.getMainLooper());
    Gallery app;
    AudioManager audio;
    AudioFocusRequest focus;
    MediaSession session;
    PowerManager.WakeLock wake;
    LibVLC vlc;
    MediaPlayer player;
    ParcelFileDescriptor descriptor;
    JSONObject track;
    int id,failures,playRequest;
    JSONObject scheduledPlay;
    final Runnable startPending=()->{
        JSONObject m=scheduledPlay;
        scheduledPlay=null;
        if(m!=null){
            playRequest=m.optInt("request");
            failures=0;play(m.optInt("id"),m.optString("art"));
        }
    };
    private void cancelPending(){handler.removeCallbacks(startPending);scheduledPlay=null;}
    boolean playing,resumable,counted,foreground;
    String artwork="";
    Bitmap bitmap;
    final BroadcastReceiver unplug=new BroadcastReceiver(){
        @Override public void onReceive(Context c,Intent i){pause(false);}
    };
    @Override public IBinder onBind(Intent intent){return new Local();}
    @Override public void onCreate(){
        super.onCreate();
        app=(Gallery)getApplication();
        audio=getSystemService(AudioManager.class);
        focus=new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
            .setOnAudioFocusChangeListener(change->{
                if(change==AudioManager.AUDIOFOCUS_GAIN){if(resumable)resume();}
                else if(change==AudioManager.AUDIOFOCUS_LOSS)pause(false);
                else if(playing)pause(true);
            }).setWillPauseWhenDucked(true).build();
        wake=getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"MusicGallery:Playback");
        wake.setReferenceCounted(false);
        session=new MediaSession(this,"MusicGallery");
        session.setFlags(MediaSession.FLAG_HANDLES_MEDIA_BUTTONS|MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS);
        session.setPlaybackToLocal(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build());
        session.setCallback(new MediaSession.Callback(){
            @Override public void onPlay(){resume();}
            @Override public void onPause(){pause(false);}
            @Override public void onSeekTo(long ms){seek(ms);}
            @Override public void onSkipToPrevious(){advance(-1,false,false);}
            @Override public void onSkipToNext(){advance(1,false,false);}
            @Override public void onStop(){stop();}
        });
        session.setSessionActivity(openApp());
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL,"音乐播放",NotificationManager.IMPORTANCE_LOW));
        IntentFilter filter=new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
        if(Build.VERSION.SDK_INT>=33)registerReceiver(unplug,filter,RECEIVER_NOT_EXPORTED);
        else registerReceiver(unplug,filter);
    }
    @Override public int onStartCommand(Intent i,int flags,int startId){
        if(i!=null&&i.getAction()!=null)command(i.getAction(),new JSONObject());
        return START_NOT_STICKY;
    }
    @Override public void onDestroy(){
        stop();unregisterReceiver(unplug);session.release();
        if(vlc!=null)vlc.release();super.onDestroy();
    }
    @Override public void onTaskRemoved(Intent i){if(!playing)stop();}
    void command(String action,JSONObject m){
        // During repeated skips only open the final descriptor. Preserve command
        // order if a seek or pause immediately follows a selection.
        if("play".equals(action)){
            cancelPending();
            scheduledPlay=m;
            put(app.state,"current",m.optInt("id"));
            if(player==null)startPending.run();else handler.postDelayed(startPending,100);
            return;
        }
        if(scheduledPlay!=null){
            if("stop".equals(action)){
                playRequest=scheduledPlay.optInt("request");cancelPending();
            }else if("mediaArt".equals(action)){
                if(m.optInt("id")==scheduledPlay.optInt("id"))put(scheduledPlay,"art",m.optString("art"));
                return;
            }else{handler.removeCallbacks(startPending);startPending.run();}
        }
        switch(action){
            case "mediaArt":if(id!=0&&m.optInt("id")==id)art(m.optString("art"));break;
            case "pause":pause(false);break;
            case "resume":resume();break;
            case "next":advance(1,false,false);break;
            case "prev":advance(-1,false,false);break;
            case "stop":if(id!=0)stop();break;
            case "seek":seek(m.optLong("ms"));break;
        }
    }
    private void releasePlayer(){
        handler.removeCallbacks(tick);
        if(player!=null){player.setEventListener(null);player.stop();player.release();player=null;}
        if(descriptor!=null){try{descriptor.close();}catch(IOException ignored){}descriptor=null;}
    }
    private void play(int target,String cover){
        JSONObject item=app.tracks.get(target);
        if(item==null){stop();return;}
        releasePlayer();
        track=item;id=target;counted=false;playing=true;resumable=false;
        put(app.state,"current",target);
        bitmap=BitmapFactory.decodeResource(getResources(),R.drawable.launcher);artwork="";
        session.setActive(true);
        publish();
        try{
            if(!foreground){
                startService(new Intent(this,Playback.class));
                startForeground(1,notification());foreground=true;
            }
            if(audio.requestAudioFocus(focus)!=AudioManager.AUDIOFOCUS_REQUEST_GRANTED){
                stop();app.error("暂时无法获得音频焦点");return;
            }
            keepAwake();
            if(vlc==null)vlc=new LibVLC(this,new ArrayList<>(Arrays.asList("--no-video","--no-metadata-network-access")));
            descriptor=getContentResolver().openFileDescriptor(Uri.parse(track.optString("uri")),"r");
            if(descriptor==null)throw new IOException();
            Media media=new Media(vlc,descriptor.getFileDescriptor());
            media.addOption(":no-video");
            MediaPlayer current=new MediaPlayer(vlc);
            player=current;
            player.setMedia(media);media.release();
            player.setEventListener(e->{
                if(current!=player||scheduledPlay!=null)return;
                switch(e.type){
                    case MediaPlayer.Event.Playing:
                        if(!playing){current.pause();return;}
                        current.setVolume(100);
                        if(!counted)record();
                        publish();report();break;
                    case MediaPlayer.Event.EndReached:advance(1,true,false);break;
                    case MediaPlayer.Event.EncounteredError:failed();break;
                }
            });
            player.play();
            app.extras.prioritize(target);
            art(cover.isEmpty()?track.optString("cover"):cover);
            publish();report();handler.postDelayed(tick,180);
        }catch(Exception e){
            android.util.Log.w("Gallery","Open failed",e);
            handler.post(()->{if(target==id&&scheduledPlay==null)failed();});
        }
    }
    private void failed(){
        app.error("无法播放「"+track.optString("title")+"」，请检查文件和读取权限");
        advance(1,true,true);
    }
    private void advance(int delta,boolean auto,boolean error){
        JSONArray queue=app.state.optJSONArray("queue");
        int repeat=app.state.optInt("repeat"),n=queue==null?0:queue.length();
        if(n==0||(error&&++failures>=Math.min(n,8))){stop();return;}
        if(auto&&!error&&repeat==2){play(id,artwork);return;}
        int i=0;while(i<n&&queue.optInt(i)!=id)i++;
        int pos=i==n?0:i+delta;
        if(auto&&pos>=n&&repeat!=1){stop();return;}
        play(queue.optInt((pos+n)%n),"");
    }
    private void record(){
        counted=true;failures=0;
        String key=String.valueOf(id);
        JSONObject plays=app.state.optJSONObject("plays");
        if(plays==null)plays=new JSONObject();
        put(plays,key,plays.optInt(key)+1);put(app.state,"plays",plays);
        JSONArray history=new JSONArray().put(id),old=app.state.optJSONArray("history");
        if(old!=null)for(int i=0;i<old.length()&&history.length()<500;i++)
            if(old.optInt(i)!=id&&app.tracks.containsKey(old.optInt(i)))history.put(old.optInt(i));
        put(app.state,"history",history);app.persist("state",app.state);
    }
    private void pause(boolean transientLoss){
        resumable=transientLoss&&playing;
        if(!transientLoss)audio.abandonAudioFocusRequest(focus);
        if(player==null||!playing)return;
        playing=false;
        if(player.isPlaying())player.pause();
        if(wake.isHeld())wake.release();
        publish();report();
    }
    private void resume(){
        if(playing||player==null)return;
        if(audio.requestAudioFocus(focus)!=AudioManager.AUDIOFOCUS_REQUEST_GRANTED){report();return;}
        playing=true;resumable=false;keepAwake();player.play();
        app.extras.prioritize(id);
        publish();report();
    }
    private void seek(long ms){
        if(player==null)return;
        player.setTime(Math.max(0,ms));handler.postDelayed(()->{if(player!=null){publishState();report();}},180);
    }
    private void stop(){
        cancelPending();releasePlayer();id=0;playing=false;resumable=false;
        if(wake.isHeld())wake.release();
        audio.abandonAudioFocusRequest(focus);
        session.setActive(false);
        if(foreground){foreground=false;stopForeground(STOP_FOREGROUND_REMOVE);stopSelf();}
        report();
    }
    private long length(){
        if(player==null)return 0;
        long ms=player.getLength();
        return ms>0?ms:(long)(track.optDouble("duration",0)*1000);
    }
    private long position(){return player==null?0:Math.max(0,player.getTime());}
    void report(){
        app.emit(json("type","playback","request",playRequest,"id",id,"playing",playing,"sec",position()/1000.0,
            "duration",length()/1000.0,"history",app.state.optJSONArray("history"),"plays",app.state.optJSONObject("plays")));
    }
    long renewAt,lastUpdate;
    private void keepAwake(){
        wake.acquire(10*60_000L);
        renewAt=SystemClock.elapsedRealtime()+9*60_000L;
    }
    final Runnable tick=new Runnable(){
        public void run(){
            if(player==null)return;
            if(playing&&SystemClock.elapsedRealtime()>=renewAt&&player.isPlaying())keepAwake();
            if(playing&&SystemClock.elapsedRealtime()-lastUpdate>4000){
                lastUpdate=SystemClock.elapsedRealtime();publishState();
            }
            if(playing&&app.receiver!=null)app.emit(json("type","time","id",id,"sec",position()/1000.0,"duration",length()/1000.0));
            handler.postDelayed(this,playing?180:800);
        }
    };
    private void art(String name){
        if(name.equals(artwork)||!name.matches("[A-F0-9]{64}(-hd)?\\.jpg"))return;
        artwork=name;
        app.storage.execute(()->{
            BitmapFactory.Options o=new BitmapFactory.Options();o.inSampleSize=2;
            Bitmap b=BitmapFactory.decodeFile(new File(app.art,name).getPath(),o);
            handler.post(()->{if(player!=null&&artwork.equals(name)){bitmap=b;publish();}});
        });
    }
    private PendingIntent openApp(){
        return PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class),PendingIntent.FLAG_IMMUTABLE);
    }
    private Notification.Action action(int icon,String label,String name){
        return new Notification.Action.Builder(icon,label,PendingIntent.getService(this,0,
            new Intent(this,Playback.class).setAction(name),PendingIntent.FLAG_IMMUTABLE)).build();
    }
    private Notification notification(){
        return new Notification.Builder(this,CHANNEL).setSmallIcon(R.drawable.note).setLargeIcon(bitmap)
            .setContentTitle(track.optString("title")).setContentText(track.optString("artist"))
            .setContentIntent(openApp()).setOnlyAlertOnce(true).setOngoing(playing)
            .setCategory(Notification.CATEGORY_TRANSPORT).setShowWhen(false)
            .setSubText(track.optString("album"))
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0,1,2))
            .addAction(action(android.R.drawable.ic_media_previous,"上一首","prev"))
            .addAction(playing?action(android.R.drawable.ic_media_pause,"暂停","pause"):action(android.R.drawable.ic_media_play,"播放","resume"))
            .addAction(action(android.R.drawable.ic_media_next,"下一首","next")).build();
    }
    private void publish(){
        session.setMetadata(new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_MEDIA_ID,String.valueOf(id))
            .putString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE,track.optString("title"))
            .putString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE,track.optString("artist"))
            .putString(MediaMetadata.METADATA_KEY_DISPLAY_DESCRIPTION,track.optString("album"))
            .putBitmap(MediaMetadata.METADATA_KEY_ART,bitmap)
            .putString(MediaMetadata.METADATA_KEY_TITLE,track.optString("title"))
            .putString(MediaMetadata.METADATA_KEY_ARTIST,track.optString("artist"))
            .putString(MediaMetadata.METADATA_KEY_ALBUM,track.optString("album"))
            .putLong(MediaMetadata.METADATA_KEY_DURATION,length()).putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART,bitmap).build());
        publishState();
        if(foreground)startForeground(1,notification());
    }
    private void publishState(){
        session.setPlaybackState(new PlaybackState.Builder().setActions(ACTION_PLAY_PAUSE|ACTION_PLAY|ACTION_PAUSE|
            ACTION_STOP|ACTION_SEEK_TO|ACTION_SKIP_TO_NEXT|ACTION_SKIP_TO_PREVIOUS)
            .setState(playing?STATE_PLAYING:STATE_PAUSED,position(),playing?1f:0f,SystemClock.elapsedRealtime()).build());
    }
}
