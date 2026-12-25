package com.musicgallery.player;

import java.io.*;
import java.nio.*;
import java.nio.charset.*;

public final class TagsTest {
    static byte[] utf(String s){return s.getBytes(StandardCharsets.UTF_8);}
    static byte[] join(byte[]... parts)throws Exception{
        ByteArrayOutputStream out=new ByteArrayOutputStream();
        for(byte[] part:parts)out.write(part);
        return out.toByteArray();
    }
    static byte[] number(int n){return ByteBuffer.allocate(4).putInt(n).array();}
    static byte[] little(int n){return ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN).putInt(n).array();}
    static void check(String actual,String expected){
        if(!actual.equals(expected))throw new AssertionError(actual+" != "+expected);
    }
    static void test(byte[] bytes,String expected){check(Tags.lyrics(new ByteArrayInputStream(bytes)),expected);}
    public static void main(String[] args)throws Exception{
        String sample="[00:01.250]测试";
        byte[] lyrics=utf(sample);
        check(Tags.decode(lyrics),sample);
        check(Tags.decode(sample.getBytes("UTF-16")),sample);
        check(Tags.decode(sample.getBytes("GB18030")),sample);
        byte[] frame=join(utf("USLT"),number(lyrics.length+5),new byte[]{0,0,3},utf("eng\0"),lyrics);
        test(join(utf("ID3"),new byte[]{3,0,0},number(frame.length),frame),sample);
        byte[] sync=join(new byte[]{3},utf("eng"),new byte[]{2,1,0},utf("测试\0"),number(1250));
        frame=join(utf("SYLT"),number(sync.length),new byte[]{0,0},sync);
        test(join(utf("ID3"),new byte[]{4,0,0},number(frame.length),frame),sample+"\n");
        byte[] field=join(utf("LYRICS="),lyrics);
        byte[] comments=join(little(3),utf("tag"),little(1),little(field.length),field);
        test(join(utf("fLaC"),number(0x84000000+comments.length),comments),sample);
        test(join(utf("OggS"),utf("OpusTags"),comments),sample);
        byte[] atom=join(number(lyrics.length+24),new byte[]{(byte)169,'l','y','r'},number(lyrics.length+16),utf("data"),number(1),number(0),lyrics);
        test(join(number(12),utf("ftypM4A "),number(atom.length+8),utf("moov"),atom),sample);
        test(new byte[0],"");
        test(join(utf("ID3"),new byte[]{4,0,0},number(-1)),"");
        System.out.println("TagsTest passed");
    }
}
