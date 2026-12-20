// Test-only mail handler. Runs under a second UID without network permissions.
package com.rafiamar.hometennis.inbox;

import android.app.Activity;
import android.content.*;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import java.io.*;
import java.util.ArrayList;
import org.json.JSONObject;

public final class AttemptInbox extends Activity {
    private byte[] read(Uri uri)throws IOException{
        if(!"content".equals(uri.getScheme())||!"com.rafiamar.hometennis.probe.attempts".equals(uri.getAuthority()))
            throw new IOException("Unexpected attachment source");
        try(InputStream in=getContentResolver().openInputStream(uri)){
            ByteArrayOutputStream out=new ByteArrayOutputStream();
            byte[] buf=new byte[8192];
            int n;
            while((n=in.read(buf))>0){
                if(out.size()+n>10485760)throw new IOException("Oversize attachment");
                out.write(buf,0,n);
            }
            return out.toByteArray();
        }
    }
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        try{
            Intent i=getIntent();
            if(!Intent.ACTION_SEND_MULTIPLE.equals(i.getAction())||
                !"player@example.invalid".equals(i.getStringArrayExtra(Intent.EXTRA_EMAIL)[0]))
                throw new IOException("Wrong recipient or action");
            ArrayList<Uri> uris=i.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if(uris.size()!=2||i.getClipData().getItemCount()!=2)throw new IOException("Expected video and report");
            byte[] video=read(uris.get(0));
            JSONObject report=new JSONObject(new String(read(uris.get(1)),"UTF-8"));
            JSONObject row=report.getJSONArray("attempts").getJSONObject(0);
            if(video.length<128||row.getInt("bytes")!=video.length||
                !uris.get(0).getLastPathSegment().equals(row.getString("filename"))||
                !row.getString("reason").equals("lost")||row.getInt("invalid")!=1||
                !getContentResolver().getType(uris.get(0)).startsWith("video/"))
                throw new IOException("Report does not match video");
            Log.i("TennisQA","PASS video and report readable in a separate app, bytes="+video.length);
        }catch(Exception error){Log.e("TennisQA","FAIL attachment check",error);}
        finish();
    }
}
