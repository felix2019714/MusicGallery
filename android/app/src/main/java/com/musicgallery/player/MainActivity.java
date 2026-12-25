package com.musicgallery.player;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.AudioManager;
import android.content.pm.ActivityInfo;
import android.database.ContentObserver;
import android.provider.Settings;
import java.util.ArrayList;
import android.net.Uri;
import android.os.*;
import android.provider.DocumentsContract;
import android.view.*;
import android.webkit.*;
import android.widget.FrameLayout;
import org.json.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.function.Consumer;
import static com.musicgallery.player.Gallery.*;

public final class MainActivity extends Activity {
    private static final int FOLDER=10, AUDIO=11, LYRICS=12, IMAGES=13;
    private static final String HOME="https://gallery.local/index.html";
    Gallery app;
    Playback service;
    WebView web;
    StageSurface surface;
    long overlayToken;
    boolean pageReady, bound, initialized, stageOpen, light, phone;
    static final int START_PERMISSIONS=14;
    JSONObject safe=json("type","insets","top",0,"left",0,"right",0,"bottom",0);
    AudioManager audio;
    int lastVolume=-1;
    final ContentObserver volumeObserver=new ContentObserver(new Handler(Looper.getMainLooper())){
        @Override public void onChange(boolean selfChange){systemVolume(false);}
    };
    final Consumer<JSONObject> listener=this::deliver;
    final ServiceConnection connection=new ServiceConnection(){
        public void onServiceConnected(ComponentName name,IBinder binder){
            service=((Playback.Local)binder).service(); attach();
        }
        public void onServiceDisconnected(ComponentName name){service=null;initialized=false;}
    };

