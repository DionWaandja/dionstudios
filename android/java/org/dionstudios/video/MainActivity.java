package org.dionstudios.video;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashSet;
import java.util.Locale;

/**
 * DionStudios Android app.
 * The editor is bundled in the APK assets (index.html, assets/, icons/) and served to the WebView from the virtual origin
 * https://app.dionstudios.org, so it runs fully offline with a secure origin (modules, storage,
 * WebCodecs, audio and canvas all work). The bridge saves finished videos into Movies/DionStudios.
 */
public class MainActivity extends Activity {
    private static final String APP_HOST = "app.dionstudios.org";
    private static final String APP_ORIGIN = "https://" + APP_HOST + "/";
    private static final int REQ_FILE = 4101;
    private static final int REQ_MIC = 4103;

    private WebView webView;
    private ValueCallback<Uri[]> fileCallback;
    private PermissionRequest pendingPermission;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Window window = getWindow();
        window.setStatusBarColor(Color.parseColor("#0B0A09"));
        window.setNavigationBarColor(Color.parseColor("#0B0A09"));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#0B0A09"));
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0B0A09"));
        root.addView(webView, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setTextZoom(100);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(s.getUserAgentString() + " DionStudiosApp/2.0.0");

        webView.addJavascriptInterface(new Bridge(), "DionAndroid");
        webView.setWebViewClient(new AppClient());
        webView.setWebChromeClient(new AppChrome());
        webView.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        webView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
            // Links to the installer (or any download) open in the phone browser.
            if (url == null) return;
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
            } catch (Exception ignored) {
                // no browser available
            }
        });

        if (savedInstanceState == null) {
            webView.loadUrl(APP_ORIGIN);
        } else {
            webView.restoreState(savedInstanceState);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        if (webView != null) webView.saveState(outState);
        super.onSaveInstanceState(outState);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.removeJavascriptInterface("DionAndroid");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    /* ---------- Local asset server for https://app.dionstudios.org ---------- */

    private WebResourceResponse notFound() {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, new ByteArrayInputStream("Not found".getBytes()));
    }

    private static String mimeFor(String rel) {
        String name = rel.toLowerCase(Locale.ROOT);
        int dot = name.lastIndexOf('.');
        String ext = dot >= 0 ? name.substring(dot + 1) : "";
        switch (ext) {
            case "html": case "htm": return "text/html";
            case "js": case "mjs": return "application/javascript";
            case "css": return "text/css";
            case "json": return "application/json";
            case "webmanifest": return "application/manifest+json";
            case "svg": return "image/svg+xml";
            case "png": return "image/png";
            case "jpg": case "jpeg": return "image/jpeg";
            case "webp": return "image/webp";
            case "gif": return "image/gif";
            case "ico": return "image/x-icon";
            case "woff2": return "font/woff2";
            case "woff": return "font/woff";
            case "ttf": return "font/ttf";
            case "otf": return "font/otf";
            case "wasm": return "application/wasm";
            case "mp4": return "video/mp4";
            case "webm": return "video/webm";
            case "txt": return "text/plain";
            default: return "application/octet-stream";
        }
    }

    private static boolean isTextMime(String mime) {
        return mime.startsWith("text/") || mime.equals("application/javascript") || mime.equals("application/json") || mime.equals("application/manifest+json") || mime.equals("image/svg+xml");
    }

    private WebResourceResponse serveAsset(String path) {
        String rel = path == null ? "" : path;
        while (rel.startsWith("/")) rel = rel.substring(1);
        if (rel.contains("..")) return notFound();
        if (rel.isEmpty()) rel = "index.html";
        try {
            InputStream in;
            String used = rel;
            try {
                in = getAssets().open(rel);
            } catch (IOException e) {
                if (!rel.contains(".")) {
                    used = "index.html";
                    in = getAssets().open("index.html");
                } else {
                    return notFound();
                }
            }
            String mime = mimeFor(used);
            return new WebResourceResponse(mime, isTextMime(mime) ? "utf-8" : null, in);
        } catch (IOException e) {
            return notFound();
        }
    }

    private class AppClient extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (uri == null || !APP_HOST.equals(uri.getHost())) return null;
            return serveAsset(uri.getPath());
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (uri == null) return false;
            if (APP_HOST.equals(uri.getHost())) return false;
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (Exception ignored) {
                // no app can open this link
            }
            return true;
        }
    }

    /* ---------- File picker (gallery, videos, music), microphone, back ---------- */

    private class AppChrome extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (fileCallback != null) {
                try {
                    fileCallback.onReceiveValue(null);
                } catch (Exception ignored) {
                    // old callback already gone
                }
            }
            fileCallback = callback;
            Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            HashSet<String> mimes = new HashSet<>();
            if (params != null && params.getAcceptTypes() != null) {
                for (String raw : params.getAcceptTypes()) {
                    if (raw == null) continue;
                    String a = raw.trim().toLowerCase(Locale.ROOT);
                    if (a.isEmpty()) continue;
                    if (a.startsWith(".")) {
                        String m = MimeTypeMap.getSingleton().getMimeTypeFromExtension(a.substring(1));
                        if (m != null) mimes.add(m);
                    } else if (a.contains("/")) {
                        mimes.add(a);
                    }
                }
            }
            boolean multiple = params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;
            if (multiple) intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            if (mimes.isEmpty() || mimes.contains("*/*")) {
                intent.setType("*/*");
            } else {
                intent.setType("*/*");
                intent.putExtra(Intent.EXTRA_MIME_TYPES, mimes.toArray(new String[0]));
            }
            try {
                startActivityForResult(intent, REQ_FILE);
            } catch (Exception e) {
                fileCallback = null;
                Toast.makeText(MainActivity.this, "No app found to pick files.", Toast.LENGTH_LONG).show();
                return false;
            }
            return true;
        }

        @Override
        public void onPermissionRequest(final PermissionRequest request) {
            boolean wantsAudio = false;
            for (String res : request.getResources()) {
                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) wantsAudio = true;
            }
            if (wantsAudio) {
                if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                } else {
                    pendingPermission = request;
                    requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO}, REQ_MIC);
                }
            } else {
                request.deny();
            }
        }

        @Override
        public void onPermissionRequestCanceled(PermissionRequest request) {
            if (pendingPermission == request) pendingPermission = null;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE) {
            if (fileCallback != null) {
                Uri[] results = null;
                if (resultCode == RESULT_OK && data != null) {
                    ClipData clip = data.getClipData();
                    if (clip != null && clip.getItemCount() > 0) {
                        results = new Uri[clip.getItemCount()];
                        for (int i = 0; i < clip.getItemCount(); i++) {
                            results[i] = clip.getItemAt(i).getUri();
                        }
                    } else if (data.getData() != null) {
                        results = new Uri[]{data.getData()};
                    }
                }
                fileCallback.onReceiveValue(results);
                fileCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode == REQ_MIC && pendingPermission != null) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                pendingPermission.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
            } else {
                pendingPermission.deny();
            }
            pendingPermission = null;
            return;
        }
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    }

    /* ---------- Saving exported videos to the phone ---------- */

    private class Bridge {
        private OutputStream out;
        private Uri pendingUri;
        private String pendingName = "dionstudios-export.mp4";
        private long bytes = 0;

        @JavascriptInterface
        public String appVersion() {
            return "2.0.0";
        }

        private String safeName(String name) {
            if (name == null || name.trim().isEmpty()) return "dionstudios-export.mp4";
            String n = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
            if (n.isEmpty()) n = "dionstudios-export.mp4";
            return n;
        }

        private void closeQuietly() {
            if (out != null) {
                try {
                    out.flush();
                } catch (Exception ignored) {
                }
                try {
                    out.close();
                } catch (Exception ignored) {
                }
                out = null;
            }
        }

        @JavascriptInterface
        public synchronized String beginSave(String name, String mime) {
            try {
                closeQuietly();
                pendingUri = null;
                bytes = 0;
                pendingName = safeName(name);
                if (mime == null || mime.trim().isEmpty()) mime = "video/mp4";
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver cr = getContentResolver();
                    boolean video = mime.startsWith("video/");
                    ContentValues cv = new ContentValues();
                    cv.put(MediaStore.MediaColumns.DISPLAY_NAME, pendingName);
                    cv.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                    cv.put(MediaStore.MediaColumns.RELATIVE_PATH, (video ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_DOWNLOADS) + "/DionStudios");
                    cv.put(MediaStore.MediaColumns.IS_PENDING, 1);
                    Uri collection = video
                            ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                            : MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
                    pendingUri = cr.insert(collection, cv);
                    if (pendingUri == null) return "ERR:The phone could not create the file.";
                    out = cr.openOutputStream(pendingUri);
                } else {
                    File dir = getExternalFilesDir(Environment.DIRECTORY_MOVIES);
                    if (dir == null) return "ERR:No storage is available.";
                    if (!dir.exists()) dir.mkdirs();
                    out = new FileOutputStream(new File(dir, pendingName));
                }
                if (out == null) {
                    if (pendingUri != null) {
                        try {
                            getContentResolver().delete(pendingUri, null, null);
                        } catch (Exception ignored) {
                        }
                        pendingUri = null;
                    }
                    return "ERR:The phone could not open the file for saving.";
                }
                return "OK";
            } catch (Exception e) {
                return "ERR:" + (e.getMessage() == null ? "Could not create the file." : e.getMessage());
            }
        }

        @JavascriptInterface
        public synchronized boolean writeChunk(String base64) {
            if (out == null) return false;
            try {
                byte[] data = Base64.decode(base64 == null ? "" : base64, Base64.DEFAULT);
                out.write(data);
                bytes += data.length;
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public synchronized String endSave() {
            if (out == null) return "ERR:No file was open.";
            try {
                closeQuietly();
                if (pendingUri != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues cv = new ContentValues();
                    cv.put(MediaStore.MediaColumns.IS_PENDING, 0);
                    getContentResolver().update(pendingUri, cv, null, null);
                    pendingUri = null;
                }
                final String message = "Saved to Movies/DionStudios/" + pendingName;
                runOnUiThread(() -> Toast.makeText(MainActivity.this, "Video saved to Movies/DionStudios", Toast.LENGTH_LONG).show());
                return message;
            } catch (Exception e) {
                return "ERR:" + (e.getMessage() == null ? "Could not finish saving." : e.getMessage());
            }
        }
    }
}
