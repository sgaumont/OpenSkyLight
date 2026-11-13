package io.github.sgaumont.familyskyview.share;

import android.content.ContentResolver;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Photos shared to Family Skyview from the phone's Gallery (Share → Family Skyview), for the
 * tablet's slideshow (registerPlugin('FamilySkyviewShare') in JS).
 *
 * The shared content:// photos are copied into the app's cache (the WebView can't read another
 * app's content:// URIs), then the web UI reads them through Capacitor's file server, shrinks them
 * and sends them to the tablet like "+ Add photos" does, and deletes the copies.
 *
 * Methods:
 *   take()              → { photos: [{ path, name, mime }] } — everything shared so far, once
 *   remove({ paths })   → deletes those cached copies
 * Events: 'shared' { count } — retained until a listener is added (a share that started the app)
 */
@CapacitorPlugin(name = "FamilySkyviewShare")
public class FamilySkyviewSharePlugin extends Plugin {
    /** more than this in one share is cut off (the phone app sends them one by one) */
    private static final int MAX_PHOTOS = 50;
    private static final ExecutorService IO = Executors.newSingleThreadExecutor();

    private final List<JSObject> pending = new ArrayList<>();
    private int seq = 0;

    @Override
    public void load() {
        // a share that started the app arrives as the launch intent
        if (getActivity() != null) receive(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        // a share while the app is already running (launchMode singleTask)
        receive(intent);
    }

    private void receive(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        String type = intent.getType();
        if (type == null || !type.startsWith("image/")) return;
        final List<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(action)) {
            Uri one = stream(intent);
            if (one != null) uris.add(one);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            List<Uri> many = streams(intent);
            if (many != null) uris.addAll(many);
        } else {
            return;
        }
        // handled: a later re-creation of the activity mustn't send the same photos again
        intent.setAction(Intent.ACTION_MAIN);
        if (uris.isEmpty()) return;
        final ContentResolver resolver = getContext().getContentResolver();
        final File dir = new File(getContext().getCacheDir(), "shared");
        IO.execute(() -> {
            dir.mkdirs();
            List<JSObject> copied = new ArrayList<>();
            for (Uri uri : uris) {
                if (copied.size() >= MAX_PHOTOS) break;
                String mime = resolver.getType(uri);
                if (mime == null || !mime.startsWith("image/")) mime = "image/jpeg";
                String ext = mime.substring("image/".length()).replaceAll("[^a-z0-9]", "");
                if (ext.isEmpty()) ext = "jpg";
                File out = new File(dir, "shared-" + System.currentTimeMillis() + "-" + (seq++) + "." + ext);
                try (InputStream in = resolver.openInputStream(uri); OutputStream os = new FileOutputStream(out)) {
                    if (in == null) continue;
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
                } catch (IOException | SecurityException e) {
                    out.delete();
                    continue;
                }
                JSObject p = new JSObject();
                p.put("path", Uri.fromFile(out).toString());
                p.put("name", out.getName());
                p.put("mime", mime);
                copied.add(p);
            }
            if (copied.isEmpty()) return;
            int count;
            synchronized (pending) {
                pending.addAll(copied);
                count = pending.size();
            }
            JSObject ev = new JSObject();
            ev.put("count", count);
            notifyListeners("shared", ev, true);
        });
    }

    @SuppressWarnings("deprecation")
    private static Uri stream(Intent intent) {
        if (Build.VERSION.SDK_INT >= 33) return intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
        return intent.getParcelableExtra(Intent.EXTRA_STREAM);
    }

    @SuppressWarnings("deprecation")
    private static List<Uri> streams(Intent intent) {
        if (Build.VERSION.SDK_INT >= 33) return intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri.class);
        return intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
    }

    @PluginMethod
    public void take(PluginCall call) {
        JSArray out = new JSArray();
        synchronized (pending) {
            for (JSObject p : pending) out.put(p);
            pending.clear();
        }
        JSObject res = new JSObject();
        res.put("photos", out);
        call.resolve(res);
    }

    @PluginMethod
    public void remove(PluginCall call) {
        JSArray paths = call.getArray("paths", new JSArray());
        File dir = new File(getContext().getCacheDir(), "shared");
        for (int i = 0; i < paths.length(); i++) {
            String path = paths.optString(i, "");
            File f = new File(Uri.parse(path).getPath() == null ? "" : Uri.parse(path).getPath());
            // only ever our own cached copies
            if (dir.equals(f.getParentFile())) f.delete();
        }
        call.resolve();
    }
}
