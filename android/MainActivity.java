// MainActivity.java
package com.rafiamar.hometennis;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.hardware.display.DisplayManager;
import android.net.Uri;
import android.os.Bundle;
import android.view.*;
import android.webkit.*;
import java.io.*;
import java.util.*;

public final class MainActivity extends Activity {
    private static final String HOST="appassets.androidplatform.net";
    private static final String HOME="https://"+HOST+"/index.html";
    private static final int CAMERA_REQUEST=407;
    private WebView web;
    private DisplayManager displays;
    private final DisplayManager.DisplayListener displayEvents=new DisplayManager.DisplayListener(){
        public void onDisplayAdded(int id){reportDisplay();}
        public void onDisplayRemoved(int id){reportDisplay();}
        public void onDisplayChanged(int id){reportDisplay();}
    };
    private void reportDisplay(){
        if(!enabled||web==null||displays==null)return;
        Display primary=getWindowManager().getDefaultDisplay();
        boolean external=false;
        for(Display d:displays.getDisplays()){
            if(d.getDisplayId()!=primary.getDisplayId()&&d.getState()==Display.STATE_ON
                &&(d.getFlags() & Display.FLAG_PRIVATE)==0){external=true;break;}
        }
        web.evaluateJavascript("window.courtOutput && window.courtOutput("+external+","+primary.getRefreshRate()+")",null);
    }
    private PermissionRequest requesting;
    private boolean enabled,paused;
    private boolean local(Uri u){
        return u!=null && "https".equals(u.getScheme()) && HOST.equals(u.getAuthority());
    }
    private WebResourceResponse missing(){
        return new WebResourceResponse("text/plain","UTF-8",404,"Not Found",
            Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
    }
    private String mime(String p){
        if(p.endsWith(".html"))return "text/html";
        if(p.endsWith(".js"))return "application/javascript";
        if(p.endsWith(".wasm"))return "application/wasm";
        if(p.endsWith(".webp"))return "image/webp";
        if(p.endsWith(".wav"))return "audio/wav";
        if(p.endsWith(".txt"))return "text/plain";
        return "application/octet-stream";
    }
    private void immersive(){
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY|View.SYSTEM_UI_FLAG_FULLSCREEN|
            View.SYSTEM_UI_FLAG_HIDE_NAVIGATION|View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN|
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE|View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }
    private void finishRequest(boolean approved){
        PermissionRequest req=requesting;
        requesting=null;
        if(req==null)return;
        if(approved && local(req.getOrigin()) && HOME.equals(web.getUrl()))
            req.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        else req.deny();
    }
    @Override protected void onCreate(Bundle b){
        super.onCreate(b);
        displays=(DisplayManager)getSystemService(DISPLAY_SERVICE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        Display d=getWindowManager().getDefaultDisplay();
        Display.Mode best=d.getMode();
        for(Display.Mode mode:d.getSupportedModes())
            if(mode.getPhysicalWidth()==best.getPhysicalWidth() && mode.getPhysicalHeight()==best.getPhysicalHeight()
                && mode.getRefreshRate()>best.getRefreshRate())best=mode;
        WindowManager.LayoutParams a=getWindow().getAttributes();
        a.preferredDisplayModeId=best.getModeId();getWindow().setAttributes(a);
        immersive();
        web=new WebView(this);
        web.setBackgroundColor(Color.rgb(6,25,37));
        WebSettings cfg=web.getSettings();
        cfg.setJavaScriptEnabled(true);
        cfg.setDomStorageEnabled(true);
        cfg.setAllowContentAccess(false);cfg.setAllowFileAccess(false);
        cfg.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        cfg.setMediaPlaybackRequiresUserGesture(false);
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest r){return true;}
            @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest r){
                Uri u=r.getUrl();
                if(!local(u)||!"GET".equals(r.getMethod()))return missing();
                String p=u.getPath();
                if(p==null||!p.matches("/[a-zA-Z0-9_./-]+")||p.contains(".."))return missing();
                p=p.substring(1);
                try{
                    InputStream stream=getAssets().open(p);
                    String type=mime(p);
                    return new WebResourceResponse(type,type.startsWith("text")||p.endsWith(".js")?"UTF-8":null,stream);
                }catch(IOException e){return missing();}
            }
            @Override public void onPageFinished(WebView view,String url){enabled=HOME.equals(url);reportDisplay();}
        });
        web.setWebChromeClient(new WebChromeClient(){
            @Override public void onPermissionRequest(PermissionRequest req){
                if(!local(req.getOrigin())||!HOME.equals(web.getUrl())||requesting!=null||
                  !Arrays.asList(req.getResources()).contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)){
                    req.deny();return;
                }
                requesting=req;
                if(checkSelfPermission(Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED)finishRequest(true);
                else requestPermissions(new String[]{Manifest.permission.CAMERA},CAMERA_REQUEST);
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest req){
                if(requesting==req)requesting=null;
            }
        });
        // Only bundled assets run in this WebView. It cannot load arbitrary web content.
        web.addJavascriptInterface(new AttemptMail(this),"TennisMail");
        final Activity self=this;
        web.addJavascriptInterface(new Object(){
            @android.webkit.JavascriptInterface public void exit(){
                self.runOnUiThread(new Runnable(){public void run(){self.finishAndRemoveTask();}});
            }
        },"TennisApp");
        setContentView(web);
        web.loadUrl(HOME);
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] grants){
        super.onRequestPermissionsResult(code,permissions,grants);
        if(code==CAMERA_REQUEST)finishRequest(grants.length>0&&grants[0]==PackageManager.PERMISSION_GRANTED);
    }
    @Override public void onWindowFocusChanged(boolean focused){
        super.onWindowFocusChanged(focused);if(focused)immersive();
    }
    @Override protected void onPause(){
        if(requesting==null&&enabled){
            web.evaluateJavascript("window.courtPause && window.courtPause()",null);
            paused=true;
        }
        if(displays!=null)displays.unregisterDisplayListener(displayEvents);
        web.onPause();super.onPause();
    }
    @Override protected void onResume(){
        super.onResume();web.onResume();immersive();
        if(displays!=null)displays.registerDisplayListener(displayEvents,null);
        reportDisplay();
        if(paused){paused=false;web.evaluateJavascript("window.courtReturn && window.courtReturn()",null);}
    }
    @Override protected void onDestroy(){
        finishRequest(false);
        web.stopLoading();web.destroy();super.onDestroy();
    }
}
