package com.musicremote.app;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.text.TextUtils;
import android.util.Log;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/** 遥控页面：把手机端网页装进 WebView。 */
public class MainActivity extends Activity {

    public static final String EXTRA_SERVER = "server";
    private static final String TAG = "MusicRemote";

    private WebView webView;
    private LinearLayout errorPanel;
    private TextView errorDetail;
    private String server;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        server = getIntent().getStringExtra(EXTRA_SERVER);
        if (TextUtils.isEmpty(server)) server = Prefs.getServer(this);
        if (TextUtils.isEmpty(server)) {
            goConnect();
            return;
        }
        Prefs.setServer(this, server);

        // 遥控页面要一直亮着
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        setContentView(R.layout.activity_main);
        webView = (WebView) findViewById(R.id.webView);
        errorPanel = (LinearLayout) findViewById(R.id.errorPanel);
        errorDetail = (TextView) findViewById(R.id.errorDetail);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setLoadsImagesAutomatically(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setTextZoom(100);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.setBackgroundColor(0xFF08090D);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.addJavascriptInterface(new Bridge(), "MusicRemoteNative");

        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                Log.i(TAG, "page loaded: " + url);
            }

            @Override
            public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
                Log.w(TAG, "page error " + errorCode + " " + description);
                showError(description);
            }
        });

        Button retry = (Button) findViewById(R.id.retryBtn);
        retry.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                load();
            }
        });
        Button switchBtn = (Button) findViewById(R.id.switchBtn);
        switchBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                goConnect();
            }
        });

        load();
    }

    private void load() {
        String url = Prefs.baseUrl(server);
        errorPanel.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);
        if (url != null) {
            webView.loadUrl(url);
        }
    }

    private void showError(String detail) {
        errorPanel.setVisibility(View.VISIBLE);
        webView.setVisibility(View.GONE);
        if (TextUtils.isEmpty(detail)) detail = "请检查电脑端服务是否还在运行";
        errorDetail.setText(detail + "\n当前地址：" + server);
    }

    private void goConnect() {
        Intent intent = new Intent(this, ConnectActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(intent);
        finish();
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            try {
                webView.loadUrl("about:blank");
                webView.removeJavascriptInterface("MusicRemoteNative");
                webView.destroy();
            } catch (Exception ignored) {
                // ignore
            }
            webView = null;
        }
        super.onDestroy();
    }

    /** 提供给网页里的「切换电脑」按钮调用。 */
    private class Bridge {
        @JavascriptInterface
        public void switchServer() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    goConnect();
                }
            });
        }
    }
}
