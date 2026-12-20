// AttemptMail.java
package com.rafiamar.hometennis;

import android.app.Activity;
import android.content.*;
import android.content.pm.*;
import android.net.Uri;
import android.util.Base64;
import android.util.Patterns;
import android.webkit.JavascriptInterface;
import android.widget.Toast;
import java.io.*;
import java.util.*;

final class AttemptMail {
    private final Activity activity;
    private File folder;
    private FileOutputStream stream;
    private String to,subject,text;
    private int bytes;
    private final ArrayList<Uri> attachments=new ArrayList<>();
    AttemptMail(Activity activity){
        this.activity=activity;
        File[] dirs=new File(activity.getCacheDir(),"mail").listFiles();
        // Expire temporary copies only. The journal belongs to the player.
        if(dirs!=null)for(File d:dirs)if(d.lastModified()<System.currentTimeMillis()-86400000L){
            File[] files=d.listFiles();
            if(files!=null)for(File f:files)f.delete();
            d.delete();
        }
    }
    private void close()throws IOException{
        if(stream!=null){stream.close();stream=null;}
    }
    @JavascriptInterface public String defaultRecipient(){
        try(BufferedReader in=new BufferedReader(new InputStreamReader(activity.getAssets().open("recipient.txt"),"UTF-8"))){
            String address=in.readLine();
            if(address!=null&&Patterns.EMAIL_ADDRESS.matcher(address).matches())return address;
        }catch(IOException ignored){}
        return "";
    }
    @JavascriptInterface public synchronized boolean begin(String recipient,String title,String summary){
        if(recipient==null||title==null||summary==null||!Patterns.EMAIL_ADDRESS.matcher(recipient).matches()
                ||recipient.length()>254||title.length()>160||summary.length()>8192)return false;
        try{close();}catch(IOException e){return false;}
        to=recipient;subject=title;text=summary;bytes=0;attachments.clear();
        folder=new File(activity.getCacheDir(),"mail/"+UUID.randomUUID().toString().replace("-",""));
        return folder.mkdirs();
    }
    @JavascriptInterface public synchronized boolean file(String name){
        if(folder==null||attachments.size()>=17||!AttemptFiles.allowed(name))return false;
        try{
            close();
            File f=new File(folder,name);
            if(!f.createNewFile())return false;
            stream=new FileOutputStream(f);
            attachments.add(new Uri.Builder().scheme("content").authority(activity.getPackageName()+".attempts")
                    .appendPath(folder.getName()).appendPath(name).build());
            return true;
        }catch(IOException e){return false;}
    }
    @JavascriptInterface public synchronized boolean append(String b64){
        if(stream==null||b64==null||b64.length()>180000)return false;
        try{
            byte[] block=Base64.decode(b64,Base64.NO_WRAP);
            if(bytes+block.length>18*1024*1024)return false;
            stream.write(block);bytes+=block.length;
            return true;
        }catch(IOException|IllegalArgumentException e){return false;}
    }
    @JavascriptInterface public synchronized boolean compose(){
        if(folder==null||attachments.isEmpty()||bytes==0)return false;
        try{close();}catch(IOException e){return false;}
        final Intent message=new Intent(Intent.ACTION_SEND_MULTIPLE).setType("*/*");
        message.putExtra(Intent.EXTRA_EMAIL,new String[]{to});
        message.putExtra(Intent.EXTRA_SUBJECT,subject);
        message.putExtra(Intent.EXTRA_TEXT,text);
        message.putParcelableArrayListExtra(Intent.EXTRA_STREAM,new ArrayList<>(attachments));
        ClipData clips=ClipData.newUri(activity.getContentResolver(),"Home Tennis",attachments.get(0));
        for(int i=1;i<attachments.size();i++)clips.addItem(new ClipData.Item(attachments.get(i)));
        message.setClipData(clips);
        message.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        PackageManager pm=activity.getPackageManager();
        HashSet<String> clients=new HashSet<>();
        for(ResolveInfo recipient:pm.queryIntentActivities(new Intent(Intent.ACTION_SENDTO,Uri.parse("mailto:")),0))
            clients.add(recipient.activityInfo.packageName);
        ArrayList<Intent> choices=new ArrayList<>();
        for(ResolveInfo target:pm.queryIntentActivities(message,0)){
            String pkg=target.activityInfo.packageName;
            if(clients.remove(pkg))choices.add(new Intent(message).setPackage(pkg));
        }
        if(choices.isEmpty())return false;
        final Intent action;
        if(choices.size()==1)action=choices.get(0);
        else{
            action=Intent.createChooser(choices.remove(0),"בחירת אפליקציית מייל");
            action.putExtra(Intent.EXTRA_INITIAL_INTENTS,choices.toArray(new Intent[0]));
        }
        folder=null;
        activity.runOnUiThread(new Runnable(){public void run(){
            try{activity.startActivity(action);}
            catch(ActivityNotFoundException|SecurityException e){
                Toast.makeText(activity,"לא נמצאה אפליקציית מייל מתאימה",Toast.LENGTH_LONG).show();
            }
        }});
        return true;
    }
}
