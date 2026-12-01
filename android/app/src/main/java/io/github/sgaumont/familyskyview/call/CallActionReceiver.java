package io.github.sgaumont.familyskyview.call;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import org.json.JSONObject;

import io.github.sgaumont.familyskyview.push.KioskClient;

/**
 * The call notifications' Decline and Hang up buttons (v0.8.215). With the app running, the app's
 * own call logic does it (so its screen and the tablet agree); with the app closed, Decline is
 * POSTed to the tablet from here.
 */
public class CallActionReceiver extends BroadcastReceiver {
    public static final String ACTION_DECLINE = "io.github.sgaumont.familyskyview.call.DECLINE";
    public static final String ACTION_HANGUP = "io.github.sgaumont.familyskyview.call.HANGUP";

    @Override
    public void onReceive(Context ctx, Intent intent) {
        String action = intent.getAction();
        String id = intent.getStringExtra(CallService.EXTRA_ID);
        if (ACTION_DECLINE.equals(action)) {
            CallService.send(ctx, CallService.ACTION_STOP_RING, id, null, false);
            if (FamilySkyviewCallPlugin.emitAction("decline", id)) return;
            if (id == null) return;
            PendingResult pending = goAsync();
            new Thread(() -> {
                try {
                    JSONObject decline = new JSONObject();
                    decline.put("t", "decline");
                    decline.put("id", id);
                    KioskClient.post(ctx, "/api/call", decline);
                } catch (Exception ignored) {
                    // the tablet gives up after 30 s anyway
                } finally {
                    pending.finish();
                }
            }).start();
        } else if (ACTION_HANGUP.equals(action)) {
            if (FamilySkyviewCallPlugin.emitAction("hangup", id)) return;
            // no app to hang up: end it here
            CallService.send(ctx, CallService.ACTION_END, id, null, false);
            if (id == null) return;
            PendingResult pending = goAsync();
            new Thread(() -> {
                try {
                    JSONObject end = new JSONObject();
                    end.put("t", "end");
                    end.put("id", id);
                    end.put("reason", "hung-up");
                    KioskClient.post(ctx, "/api/call", end);
                } catch (Exception ignored) {
                    // the tablet notices the audio stopping
                } finally {
                    pending.finish();
                }
            }).start();
        }
    }
}
