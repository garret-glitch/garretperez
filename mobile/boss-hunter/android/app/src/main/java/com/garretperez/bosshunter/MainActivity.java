package com.garretperez.bosshunter;

import android.annotation.SuppressLint;
import android.content.pm.ApplicationInfo;
import android.util.Log;
import android.webkit.ConsoleMessage;
import android.webkit.WebChromeClient;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.content.res.AssetManager;
import android.webkit.JavascriptInterface;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.window.OnBackInvokedDispatcher;

import java.io.IOException;
import java.io.InputStream;

/**
 * Boss Hunter, standalone. The whole game is the web bundle in assets/www (built from the website's
 * shared component by mobile/boss-hunter/build.mjs). It is served from a fixed https origin so
 * localStorage (the save file) is stable and online calls to garretperez.com are ordinary CORS.
 */
public class MainActivity extends Activity {
    static final String HOST = "appassets.androidplatform.net";
    static final String START = "https://" + HOST + "/index.html";

    private WebView web;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        boolean debug = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        WebView.setWebContentsDebuggingEnabled(debug);
        web = new WebView(this);
        web.setBackgroundColor(0xFF05030A);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);                 // save file lives in localStorage
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setTextZoom(100);                           // ignore the phone's font-size setting (pixel layout)
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setWebViewClient(new AssetClient(getAssets()));
        web.addJavascriptInterface(new SaveBridge(this, getSharedPreferences("save", Context.MODE_PRIVATE)), "BHNative");
        // debug builds may talk to a local http server (BH_API=http://localhost:3123 + adb reverse)
        if (debug) s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        if (debug) web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(ConsoleMessage m) { Log.d("BossHunterJS", m.message() + " @" + m.lineNumber()); return true; }
        });
        setContentView(web);

        if (state != null) web.restoreState(state);
        else web.loadUrl(START);

        if (android.os.Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
        }
    }

    /** Ask the game first (menus step back, a fight ignores it); close the app only from the main menu. */
    private void handleBack() {
        // the app shell (sign-in panel) gets first say, then the game
        web.evaluateJavascript("((window.__bhHostBack && window.__bhHostBack()) || (window.__bhBack ? window.__bhBack() : false))", r -> {
            Log.d("BossHunter", "back -> " + r);
            if (!"true".equals(r)) finish();
        });
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() { handleBack(); }   // Android 12 and older

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemBars();
    }

    @SuppressWarnings("deprecation")
    private void hideSystemBars() {
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.hide(WindowInsets.Type.systemBars());
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
        }
    }

    @Override
    protected void onPause() { super.onPause(); web.onPause(); }

    @Override
    protected void onResume() { super.onResume(); web.onResume(); hideSystemBars(); }

    @Override
    protected void onSaveInstanceState(Bundle out) { super.onSaveInstanceState(out); web.saveState(out); }

    @Override
    protected void onDestroy() { web.destroy(); super.onDestroy(); }

    /** Synchronous save slot for the game (window.BHNative). Only our own bundled page is ever loaded. */
    static final class SaveBridge {
        private final Activity activity;
        private final SharedPreferences prefs;
        SaveBridge(Activity a, SharedPreferences p) { activity = a; prefs = p; }
        /** Opens a garretperez.com page (e.g. Create account) in the phone's browser. Nothing else. */
        @JavascriptInterface public void openUrl(String url) {
            if (url == null || !url.startsWith("https://www.garretperez.com/")) return;
            activity.runOnUiThread(() -> {
                try { activity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); } catch (Exception ignored) {}
            });
        }
        @JavascriptInterface public String load() { return prefs.getString("bh-save", null); }
        @JavascriptInterface public void save(String json) {
            if (json != null && json.length() < 64_000) prefs.edit().putString("bh-save", json).commit();
        }
    }

    /** Serves assets/www/* at https://appassets.androidplatform.net/ ; everything else goes to the network. */
    static final class AssetClient extends WebViewClient {
        private final AssetManager assets;
        AssetClient(AssetManager a) { assets = a; }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
            if (!HOST.equals(req.getUrl().getHost())) return null;
            String path = req.getUrl().getPath();
            if (path == null || path.equals("/")) path = "/index.html";
            try {
                InputStream in = assets.open("www" + path);
                return new WebResourceResponse(mime(path), mime(path).startsWith("text") || path.endsWith(".js") ? "utf-8" : null, in);
            } catch (IOException e) {
                WebResourceResponse r = new WebResourceResponse("text/plain", "utf-8", null);
                r.setStatusCodeAndReasonPhrase(404, "Not Found");
                return r;
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
            // the game never navigates away; open nothing else inside it
            return !HOST.equals(req.getUrl().getHost());
        }

        static String mime(String p) {
            if (p.endsWith(".html")) return "text/html";
            if (p.endsWith(".js")) return "application/javascript";
            if (p.endsWith(".css")) return "text/css";
            if (p.endsWith(".woff2")) return "font/woff2";
            if (p.endsWith(".png")) return "image/png";
            if (p.endsWith(".svg")) return "image/svg+xml";
            if (p.endsWith(".json")) return "application/json";
            return "application/octet-stream";
        }
    }
}
