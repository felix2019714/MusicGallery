package com.musicgallery.player;

import android.content.*;
import android.database.Cursor;
import android.graphics.*;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.provider.*;
import android.provider.DocumentsContract.Document;
import org.json.*;
import java.io.*;
import java.security.MessageDigest;
import java.util.*;
import static com.musicgallery.player.Gallery.*;
import static android.media.MediaMetadataRetriever.*;

final class Library {
    static final String DEVICE="media";
    final Gallery app;
    final ContentResolver cr;
    final JSONObject data;
    final LinkedHashMap<String,JSONObject> rows=new LinkedHashMap<>();
    final Set<String> seen=new HashSet<>();
    final Set<String> directories=new HashSet<>();
    int offline,warnings,next;
    String removed;
    Library(Gallery app,JSONObject data){
        this.app=app;this.data=data;cr=app.getContentResolver();next=data.optInt("next",1);
    }
    static boolean has(JSONArray a,String key){
        for(int i=0;i<a.length();i++)if(key.equals(a.optString(i)))return true;
        return false;
    }
    JSONObject run(String add,String remove) throws Exception {
        JSONArray sources=data.getJSONArray("sources"),all=data.getJSONArray("tracks");
        boolean found=false;
        HashSet<String> labels=new HashSet<>();
        for(int i=sources.length()-1;i>=0;i--){
            JSONObject root=sources.getJSONObject(i);
            if(root.getString("label").equals(remove)){
                removed=root.getString("uri");sources.remove(i);continue;
            }
            if(root.getString("uri").equals(add))found=true;
            labels.add(root.getString("label"));
        }
        if(add!=null&&!found){
            String label="设备音乐";
            if(!add.equals(DEVICE)){
                Uri tree=Uri.parse(add);
                String id=DocumentsContract.getTreeDocumentId(tree);
                label=id.replace(':','\\').replace('/','\\');
                if(!"com.android.externalstorage.documents".equals(tree.getAuthority())){
                    Uri root=DocumentsContract.buildDocumentUriUsingTree(tree,id);
                    try(Cursor c=cr.query(root,new String[]{Document.COLUMN_DISPLAY_NAME},null,null,null)){
                        if(c!=null&&c.moveToFirst())label=c.getString(0);
                    }
                }
            }
            String unique=label;
            for(int j=2;labels.contains(unique);j++)unique=label+" ("+j+")";
            sources.put(json("uri",add,"label",unique));
        }
        for(int i=0;i<all.length();i++){
            JSONObject row=all.getJSONObject(i);
            JSONArray roots=row.getJSONArray("roots");
            if(remove!=null){
                for(int j=roots.length()-1;j>=0;j--)if(remove.equals(roots.optString(j)))roots.remove(j);
                if(roots.length()==0)continue;
            }
            put(row,"missing",true);
            rows.put(row.getString("key"),row);
        }
        // Prefer document grants for sidecars, even if the same track was indexed by MediaStore.
        for(int pass=0;pass<2;pass++)for(int i=0;i<sources.length()&&!app.cancelled;i++){
            JSONObject root=sources.getJSONObject(i);
            String uri=root.getString("uri"),label=root.getString("label");
            boolean media=DEVICE.equals(uri);
            if(media!=(pass==1))continue;
            try{
                if(media)device(label);
                else {
                    Uri tree=Uri.parse(uri);
                    walk(tree,DocumentsContract.getTreeDocumentId(tree),label,label,0);
                }
            }catch(Exception e){offline++;}
        }
        // Hash only equal-size candidates, never every file on a large first scan.
        Map<Long,Integer> sizes=new HashMap<>();
        for(JSONObject t:rows.values())sizes.merge(t.optLong("size"),1,Integer::sum);
        for(JSONObject t:rows.values()){
            if(app.cancelled)break;
            long size=t.optLong("size");
            if(size<=0||sizes.get(size)<2||t.optBoolean("missing")||t.has("digest"))continue;
            try(InputStream in=cr.openInputStream(Uri.parse(t.getString("uri")))){
                MessageDigest digest=MessageDigest.getInstance("SHA-256");
                byte[] buf=new byte[65536];int n;
                while(!app.cancelled&&(n=in.read(buf))!=-1)digest.update(buf,0,n);
                put(t,"digest",hex(digest.digest()));
            }catch(Exception e){warnings++;}
        }
        return json("next",next,"tracks",new JSONArray(rows.values()),"sources",sources);
    }
    void releaseRemoved(){
        if(removed==null||DEVICE.equals(removed)||app.extras.uses(removed))return;
        try{cr.releasePersistableUriPermission(Uri.parse(removed),Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION);}
        catch(SecurityException ignored){}
    }
    private void device(String label) throws Exception{
        Uri base=MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
        boolean scoped=Build.VERSION.SDK_INT>=29;
        String[] cols=scoped?new String[]{"_id","_display_name","_size","date_modified","relative_path","volume_name"}:
                new String[]{"_id","_display_name","_size","date_modified","_data"};
        try(Cursor c=cr.query(base,cols,null,null,null)){
            if(c==null)throw new IOException();
            while(!app.cancelled&&c.moveToNext()){
                String name=c.getString(1);if(name==null)continue;
                Uri file=ContentUris.withAppendedId(base,c.getLong(0));
                String path=scoped?c.getString(4)+name:c.getString(4);
                if(path==null)path=name;
                String key=scoped?("external_primary".equals(c.getString(5))?"primary":c.getString(5))+":"+path:
                        path.replace("/storage/emulated/0/","primary:");
                add(key,file,label+"\\"+path.replace('/','\\'),label,c.getLong(2),1000L*c.getLong(3),null,null);
            }
        }
    }
    private void walk(Uri tree,String dir,String path,String root,int depth)throws Exception{
        if(depth>64||!directories.add(root+"\n"+dir))return;
        Uri children=DocumentsContract.buildChildDocumentsUriUsingTree(tree,dir);
        String[] cols={Document.COLUMN_DOCUMENT_ID,Document.COLUMN_DISPLAY_NAME,Document.COLUMN_MIME_TYPE,
                       Document.COLUMN_SIZE,Document.COLUMN_LAST_MODIFIED};
        Map<String,Uri> files=new HashMap<>();
        Map<String,String> folders=new LinkedHashMap<>();
        Map<String,long[]> songs=new LinkedHashMap<>();
        try(Cursor c=cr.query(children,cols,null,null,null)){
            if(c==null)throw new IOException();
            while(!app.cancelled&&c.moveToNext()){
                String id=c.getString(0),name=c.getString(1);
                if(id==null||name==null)continue;
                if(Document.MIME_TYPE_DIR.equals(c.getString(2))){folders.put(id,name);continue;}
                files.put(name.toLowerCase(Locale.ROOT),DocumentsContract.buildDocumentUriUsingTree(tree,id));
                if(name.matches("(?i).+\\.(mp3|mp2|flac|wav|m4a|m4b|alac|aac|ogg|oga|opus|wma|aiff?|ape|wv|ac3|dts|mka|amr|caf|dsf|dff|tta|mpc)"))
                    songs.put(name,new long[]{c.getLong(3),c.getLong(4)});
            }
        }
        for(String name:songs.keySet()){
            if(app.cancelled)return;
            long[] stat=songs.get(name);
            String stem=name.substring(0,name.lastIndexOf('.')).toLowerCase(Locale.ROOT);
            Uri file=files.get(name.toLowerCase(Locale.ROOT));
            String key=DocumentsContract.getDocumentId(file);
            if(!"com.android.externalstorage.documents".equals(tree.getAuthority()))key=tree.getAuthority()+":"+key;
            Uri lyrics=find(files,new String[]{stem},".lrc",".ttml",".txt");
            Uri art=find(files,new String[]{stem,"cover","folder","front","album"},".jpg",".jpeg",".png",".webp");
            add(key,file,path+"\\"+name,root,stat[0],stat[1],lyrics,art);
        }
        for(String id:folders.keySet()){
            if(app.cancelled)return;
            try{walk(tree,id,path+"\\"+folders.get(id),root,depth+1);}
            catch(Exception e){warnings++;}
        }
    }
    static Uri find(Map<String,Uri> files,String[] stems,String... suffixes){
        for(String stem:stems)for(String ext:suffixes)if(files.containsKey(stem+ext))return files.get(stem+ext);
        return null;
    }
    private void add(String key,Uri file,String path,String root,long size,long stamp,Uri lyric,Uri image){
        JSONObject t=rows.get(key);
        if(t==null){
            t=json("id",next++,"roots",new JSONArray(),"added",System.currentTimeMillis(),"key",key);
            rows.put(key,t);
        }
        JSONArray roots=t.optJSONArray("roots");
        if(!has(roots,root))roots.put(root);
        if(!seen.add(key))return;
        boolean changed=t.optLong("size")!=size||t.optLong("stamp")!=stamp||stamp==0||!t.has("title")
            ||!t.optString("image").equals(image==null?"":image.toString());
        put(t,"uri",file.toString());put(t,"path",path);put(t,"size",size);put(t,"stamp",stamp);
        put(t,"lyric",lyric==null?"":lyric.toString());put(t,"image",image==null?"":image.toString());
        put(t,"missing",false);
        if(changed){
            t.remove("digest");
            metadata(t,file);
        }
        if(seen.size()%12==1)app.emit(json("type","scanning","count",seen.size(),"dir",path));
    }
    private static String tag(MediaMetadataRetriever r,int field,String fallback){
        String v=r.extractMetadata(field);
        return v==null||v.trim().isEmpty()||"<unknown>".equals(v)?fallback:v.trim();
    }
    private static int number(String s){try{return Integer.parseInt(s.split("/")[0]);}catch(Exception ignored){return 0;}}
    // A manual refresh also discovers sidecars added after the last library scan.
    JSONObject refreshed(JSONObject original){
        JSONObject t=copy(original);
        Uri file=Uri.parse(t.optString("uri"));
        if(DocumentsContract.isTreeUri(file)&&"com.android.externalstorage.documents".equals(file.getAuthority())){
            String id=DocumentsContract.getDocumentId(file);
            int slash=id.lastIndexOf('/');
            String parent=slash<0?DocumentsContract.getTreeDocumentId(file):id.substring(0,slash);
            Uri children=DocumentsContract.buildChildDocumentsUriUsingTree(file,parent);
            try(Cursor c=cr.query(children,new String[]{Document.COLUMN_DISPLAY_NAME,Document.COLUMN_DOCUMENT_ID},null,null,null)){
                Map<String,Uri> names=new HashMap<>();
                if(c!=null)while(c.moveToNext())names.put(c.getString(0).toLowerCase(Locale.ROOT),
                    DocumentsContract.buildDocumentUriUsingTree(file,c.getString(1)));
                String stem=id.substring(slash+1,id.lastIndexOf('.')).toLowerCase(Locale.ROOT);
                Uri words=find(names,new String[]{stem},".lrc",".ttml",".txt");
                Uri pic=find(names,new String[]{stem,"cover","folder","front","album"},".jpg",".jpeg",".png",".webp");
                put(t,"lyric",words==null?"":words.toString());put(t,"image",pic==null?"":pic.toString());
            }catch(Exception ignored){}
        }
        metadata(t,file);
        return t;
    }
    private void metadata(JSONObject t,Uri uri){
        String name=t.optString("path");name=name.substring(name.lastIndexOf('\\')+1);
        String title=name.lastIndexOf('.')>0?name.substring(0,name.lastIndexOf('.')):name;
        put(t,"title",title);put(t,"artist","");put(t,"album","");put(t,"genre","");put(t,"duration",0);
        put(t,"number",0);put(t,"disc",0);put(t,"cover","");
        MediaMetadataRetriever r=new MediaMetadataRetriever();
        try{
            r.setDataSource(app,uri);
            put(t,"title",tag(r,METADATA_KEY_TITLE,title));
            put(t,"artist",tag(r,METADATA_KEY_ARTIST,tag(r,METADATA_KEY_ALBUMARTIST,"")));
            put(t,"album",tag(r,METADATA_KEY_ALBUM,""));put(t,"genre",tag(r,METADATA_KEY_GENRE,""));
            put(t,"year",tag(r,METADATA_KEY_YEAR,""));put(t,"number",number(tag(r,METADATA_KEY_CD_TRACK_NUMBER,"")));
            put(t,"disc",number(tag(r,METADATA_KEY_DISC_NUMBER,"")));
            put(t,"rate",number(tag(r,METADATA_KEY_BITRATE,""))/1000);
            put(t,"duration",number(tag(r,METADATA_KEY_DURATION,""))/1000.0);
            byte[] embedded=r.getEmbeddedPicture();
            if(embedded!=null)put(t,"cover",picture(app,embedded));
        }catch(Exception e){warnings++;}
        finally{try{r.release();}catch(Exception ignored){}}
        if(t.optString("cover").isEmpty()&&!t.optString("image").isEmpty()){
            try{put(t,"cover",picture(app,bytes(cr.openInputStream(Uri.parse(t.optString("image"))),20000000)));}
            catch(Exception ignored){}
        }
    }
    // Separate content-addressed thumbnails from the high-resolution player image.
    static File thumbnail(Gallery app,String name){
        File src=new File(app.art,name);
        File small=new File(app.art,name.replace(".jpg","-thumb.jpg"));
        if(small.isFile())return small;
        if(!src.isFile())return src;
        BitmapFactory.Options o=new BitmapFactory.Options();
        o.inJustDecodeBounds=true;
        BitmapFactory.decodeFile(src.getPath(),o);
        o.inJustDecodeBounds=false;o.inSampleSize=1;
        while(Math.max(o.outWidth,o.outHeight)/o.inSampleSize>288)o.inSampleSize*=2;
        Bitmap image=BitmapFactory.decodeFile(src.getPath(),o);
        if(image==null)return src;
        float scale=Math.min(1f,144f/Math.max(image.getWidth(),image.getHeight()));
        Bitmap thumb=Bitmap.createScaledBitmap(image,Math.max(1,Math.round(scale*image.getWidth())),
                Math.max(1,Math.round(scale*image.getHeight())),true);
        try{
            File tmp=File.createTempFile("thumb",".tmp",app.art);
            try(OutputStream out=new FileOutputStream(tmp)){thumb.compress(Bitmap.CompressFormat.JPEG,85,out);}
            if(!tmp.renameTo(small))tmp.delete();
        }catch(IOException ignored){}
        finally{if(image!=thumb)image.recycle();thumb.recycle();}
        return small.isFile()?small:src;
    }
    static String picture(Gallery app,byte[] raw)throws Exception{
        if(raw.length>20000000)return "";
        String file=hex(MessageDigest.getInstance("SHA-256").digest(raw))+".jpg";
        File dest=new File(app.art,file);
        if(dest.isFile()){thumbnail(app,file);return file;}
        BitmapFactory.Options opts=new BitmapFactory.Options();
        opts.inJustDecodeBounds=true;BitmapFactory.decodeByteArray(raw,0,raw.length,opts);
        if(opts.outWidth<1||opts.outHeight<1)return "";
        opts.inJustDecodeBounds=false;opts.inSampleSize=1;
        while(Math.max(opts.outWidth,opts.outHeight)/opts.inSampleSize>1536)opts.inSampleSize*=2;
        Bitmap bmp=BitmapFactory.decodeByteArray(raw,0,raw.length,opts);
        if(bmp==null)return "";
        File tmp=File.createTempFile("pic",".tmp",app.art);
        try(OutputStream out=new FileOutputStream(tmp)){
            if(!bmp.compress(Bitmap.CompressFormat.JPEG,90,out))return "";
        }finally{bmp.recycle();}
        if(!tmp.renameTo(dest))tmp.delete();
        if(dest.exists())thumbnail(app,file);
        return dest.exists()?file:"";
    }
}
