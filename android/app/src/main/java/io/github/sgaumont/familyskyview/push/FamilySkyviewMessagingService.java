package io.github.sgaumont.familyskyview.push;

import androidx.annotation.NonNull;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

import io.github.sgaumont.familyskyview.call.CallService;

/**
 * Receives the kiosk's FCM messages. They are data-only (no "notification" block), so this runs
 * whether the app is open, in the background or closed, and we build the notification ourselves.
 * kind=call (v0.8.215): the tablet is calling (action=ring) or gave up (action=cancel); the caller's
 * name is "caller" (FCM keeps "from" for the sender id).
 */
public class FamilySkyviewMessagingService extends FirebaseMessagingService {
    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        Map<String, String> data = message.getData();
        if (data.isEmpty()) return;
        if ("call".equals(data.get("kind"))) {
            String id = data.get("id");
            if (id == null) return;
            if ("ring".equals(data.get("action"))) {
                CallService.send(this, CallService.ACTION_RING, id, data.get("caller"), false, "1".equals(data.get("video")));
            } else if ("cancel".equals(data.get("action"))) {
                CallService.send(this, CallService.ACTION_STOP_RING, id, data.get("caller"), true);
            }
            return;
        }
        if (!data.containsKey("title")) return;
        PushNotifier.show(this, data);
    }

    /** Firebase rotated this phone's token: remember it and tell the web UI so it re-subscribes. */
    @Override
    public void onNewToken(@NonNull String token) {
        PushTokens.remember(this, token);
        FamilySkyviewPushPlugin.emitToken(token);
    }
}
