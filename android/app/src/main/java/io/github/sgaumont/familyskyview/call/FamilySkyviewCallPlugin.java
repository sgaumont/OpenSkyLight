package io.github.sgaumont.familyskyview.call;

import android.app.NotificationManager;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.lang.ref.WeakReference;

import io.github.sgaumont.familyskyview.MainActivity;

/**
 * The web call logic's bridge to the native call service (registerPlugin('FamilySkyviewCall')).
 *
 * Methods:
 *   ring({ id, from, video })  ring natively (the app got the invite while hidden)
 *   handled({ id })        the app shows this call on screen: stop / don't start the native ring
 *   ongoing({ id, from })  the call connected: the "call in progress" service (screen-off calls)
 *   end()                  the call is over: stop everything, the app stops showing over the lock screen
 *   fullScreenAllowed() → { allowed }   Android 14+: may the incoming call cover the lock screen?
 *   openFullScreenSettings()            the system page to allow it
 *   audioState() → PhoneAudio           how Android runs the call's sound (call-quality report)
 * Events:
 *   'callAction' { action: 'answer'|'show'|'decline'|'hangup', id }   from the notification / its screen;
 *                kept until a listener takes it, so a cold start (app opened by Answer) still gets it
 */
@CapacitorPlugin(name = "FamilySkyviewCall")
public class FamilySkyviewCallPlugin extends Plugin {
    private static WeakReference<FamilySkyviewCallPlugin> live = new WeakReference<>(null);

    @Override
    public void load() {
        live = new WeakReference<>(this);
        CallService.ensureChannels(getContext());
        if (getActivity() != null) take(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        take(intent);
    }

    @Override
    protected void handleOnDestroy() {
        if (live.get() == this) live.clear();
        super.handleOnDestroy();
    }

    /** Answer / the full-screen call screen opened the app: tell the web side (once). */
    private void take(Intent intent) {
        if (intent == null) return;
        String id = intent.getStringExtra(MainActivity.EXTRA_CALL_ID);
        if (id == null) return;
        boolean answer = intent.getBooleanExtra(MainActivity.EXTRA_CALL_ANSWER, false);
        intent.removeExtra(MainActivity.EXTRA_CALL_ID);
        intent.removeExtra(MainActivity.EXTRA_CALL_ANSWER);
        // the app is showing the call now: the native ring stops
        CallService.handled.add(id);
        CallService.send(getContext(), CallService.ACTION_STOP_RING, id, null, false);
        JSObject o = new JSObject();
        o.put("action", answer ? "answer" : "show");
        o.put("id", id);
        notifyListeners("callAction", o, true);
    }

    /** A notification button, when the app is running: true if the web side got it. */
    static boolean emitAction(String action, String id) {
        FamilySkyviewCallPlugin p = live.get();
        if (p == null || p.getBridge() == null) return false;
        JSObject o = new JSObject();
        o.put("action", action);
        o.put("id", id);
        p.notifyListeners("callAction", o, true);
        return true;
    }

    /** resolves { ringing }: false when Android wouldn't start the ring service (the app rings itself then) */
    @PluginMethod
    public void ring(PluginCall call) {
        boolean ringing = CallService.send(getContext(), CallService.ACTION_RING, call.getString("id"), call.getString("from", CallService.CALLER), false,
                Boolean.TRUE.equals(call.getBoolean("video", false)));
        JSObject o = new JSObject();
        o.put("ringing", ringing);
        call.resolve(o);
    }

    @PluginMethod
    public void handled(PluginCall call) {
        String id = call.getString("id");
        if (id != null) {
            CallService.handled.add(id);
            CallService.send(getContext(), CallService.ACTION_STOP_RING, id, null, false);
        }
        call.resolve();
    }

    @PluginMethod
    public void ongoing(PluginCall call) {
        CallService.send(getContext(), CallService.ACTION_ONGOING, call.getString("id"), call.getString("from", CallService.CALLER), false);
        call.resolve();
    }

    @PluginMethod
    public void end(PluginCall call) {
        CallService.send(getContext(), CallService.ACTION_END, null, null, false);
        if (getActivity() instanceof MainActivity) {
            getActivity().runOnUiThread(() -> ((MainActivity) getActivity()).showOverLockScreen(false));
        }
        call.resolve();
    }

    @PluginMethod
    public void fullScreenAllowed(PluginCall call) {
        boolean allowed = true;
        if (Build.VERSION.SDK_INT >= 34) {
            NotificationManager nm = getContext().getSystemService(NotificationManager.class);
            allowed = nm == null || nm.canUseFullScreenIntent();
        }
        JSObject o = new JSObject();
        o.put("allowed", allowed);
        call.resolve(o);
    }

    /** How Android runs the call's sound right now (v0.8.218): see CallAudioState. */
    @PluginMethod
    public void audioState(PluginCall call) {
        call.resolve(CallAudioState.read(getContext()));
    }

    @PluginMethod
    public void openFullScreenSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 34) {
            Intent i = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + getContext().getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                getContext().startActivity(i);
            } catch (RuntimeException e) {
                call.reject("Couldn't open the settings page");
                return;
            }
        }
        call.resolve();
    }
}
