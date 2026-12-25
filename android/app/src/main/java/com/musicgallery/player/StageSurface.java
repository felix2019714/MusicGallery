package com.musicgallery.player;

import android.content.Context;
import android.graphics.*;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewOutlineProvider;
import android.view.animation.PathInterpolator;
import java.io.File;
import java.util.concurrent.*;
import org.json.JSONObject;

/** One decoded album texture and a tiny ambient texture, behind the transparent controls. */
final class StageSurface extends View {
    private final Gallery app;
    private final ThreadPoolExecutor io=new ThreadPoolExecutor(1,1,0,TimeUnit.MILLISECONDS,
            new LinkedBlockingQueue<>(1),new ThreadPoolExecutor.DiscardOldestPolicy());
    private final Paint ink=new Paint(Paint.ANTI_ALIAS_FLAG|Paint.FILTER_BITMAP_FLAG);
    private final RectF rect=new RectF(),dest=new RectF(),glass=new RectF(),wall=new RectF();
    private final Rect source=new Rect();
    private final Path cutout=new Path();
    private static final PathInterpolator EASE=new PathInterpolator(.24f,.64f,.23f,1);
    // Sibling RenderNodes. Moving the cover must not re-record the wallpaper.
    final View artwork;
    private String wanted="";
    private Frame current,prior;
    private long changed;
    private int ticket;
    private float radius,glassRadius;
    private boolean reduced;
    private static final class Frame {
        final Bitmap art,soft,ambient;
        final String key;
        Frame(String name,Bitmap b){
            art=b;key=name;
            soft=soften(b);
            // Bake the dark tint into 32x32 pixels instead of blending a
            // second full-screen quad on every frame of a page transition.
            ambient=soft.copy(Bitmap.Config.ARGB_8888,true);
            new Canvas(ambient).drawColor(0x9209091a);
            art.prepareToDraw();soft.prepareToDraw();ambient.prepareToDraw();
        }
        // A small separable box blur, once per album. Never blur a full display bitmap.
        static Bitmap soften(Bitmap src){
            int n=32;
            Bitmap tiny=Bitmap.createScaledBitmap(src,n,n,true);
            int[] a=new int[n*n],b=new int[n*n];
            tiny.getPixels(a,0,n,0,0,n,n);
            for(int pass=0;pass<6;pass++){
                for(int y=0;y<n;y++)for(int x=0;x<n;x++){
                    int r=0,g=0,v=0;
                    for(int i=-3;i<=3;i++){
                        int c=a[y*n+Math.min(n-1,Math.max(0,x+i))];
                        r+=Color.red(c);g+=Color.green(c);v+=Color.blue(c);
                    }
                    b[x*n+y]=Color.rgb(r/7,g/7,v/7);
                }
                int[] swap=a;a=b;b=swap;
            }
            return Bitmap.createBitmap(a,n,n,Bitmap.Config.ARGB_8888);
        }
    }
    public StageSurface(Context context){
        super(context);this.app=(Gallery)context.getApplicationContext();setVisibility(INVISIBLE);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        artwork=new View(context){
            @Override protected void onDraw(Canvas c){
                int alpha=fade();
                cover(c,prior,255);cover(c,current,alpha);
            }
        };
        artwork.setOutlineProvider(new ViewOutlineProvider(){
            @Override public void getOutline(View v,Outline o){
                if(rect.isEmpty()){o.setEmpty();return;}
                o.setRoundRect(Math.round(rect.left),Math.round(rect.top),
                        Math.round(rect.right),Math.round(rect.bottom),radius);
            }
        });
        artwork.setClipToOutline(true);
        artwork.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        artwork.setPivotX(0);artwork.setPivotY(0);
        artwork.setVisibility(INVISIBLE);
    }
    void open(){
        setVisibility(VISIBLE);artwork.setVisibility(VISIBLE);
    }
    void close(){
        artwork.animate().cancel();
        glass.setEmpty();rect.setEmpty();dest.setEmpty();
        artwork.setVisibility(INVISIBLE);setVisibility(INVISIBLE);
        // Keep one decoded frame for re-entry, until the current song changes.
        prior=null;
    }
    void release(){close();ticket++;io.shutdownNow();current=null;}
    private void redraw(){invalidate();artwork.invalidate();}
    void art(JSONObject m){
        String key=m.optString("file");
        reduced=m.optBoolean("reduced");
        if(key.equals(wanted))return;
        wanted=key;
        int token=++ticket;
        if(!key.matches("[A-F0-9]{64}(-hd)?\\.jpg")){
            prior=current=null;redraw();return;
        }
        if(current!=null&&key.equals(current.key)){redraw();return;}
        if(getVisibility()!=VISIBLE||rect.isEmpty())current=null;
        io.execute(()->{
            File src=new File(app.art,key);
            Bitmap b=BitmapFactory.decodeFile(src.getPath());
            if(b==null)b=BitmapFactory.decodeFile(Library.thumbnail(app,key).getPath());
            Frame f=b==null?null:new Frame(key,b);
            post(()->{
                if(token!=ticket)return;
                prior=reduced||getVisibility()!=VISIBLE?null:current;current=f;changed=SystemClock.uptimeMillis();
                if(f==null){
                    prior=null;wanted="";
                    app.emit(Gallery.json("type","missingStageArt","file",key));
                }
                redraw();
            });
        });
    }
    private float box(JSONObject o,RectF target){
        float scale=getWidth()/(float)Math.max(1,o.optDouble("viewport",1));
        float x=(float)o.optDouble("x",0)*scale,y=(float)o.optDouble("y",0)*scale;
        target.set(x,y,x+scale*(float)o.optDouble("w",0),y+scale*(float)o.optDouble("h",0));
        return (float)o.optDouble("radius",0)*scale;
    }
    void position(JSONObject m){
        if(!isShown()||getWidth()==0)return;
        RectF to=new RectF();
        float end=box(m,to);
        if(to.isEmpty()||dest.equals(to))return;
        dest.set(to);
        artwork.animate().cancel();
        RectF from=new RectF(rect);
        if(!from.isEmpty()){
            float sx=artwork.getScaleX(),sy=artwork.getScaleY();
            from.set(from.left*sx,from.top*sy,from.right*sx,from.bottom*sy);
            from.offset(artwork.getTranslationX(),artwork.getTranslationY());
        }
        JSONObject start=m.optJSONObject("from");
        if(start!=null)box(start,from);
        int ms=m.optInt("ms");
        // Draw once in destination coordinates. Animate only the display list
        // transform; use the live pose as the next origin on interruption.
        if(m.optBoolean("closing")&&!from.isEmpty())
            end=radius*to.width()/from.width();
        rect.set(to);radius=end;artwork.invalidateOutline();
        boolean moving=ms>0&&!reduced&&!from.isEmpty()&&!from.equals(to);
        float sx=moving?from.width()/to.width():1,sy=moving?from.height()/to.height():1;
        artwork.setScaleX(sx);artwork.setScaleY(sy);
        artwork.setTranslationX(moving?from.left-to.left*sx:0);
        artwork.setTranslationY(moving?from.top-to.top*sy:0);
        artwork.invalidate();
        if(moving)artwork.animate().scaleX(1).scaleY(1).translationX(0).translationY(0)
                .setDuration(ms).setInterpolator(EASE).start();
    }
    void overlay(JSONObject m){
        glassRadius=box(m,glass);artwork.invalidate();
    }
    private void drawCover(Canvas c,Bitmap image,int opacity){
        int w=image.getWidth(),h=image.getHeight(),n=Math.min(w,h);
        source.set((w-n)/2,(h-n)/2,(w-n)/2+n,(h-n)/2+n);
        ink.setAlpha(opacity);
        c.drawBitmap(image,source,rect,ink);
    }
    private void background(Canvas c,Frame f,int opacity){
        if(f==null)return;
        wall.set(-getWidth()*.16f,-getHeight()*.12f,getWidth()*1.16f,getHeight()*1.12f);
        ink.setAlpha(opacity);
        c.drawBitmap(f.ambient,null,wall,ink);
    }
    private void cover(Canvas c,Frame f,int opacity){
        if(f==null||rect.isEmpty())return;
        drawCover(c,f.art,opacity);
        if(!glass.isEmpty()&&RectF.intersects(glass,rect)){
            c.save();cutout.reset();cutout.addRoundRect(glass,glassRadius,glassRadius,Path.Direction.CW);c.clipPath(cutout);
            drawCover(c,f.soft,opacity);c.restore();
        }
    }
    @Override protected void onDraw(Canvas c){
        super.onDraw(c);
        int alpha=fade();
        if(current==null)c.drawColor(0xff1c2338);
        else{
            background(c,prior,255);
            background(c,current,alpha);
        }
        if(alpha<255){
            postInvalidateOnAnimation();artwork.postInvalidateOnAnimation();
        }else prior=null;
    }
    private int fade(){
        return prior==null?255:(int)Math.min(255,(SystemClock.uptimeMillis()-changed)*255/215);
    }
}