    // Only bundled assets are executable. LocalWeb rejects navigation and all other resources.
    @android.annotation.SuppressLint("SetJavaScriptEnabled")
    @Override protected void onCreate(Bundle state){
        super.onCreate(state);
        app=(Gallery)getApplication();
        phone=getResources().getConfiguration().smallestScreenWidthDp<600;
        orient();
        audio=getSystemService(AudioManager.class);
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        getContentResolver().registerContentObserver(Settings.System.CONTENT_URI,true,volumeObserver);
        FrameLayout screen=new FrameLayout(this);
        screen.setBackgroundColor(Color.rgb(21,21,26));
        Window window=getWindow();
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        if(Build.VERSION.SDK_INT>=29){
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        if(Build.VERSION.SDK_INT>=30)window.setDecorFitsSystemWindows(false);
        else window.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE|
                View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN|View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        screen.setOnApplyWindowInsetsListener((v,insets)->{
            int l,t,r,b,ime=0;
            if(Build.VERSION.SDK_INT>=30){
                android.graphics.Insets i=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
                l=i.left;t=i.top;r=i.right;b=i.bottom;
                ime=insets.getInsets(WindowInsets.Type.ime()).bottom;
                if(ime>0)b=0;
            }else{
                l=insets.getSystemWindowInsetLeft();t=insets.getSystemWindowInsetTop();
                r=insets.getSystemWindowInsetRight();b=insets.getSystemWindowInsetBottom();
                if(b>insets.getStableInsetBottom()){ime=b;b=0;}
            }
            v.setPadding(0,0,0,ime);
            float d=getResources().getDisplayMetrics().density;
            JSONObject next=json("type","insets","left",Math.ceil(l/d),"right",Math.ceil(r/d),
                    "top",Math.ceil(t/d),"bottom",Math.ceil(b/d));
            if(!next.toString().equals(safe.toString())){safe=next;if(pageReady)deliver(safe);}
            return insets;
        });
        surface=new StageSurface(this);
        screen.addView(surface);
        screen.addView(surface.artwork);
        web=new WebView(this);screen.addView(web);setContentView(screen);
        web.setBackgroundColor(Color.TRANSPARENT);
        WebSettings s=web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setAllowFileAccess(false);s.setAllowContentAccess(false);
        s.setBlockNetworkLoads(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setTextZoom(100);
        web.addJavascriptInterface(new Bridge(),"AndroidMusic");
        web.setWebViewClient(new LocalWeb());
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onConsoleMessage(ConsoleMessage m){
                if(BuildConfig.DEBUG)android.util.Log.d("GalleryJS",m.sourceId()+":"+m.lineNumber()+" "+m.message());
                return true;
            }
        });
        bound=bindService(new Intent(this,Playback.class),connection,BIND_AUTO_CREATE);
        if(Build.VERSION.SDK_INT>=33)getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,this::back);
        web.loadUrl(HOME);
        if(state==null&&!getPreferences(0).getBoolean("askedV2",false))web.post(this::onboard);
    }
    private void orient(){
        if(phone&&!isInMultiWindowMode())setRequestedOrientation(stageOpen?
            ActivityInfo.SCREEN_ORIENTATION_USER:ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
    }
    private void bars(){
        int flags=View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        boolean darkIcons=light&&!stageOpen;
        if(Build.VERSION.SDK_INT>=30){
            int mask=WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS|WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            getWindow().getInsetsController().setSystemBarsAppearance(darkIcons?mask:0,mask);
        }else{
            View decor=getWindow().getDecorView();
            decor.setSystemUiVisibility((decor.getSystemUiVisibility()&~flags)|(darkIcons?flags:0));
        }
    }
    private void systemVolume(boolean force){
        if(!initialized)return;
        int level=audio.getStreamVolume(AudioManager.STREAM_MUSIC);
        if(!force&&level==lastVolume)return;
        lastVolume=level;
        int max=Math.max(1,audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
        deliver(json("type","systemVolume","value",Math.round(100f*level/max)));
    }
    @Override public boolean onKeyUp(int keyCode,KeyEvent event){
        if(keyCode==KeyEvent.KEYCODE_VOLUME_UP||keyCode==KeyEvent.KEYCODE_VOLUME_DOWN)
            web.postDelayed(()->systemVolume(false),80);
        return super.onKeyUp(keyCode,event);
    }
    private String readPermission(){
        return Build.VERSION.SDK_INT>=33?Manifest.permission.READ_MEDIA_AUDIO:Manifest.permission.READ_EXTERNAL_STORAGE;
    }
    private void onboard(){
        if(isFinishing()||isDestroyed())return;
        ArrayList<String> needed=new ArrayList<>();
        if(checkSelfPermission(readPermission())!=PackageManager.PERMISSION_GRANTED)needed.add(readPermission());
        if(Build.VERSION.SDK_INT<=28&&checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE)!=PackageManager.PERMISSION_GRANTED)
            needed.add(Manifest.permission.WRITE_EXTERNAL_STORAGE);
        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)
            needed.add(Manifest.permission.POST_NOTIFICATIONS);
        if(!needed.isEmpty())requestPermissions(needed.toArray(new String[0]),START_PERMISSIONS);
        getPreferences(0).edit().putBoolean("askedV2",true).apply();
    }
    @Override public void onBackPressed(){back();}
    private void back(){
        web.evaluateJavascript("window.MusicHost && MusicHost.back()",result->{
            if(!"true".equals(result))moveTaskToBack(true);
        });
    }
    @Override protected void onResume(){
        super.onResume();
        if(service!=null&&initialized){service.report();systemVolume(true);}
    }
    @Override protected void onDestroy(){
        getContentResolver().unregisterContentObserver(volumeObserver);
        if(app.receiver==listener)app.receiver=null;
        if(bound)unbindService(connection);
        web.removeJavascriptInterface("AndroidMusic");web.destroy();web=null;
        surface.release();
        super.onDestroy();
    }
    private void attach(){
        if(!pageReady||service==null||initialized)return;
        app.receiver=listener;
        app.init();
    }
    void deliver(JSONObject message){
        if(web==null)return;
        boolean init="init".equals(message.optString("type"));
        if(!initialized&&!init)return;
        initialized=true;
        // Serialize as a JS string. Never interpret tags, names or lyrics as code.
        web.evaluateJavascript("window.fromAndroid(JSON.parse("+JSONObject.quote(message.toString())+"))",null);
        if(init){deliver(safe);systemVolume(true);service.report();}
    }
    final class LocalWeb extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest req){return true;}
        @Override public WebResourceResponse shouldInterceptRequest(WebView w,WebResourceRequest req){
            Uri u=req.getUrl();String host=u.getHost(),name=u.getLastPathSegment();
            try{
                if(!"https".equals(u.getScheme())||name==null||!("/"+name).equals(u.getPath()))throw new IOException();
                if("gallery.local".equals(host)&&name.matches("[a-z0-9-]+\\.(html|js|css|jpg)")){
                    InputStream in=getAssets().open(name);
                    String mime=name.endsWith(".js")?"application/javascript":name.endsWith(".css")?"text/css":
                            name.endsWith(".jpg")?"image/jpeg":"text/html";
                    if(name.equals("index.html")){
                        String html=new String(bytes(in,100000),StandardCharsets.UTF_8)
                            .replace("<head>","<head><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">")
                            .replace("</head>","<link rel=\"stylesheet\" href=\"android.css\"></head>")
                            .replace("<script src=\"host.js\">","<script src=\"android.js\"></script><script src=\"host.js\">");
                        in=new ByteArrayInputStream(html.getBytes(StandardCharsets.UTF_8));
                    }
                    return new WebResourceResponse(mime,"UTF-8",in);
                }
                if(("art.local".equals(host)||"cache.local".equals(host))&&name.matches("[A-F0-9]{64}(-hd)?(-thumb)?\\.jpg")){
                    File file=name.endsWith("-thumb.jpg")?Library.thumbnail(app,name.replace("-thumb.jpg",".jpg")):new File(app.art,name);
                    return new WebResourceResponse("image/jpeg",null,200,"OK",
                            java.util.Collections.singletonMap("Cache-Control","public, max-age=31536000, immutable"),new FileInputStream(file));
                }
            }catch(IOException ignored){}
            return new WebResourceResponse("text/plain","UTF-8",null);
        }
        @Override public boolean onRenderProcessGone(WebView v,RenderProcessGoneDetail detail){
            ((ViewGroup)v.getParent()).removeView(v);recreate();return true;
        }
    }
    final class Bridge {
        @JavascriptInterface public void post(String input){
            try{
                JSONObject m=new JSONObject(input);
                app.main.post(()->{
                    if(web==null)return;
                    try{command(m);}catch(RuntimeException e){app.error("操作没有完成，请检查文件权限");}
                });
            }catch(JSONException ignored){}
        }
    }
    void command(JSONObject m){
        String action=m.optString("action");
        switch(action){
            case "ready":pageReady=true;attach();break;
            case "folder":pick(FOLDER);break;
            case "drives":
                String permission=readPermission();
                if(checkSelfPermission(permission)==PackageManager.PERMISSION_GRANTED)app.scan(Library.DEVICE,null);
                else requestPermissions(new String[]{permission},AUDIO);
                break;
            case "rescan":app.scan(null,null);break;
            case "remove":app.scan(null,m.optString("path"));break;
            case "cancel":app.cancelled=true;break;
            case "save":app.save(m.optJSONObject("state"));break;
            case "lookup":case "prepare":case "cancelLookup":case "checkNetwork":app.extras.command(action,m);break;
            case "appNetworkSettings":
                startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+getPackageName())));
                break;
            case "cacheFolder":
                if(m.optBoolean("reset"))app.extras.change(m.optString("kind"),null);
                else pick("lyrics".equals(m.optString("kind"))?LYRICS:IMAGES);
                break;
            case "reveal":
                JSONObject t=app.tracks.get(m.optInt("id"));if(t==null)return;
                Intent share=new Intent(Intent.ACTION_SEND).setType("audio/*")
                    .putExtra(Intent.EXTRA_STREAM,Uri.parse(t.optString("uri")))
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivity(Intent.createChooser(share,"分享文件"));break;
            case "volume":
                int max=audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
                int target=Math.round(max*Math.max(0,Math.min(100,m.optInt("value")))/100f);
                if(target!=audio.getStreamVolume(AudioManager.STREAM_MUSIC))
                    audio.setStreamVolume(AudioManager.STREAM_MUSIC,target,0);
                systemVolume(true);break;
            case "stage":
                overlayToken++;
                stageOpen=m.optBoolean("open");
                if(stageOpen)surface.open();else surface.close();
                bars();orient();break;
            case "warmArt":if(!stageOpen)surface.art(m);break;
            case "stageArt":if(stageOpen)surface.art(m);break;
            case "stageRect":if(stageOpen)surface.position(m);break;
            case "glassRect":
                if(stageOpen){
                    // Delay the blurred patch until the matching sheet is ready
                    // in Chromium. Skip callbacks superseded by a close/resize.
                    web.postVisualStateCallback(++overlayToken,new WebView.VisualStateCallback(){
                        @Override public void onComplete(long token){
                            if(web!=null&&stageOpen&&token==overlayToken)surface.overlay(m);
                        }
                    });
                }
                break;
            case "theme":
                ((View)web.getParent()).setBackgroundColor("light".equals(m.optString("value"))?0xfff3f4fa:0xff15151a);
                light="light".equals(m.optString("value"));bars();break;
            default:if(service!=null)service.command(action,m);
        }
    }
    void pick(int request){
        int access=Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION|
            Intent.FLAG_GRANT_PREFIX_URI_PERMISSION;
        if(request!=FOLDER)access|=Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
        startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(access),request);
    }
    @Override public void onActivityResult(int code,int result,Intent intent){
        super.onActivityResult(code,result,intent);
        if(result!=RESULT_OK||intent==null||intent.getData()==null)return;
        try{
            Uri tree=intent.getData();
            if(!DocumentsContract.isTreeUri(tree))return;
            int flags=Intent.FLAG_GRANT_READ_URI_PERMISSION;
            if(code!=FOLDER)flags|=Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
            getContentResolver().takePersistableUriPermission(tree,flags);
            if(code==FOLDER)app.scan(tree.toString(),null);
            else app.extras.change(code==LYRICS?"lyrics":"images",tree);
        }catch(Exception e){app.error("无法保留目录权限，请选择其他文件夹");}
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
        super.onRequestPermissionsResult(code,permissions,results);
        if(code==START_PERMISSIONS)return;
        if(code==AUDIO&&results.length>0&&results[0]==PackageManager.PERMISSION_GRANTED)app.scan(Library.DEVICE,null);
        else app.error("未授权扫描设备，可单独添加音乐文件夹");
    }
}
