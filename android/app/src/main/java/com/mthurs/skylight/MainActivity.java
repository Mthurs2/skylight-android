package com.mthurs.skylight;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.TextView;

import androidx.webkit.WebViewAssetLoader;

import java.util.Map;

public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://" + WebViewAssetLoader.DEFAULT_DOMAIN;
    private static final String DISPLAY = ORIGIN + "/assets/index.html";
    private static final String SETTINGS = ORIGIN + "/assets/control.html";
    private static final Map<String, String> DOC_HEADERS = Map.of(
            "Content-Security-Policy", "default-src 'none'; script-src 'self'; "
                    + "style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; "
                    + "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
            "X-Content-Type-Options", "nosniff");
    private WebView web;
    private boolean dpadLongPress;
    private boolean renderRecovered;

    @Override public void onCreate(Bundle savedState) {
        super.onCreate(savedState);
        Window window = getWindow();
        // Skylight is a kiosk display; this applies only while its activity is visible.
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
        }
        startDisplay(DISPLAY);
    }

    private void startDisplay(String url) {
        WebView current;
        try {
            current = new WebView(this);
        } catch (RuntimeException exception) {
            TextView unavailable = new TextView(this);
            unavailable.setText("Skylight needs a working Android System WebView. Enable or update it, then relaunch Skylight.");
            unavailable.setTextColor(Color.WHITE);
            unavailable.setTextSize(18);
            unavailable.setPadding(24, 24, 24, 24);
            setContentView(unavailable);
            return;
        }
        web = current;
        current.setBackgroundColor(Color.BLACK);
        WebSettings settings = current.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setGeolocationEnabled(false);
        android.webkit.CookieManager.getInstance().setAcceptThirdPartyCookies(current, false);

        WebViewAssetLoader assets = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this)).build();
        current.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri destination = request.getUrl();
                if (!request.isForMainFrame()) return true;
                if (request.hasGesture() && "https://adsb.fi/".equals(destination.toString())) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, destination)
                                .addCategory(Intent.CATEGORY_BROWSABLE));
                    } catch (ActivityNotFoundException ignored) {
                        android.widget.Toast.makeText(MainActivity.this,
                                "No browser is installed. Visit adsb.fi on another device.",
                                android.widget.Toast.LENGTH_LONG).show();
                    }
                    return true;
                }
                if (!isLocal(destination)) return true;
                String path = destination.getPath();
                return !("/assets/index.html".equals(path) || "/assets/control.html".equals(path));
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri resource = request.getUrl();
                if (!isLocal(resource)) return FeedTransport.problem(403, "Forbidden");
                if (FeedTransport.PATH.equals(resource.getPath())) {
                    return request.isForMainFrame() ? FeedTransport.problem(403, "Forbidden")
                            : FeedTransport.handle(resource, request.getMethod());
                }
                if (!"GET".equals(request.getMethod())) return FeedTransport.problem(405, "Method Not Allowed");
                WebResourceResponse local = assets.shouldInterceptRequest(resource);
                if (local == null) return FeedTransport.problem(404, "Not Found");
                if (request.isForMainFrame()) local.setResponseHeaders(DOC_HEADERS);
                return local;
            }

            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (web != view) return true;
                // Recreate once after low memory/renderer failure; avoid automatic crash loops.
                web = null;
                TextView message = new TextView(MainActivity.this);
                message.setText("The display stopped. Reopen Skylight to try again.");
                message.setTextColor(Color.WHITE);
                message.setTextSize(18);
                setContentView(message);
                view.destroy();
                if (!renderRecovered && !isFinishing()) {
                    renderRecovered = true;
                    startDisplay(DISPLAY);
                }
                return true;
            }
        });
        current.setFocusable(true);
        current.setFocusableInTouchMode(true);
        setContentView(current);
        current.requestFocus();
        current.loadUrl(url);
    }

    private static boolean isLocal(Uri uri) {
        return "https".equals(uri.getScheme())
                && WebViewAssetLoader.DEFAULT_DOMAIN.equals(uri.getEncodedAuthority());
    }

    private void immersive() {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController controller = getWindow().getInsetsController();
            if (controller != null) {
                controller.hide(WindowInsets.Type.systemBars());
                controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
        }
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) immersive();
    }

    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
        immersive();
    }

    @Override protected void onPause() {
        if (web != null) web.onPause();
        super.onPause();
    }

    @Override protected void onDestroy() {
        if (web != null) {
            WebView old = web;
            web = null;
            setContentView(new View(this));
            old.destroy();
        }
        super.onDestroy();
    }

    private boolean showingSettings() {
        String url = web == null ? null : web.getUrl();
        return url != null && "/assets/control.html".equals(Uri.parse(url).getPath());
    }

    private void toggleSettings() {
        if (web == null) return;
        if (showingSettings()) {
            web.loadUrl(DISPLAY);
        } else {
            web.evaluateJavascript(
                    "window.dispatchEvent(new Event('skylight-settings',{cancelable:true}))",
                    result -> {
                        if ("true".equals(result) && web != null) web.loadUrl(SETTINGS);
                    });
        }
    }

    private void handleBack() {
        if (showingSettings()) {
            web.loadUrl(DISPLAY);
        } else if (web != null) {
            web.evaluateJavascript("window.dispatchEvent(new Event('skylight-back',{cancelable:true}))",
                    result -> { if ("true".equals(result)) finish(); });
        } else {
            finish();
        }
    }

    @Override @SuppressWarnings("deprecation") public void onBackPressed() {
        handleBack();
    }

    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        int key = event.getKeyCode();
        if (key == KeyEvent.KEYCODE_MENU || key == KeyEvent.KEYCODE_SETTINGS) {
            if (event.getAction() == KeyEvent.ACTION_UP && !event.isCanceled()) toggleSettings();
            return true;
        }
        if (key == KeyEvent.KEYCODE_DPAD_CENTER) {
            if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                dpadLongPress = false;
            } else if (event.getAction() == KeyEvent.ACTION_DOWN
                    && event.isLongPress() && !showingSettings()) {
                dpadLongPress = true;
                toggleSettings();
            }
            if (dpadLongPress) return true;
        }
        return super.dispatchKeyEvent(event);
    }
}
