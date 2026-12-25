package com.musicgallery.player;

import java.io.*;
import java.nio.*;
import java.nio.charset.*;
import java.util.*;
import java.util.regex.*;

// Only read bounded metadata. The decoder always receives the original descriptor.
final class Tags {
    static String decode(byte[] b){
        if(b.length>1&&((b[0]==-1&&b[1]==-2)||(b[0]==-2&&b[1]==-1)))return new String(b,StandardCharsets.UTF_16);
        try{return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(b)).toString().trim();}
        catch(CharacterCodingException e){return new String(b,Charset.forName("GB18030")).trim();}
    }
    static String lyrics(InputStream stream){
        try(DataInputStream in=new DataInputStream(new BufferedInputStream(stream))){
            int magic=in.readInt();
            if((magic>>>8)==0x494433){
                int version=magic&255;
                in.skipBytes(2);
                int size=sync(in.readInt());
                if(size<10||size>16000000)return "";
                byte[] bytes=new byte[size];in.readFully(bytes);
                return id3(bytes,version);
            }
            if(magic==0x664c6143){
                for(int i=0;i<100;i++){
                    int block=in.readInt(),len=block&0xffffff;
                    if(((block>>>24)&127)==4&&len<2000000){
                        byte[] bytes=new byte[len];in.readFully(bytes);
                        return comments(ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN));
                    }
                    if(block<0||in.skipBytes(len)!=len)break;
                }
            }
            if(magic==0x4f676753){
                byte[] bytes=new byte[262144];int n=0,k;
                while(n<bytes.length&&(k=in.read(bytes,n,bytes.length-n))>0)n+=k;
                String raw=new String(bytes,0,n,StandardCharsets.ISO_8859_1);
                int offset=raw.indexOf("OpusTags");
                if(offset<0)offset=raw.indexOf("\u0003vorbis");
                if(offset>=0)return comments(ByteBuffer.wrap(bytes,offset+(raw.startsWith("OpusTags",offset)?8:7),n-offset-8)
                    .order(ByteOrder.LITTLE_ENDIAN));
            }
            if(in.readInt()==0x66747970&&magic>8&&magic<1000000){
                // Walk top-level MP4 boxes, skipping encoded audio.
                in.skipBytes(magic-8);
                for(int i=0;i<64;i++){
                    int len=in.readInt()-8,type=in.readInt();
                    if(len<0)break;
                    if(type==0x6d6f6f76&&len<8000000){
                        byte[] data=new byte[len];in.readFully(data);
                        int start=new String(data,StandardCharsets.ISO_8859_1).indexOf("©lyr");
                        if(start>=4&&start+20<len){
                            int size=ByteBuffer.wrap(data).getInt(start-4);
                            if(size>24&&size<1500000&&start-4+size<=len)
                                return decode(Arrays.copyOfRange(data,start+20,start-4+size));
                        }
                        break;
                    }
                    if(in.skipBytes(len)!=len)break;
                }
            }
        }catch(Exception ignored){}
        return "";
    }
    private static String comments(ByteBuffer b){
        b.position(b.position()+4+b.getInt());
        int count=b.getInt();
        for(int i=0;i<count&&b.remaining()>=4;i++){
            int n=b.getInt();if(n<1||n>b.remaining())break;
            byte[] field=new byte[n];b.get(field);
            String entry=decode(field);
            if(entry.matches("(?is)(lyrics|syncedlyrics|unsyncedlyrics|unsynced lyrics)=.*"))
                return entry.substring(entry.indexOf('=')+1);
        }
        return "";
    }
    static int sync(int n){return ((n>>3)&0xfe00000)|((n>>2)&0x1fc000)|((n>>1)&0x3f80)|(n&127);}
    private static int zero(byte[] b,int p,int end,int step){
        while(p+step<=end){
            if(b[p]==0&&(step==1||b[p+1]==0))return p;
            p+=step;
        }
        return end;
    }
    static String id3(byte[] b,int version){
        String plain="";
        for(int p=0;p+10<=b.length;){
            String type=new String(b,p,4,StandardCharsets.US_ASCII);
            int size=ByteBuffer.wrap(b).getInt(p+4);
            if(version==4)size=sync(size);
            p+=10;if(size<=0||size>b.length-p)break;
            int start=p;p+=size;
            if(size<6||(!type.equals("SYLT")&&!type.equals("USLT")&&!type.equals("TXXX")))continue;
            int enc=b[start]&255;if(enc>3)continue;
            int step=enc==1||enc==2?2:1;
            Charset cs=new Charset[]{StandardCharsets.ISO_8859_1,StandardCharsets.UTF_16,StandardCharsets.UTF_16BE,StandardCharsets.UTF_8}[enc];
            boolean sync=type.equals("SYLT"),custom=type.equals("TXXX");
            int desc=start+(sync?6:custom?1:4);
            int text=zero(b,desc,p,step)+step;
            if(text>=p)continue;
            if(custom&&!new String(b,desc,text-step-desc,cs).toLowerCase(Locale.ROOT).contains("lyrics"))continue;
            if(!sync){plain=new String(b,text,p-text,cs).replace("\0","").trim();continue;}
            if(b[start+4]!=2)continue;
            StringBuilder timed=new StringBuilder();
            while(text<p){
                int end=zero(b,text,p,step);
                if(end+step+4>p)break;
                int ms=ByteBuffer.wrap(b).getInt(end+step);
                timed.append(String.format(Locale.ROOT,"[%02d:%02d.%03d]",ms/60000,ms/1000%60,ms%1000))
                     .append(new String(b,text,end-text,cs).trim()).append('\n');
                text=end+step+4;
            }
            if(timed.length()>0)return timed.toString();
        }
        return plain;
    }
}
