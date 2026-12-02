package io.github.sgaumont.familyskyview.call;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;
import androidx.core.app.ServiceCompat;

import io.github.sgaumont.familyskyview.MainActivity;

/**
 * Voice calls on the phone (v0.8.215), one foreground service with two jobs:
 *
 *  RING    an incoming call ("Home is calling") while the app is closed or in the background: a call-style notification
 *          (Answer / Decline, full screen over the lock screen) and the ringtone every 3 s with a
 *          buzz, for up to 30 s (the user's rule; the tablet gives up then too). Started from the
 *          high-priority FCM message, which is allowed to start a phone-call service.
 *  ONGOING a call in progress: an ongoing notification with Hang up, a wake lock, and the microphone
 *          kept working with the screen off or the app in the background. Started from the app
 *          when a call connects (the app is on screen then, as a microphone service needs).
 *          v0.8.217: also a low-latency Wi-Fi lock, so the phone's Wi-Fi power saving doesn't hold
 *          the call's packets back and hand them over in bursts (heard as short crackles).
 */
public class CallService extends Service {
    public static final String ACTION_RING = "io.github.sgaumont.familyskyview.call.RING";
    public static final String ACTION_STOP_RING = "io.github.sgaumont.familyskyview.call.STOP_RING";
    public static final String ACTION_ONGOING = "io.github.sgaumont.familyskyview.call.ONGOING";
    public static final String ACTION_END = "io.github.sgaumont.familyskyview.call.END";

    public static final String EXTRA_ID = "call_id";
    public static final String EXTRA_FROM = "call_from";
    /** stop ringing because the caller gave up: leave a "Missed call" notification */
    public static final String EXTRA_MISSED = "call_missed";
    /** a video call (v0.8.216): "Home is video calling…" */
    public static final String EXTRA_VIDEO = "call_video";

    static final String CHANNEL_INCOMING = "calls_incoming";
    static final String CHANNEL_ONGOING = "calls_ongoing";
    static final String CHANNEL_MISSED = "calls_missed";
    static final int NOTIF_CALL = 0x0ca11;
    static final int NOTIF_MISSED = 0x0ca12;

    /** the tablet, as the phone calls it (the user's choice) */
    static final String CALLER = "Home";
    static final long RING_EVERY_MS = 3_000;
    static final long RING_FOR_MS = 30_000;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private Ringtone ringtone;
    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private String ringingId;
    private String ringingFrom;
    private long ringStarted;

    /** the call id that's ringing right now (or null) */
    static volatile String currentRingId;
    /** ids the open app already shows: a late FCM ring for them is ignored */
    static final java.util.Set<String> handled = java.util.Collections.synchronizedSet(new java.util.HashSet<>());

    public static void ensureChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm == null) return;
        // the service plays the ring itself (every 3 s), so the channel makes no sound of its own
        NotificationChannel incoming = new NotificationChannel(CHANNEL_INCOMING, "Incoming calls", NotificationManager.IMPORTANCE_HIGH);
        incoming.setDescription("A call from the tablet");
        incoming.setSound(null, null);
        incoming.enableVibration(false);
        incoming.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(incoming);
        NotificationChannel ongoing = new NotificationChannel(CHANNEL_ONGOING, "Call in progress", NotificationManager.IMPORTANCE_LOW);
        ongoing.setDescription("Keeps a call going with the screen off");
        ongoing.setSound(null, null);
        nm.createNotificationChannel(ongoing);
        NotificationChannel missed = new NotificationChannel(CHANNEL_MISSED, "Missed calls", NotificationManager.IMPORTANCE_DEFAULT);
        missed.setSound(null, null);
        nm.createNotificationChannel(missed);
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        ensureChannels(this);
        String action = intent == null ? null : intent.getAction();
        String id = intent == null ? null : intent.getStringExtra(EXTRA_ID);
        String from = intent == null ? null : intent.getStringExtra(EXTRA_FROM);
        if (from == null || from.isEmpty()) from = CALLER;
        if (ACTION_RING.equals(action) && id != null) {
            if (handled.contains(id) || id.equals(ringingId)) {
                // started with startForegroundService: it must go foreground before it may stop
                if (ringingId == null && wakeLock == null) {
                    goForeground(incomingNotification(this, id, from, false), phoneCallType());
                    finish();
                }
                return START_NOT_STICKY;
            }
            startRinging(id, from, intent.getBooleanExtra(EXTRA_VIDEO, false));
        } else if (ACTION_STOP_RING.equals(action)) {
            if (id == null || id.equals(ringingId)) {
                boolean missed = intent.getBooleanExtra(EXTRA_MISSED, false);
                String who = ringingFrom;
                stopRinging();
                if (missed && who != null) showMissed(this, who);
            } else if (intent.getBooleanExtra(EXTRA_MISSED, false) && ringingId == null && wakeLock == null && !handled.contains(id)) {
                // the tablet gave up before this phone's ring ever started (a late FCM): still a missed call
                String fromTablet = intent.getStringExtra(EXTRA_FROM);
                showMissed(this, fromTablet == null || fromTablet.isEmpty() ? CALLER : fromTablet);
            }
            if (ringingId == null && wakeLock == null) finish();
        } else if (ACTION_ONGOING.equals(action)) {
            // answered: a late Firebase ring for this call must not ring again (v0.8.220)
            if (id != null) handled.add(id);
            stopRinging();
            startOngoing(from, id);
        } else if (ACTION_END.equals(action)) {
            stopRinging();
            finish();
        } else if (ringingId == null && wakeLock == null) {
            finish();
        }
        return START_NOT_STICKY;
    }

    private static int phoneCallType() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL : 0;
    }

    private boolean goForeground(Notification n, int type) {
        try {
            ServiceCompat.startForeground(this, NOTIF_CALL, n, type);
            return true;
        } catch (RuntimeException e) {
            return false;
        }
    }

    // ── ringing ────────────────────────────────────────────────────────────────

    private void startRinging(String id, String from, boolean video) {
        stopRinging();
        ringingId = id;
        ringingFrom = from;
        currentRingId = id;
        ringStarted = System.currentTimeMillis();
        Notification n = incomingNotification(this, id, from, video);
        try {
            ServiceCompat.startForeground(this, NOTIF_CALL, n, Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL : 0);
        } catch (RuntimeException e) {
            // not allowed to start a foreground service right now: the notification alone still rings once
            NotificationManagerCompat nm = NotificationManagerCompat.from(this);
            try {
                nm.notify(NOTIF_CALL, n);
            } catch (SecurityException ignored) {
                // notifications are off for the app
            }
        }
        ringOnce();
    }

    private final Runnable ringTick = new Runnable() {
        @Override
        public void run() {
            if (ringingId == null) return;
            if (System.currentTimeMillis() - ringStarted >= RING_FOR_MS) {
                String who = ringingFrom;
                stopRinging();
                showMissed(CallService.this, who);
                if (wakeLock == null) finish();
                return;
            }
            ringOnce();
        }
    };

    private void ringOnce() {
        try {
            if (ringtone == null) {
                ringtone = RingtoneManager.getRingtone(this, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE));
                if (ringtone != null) {
                    ringtone.setAudioAttributes(new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build());
                }
            }
            if (ringtone != null) {
                ringtone.stop();
                ringtone.play();
                // a short burst of the ringtone each time, not the whole tune
                handler.postDelayed(() -> {
                    if (ringtone != null) ringtone.stop();
                }, 2_000);
            }
        } catch (RuntimeException ignored) {
            // no ringtone available: the buzz and the screen still show it
        }
        Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
        if (v != null && v.hasVibrator()) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) v.vibrate(VibrationEffect.createWaveform(new long[] { 0, 400, 200, 400 }, -1));
            else v.vibrate(new long[] { 0, 400, 200, 400 }, -1);
        }
        handler.postDelayed(ringTick, RING_EVERY_MS);
    }

    private void stopRinging() {
        handler.removeCallbacks(ringTick);
        if (ringtone != null) {
            try {
                ringtone.stop();
            } catch (RuntimeException ignored) {
                // already stopped
            }
        }
        Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
        if (v != null) v.cancel();
        if (ringingId != null) NotificationManagerCompat.from(this).cancel(NOTIF_CALL);
        ringingId = null;
        ringingFrom = null;
        currentRingId = null;
    }

    static Notification incomingNotification(Context ctx, String id, String from, boolean video) {
        Person caller = new Person.Builder().setName(from).setImportant(true).build();
        PendingIntent answer = PendingIntent.getActivity(ctx, 1, MainActivity.callIntent(ctx, id, true),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent show = PendingIntent.getActivity(ctx, 2, MainActivity.callIntent(ctx, id, false),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Intent declineI = new Intent(ctx, CallActionReceiver.class).setAction(CallActionReceiver.ACTION_DECLINE).putExtra(EXTRA_ID, id);
        PendingIntent decline = PendingIntent.getBroadcast(ctx, 3, declineI, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(ctx, CHANNEL_INCOMING)
                .setSmallIcon(smallIcon(ctx))
                .setContentTitle(from)
                .setContentText(from + (video ? " is video calling…" : " is calling…"))
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setAutoCancel(false)
                .setContentIntent(show)
                // over the lock screen / a sleeping phone: the app's own call screen
                .setFullScreenIntent(show, true)
                .setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, decline, answer).setIsVideo(video))
                .setTimeoutAfter(RING_FOR_MS + 2_000)
                .build();
    }

    static void showMissed(Context ctx, String from) {
        ensureChannels(ctx);
        PendingIntent open = PendingIntent.getActivity(ctx, 4, new Intent(ctx, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new NotificationCompat.Builder(ctx, CHANNEL_MISSED)
                .setSmallIcon(smallIcon(ctx))
                .setContentTitle("Missed call")
                .setContentText("From " + from)
                .setCategory(NotificationCompat.CATEGORY_MISSED_CALL)
                .setContentIntent(open)
                .setAutoCancel(true)
                .build();
        try {
            NotificationManagerCompat.from(ctx).notify(NOTIF_MISSED, n);
        } catch (SecurityException ignored) {
            // notifications are off for the app
        }
    }

    // ── a call in progress ─────────────────────────────────────────────────────

    private void startOngoing(String from, @Nullable String id) {
        Person other = new Person.Builder().setName(from).setImportant(true).build();
        Intent hangI = new Intent(this, CallActionReceiver.class).setAction(CallActionReceiver.ACTION_HANGUP);
        if (id != null) hangI.putExtra(EXTRA_ID, id);
        PendingIntent hangUp = PendingIntent.getBroadcast(this, 5, hangI, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PendingIntent open = PendingIntent.getActivity(this, 6, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new NotificationCompat.Builder(this, CHANNEL_ONGOING)
                .setSmallIcon(smallIcon(this))
                .setContentTitle(from)
                .setContentText("Call in progress")
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setOngoing(true)
                .setUsesChronometer(true)
                .setWhen(System.currentTimeMillis())
                .setContentIntent(open)
                .setStyle(NotificationCompat.CallStyle.forOngoingCall(other, hangUp))
                .build();
        int type = 0;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            type = ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL | ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            type = ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL;
        }
        try {
            ServiceCompat.startForeground(this, NOTIF_CALL, n, type);
        } catch (RuntimeException e) {
            // the microphone type needs the app on screen; fall back to a phone-call service
            try {
                ServiceCompat.startForeground(this, NOTIF_CALL, n, Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL : 0);
            } catch (RuntimeException ignored) {
                return;
            }
        }
        if (wakeLock == null) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "FamilySkyview:call");
                // a call can't outlast 4 hours of a held CPU
                wakeLock.acquire(4L * 60 * 60 * 1000);
            }
        }
        holdWifi();
    }

    /**
     * Wi-Fi without power saving for the call (v0.8.217). Low-latency mode (Android 10+) works while
     * the app is on screen, as a video call is; older phones get the high-performance lock.
     */
    @SuppressWarnings("deprecation")
    private void holdWifi() {
        if (wifiLock != null) return;
        try {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm == null) return;
            int mode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
            WifiManager.WifiLock lock = wm.createWifiLock(mode, "FamilySkyview:call");
            lock.setReferenceCounted(false);
            lock.acquire();
            wifiLock = lock;
        } catch (RuntimeException ignored) {
            // no Wi-Fi lock: the call still works, with the phone's usual power saving
        }
    }

    private void finish() {
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        wakeLock = null;
        if (wifiLock != null && wifiLock.isHeld()) wifiLock.release();
        wifiLock = null;
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        NotificationManagerCompat.from(this).cancel(NOTIF_CALL);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        stopRinging();
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        wakeLock = null;
        if (wifiLock != null && wifiLock.isHeld()) wifiLock.release();
        wifiLock = null;
        super.onDestroy();
    }

    static int smallIcon(Context ctx) {
        int id = ctx.getResources().getIdentifier("ic_stat_family_skyview", "drawable", ctx.getPackageName());
        return id != 0 ? id : ctx.getApplicationInfo().icon;
    }

    /**
     * Start the service with an action (from the FCM service, the plugin or a receiver). False when
     * Android refused: an app in the background may only start it right after a high-priority FCM
     * message (every ring from the tablet is one). A refused ring still shows the call notification
     * (Answer / Decline, full screen over the lock screen), just without the 3-second ring loop.
     */
    public static boolean send(Context ctx, String action, @Nullable String id, @Nullable String from, boolean missed) {
        return send(ctx, action, id, from, missed, false);
    }

    public static boolean send(Context ctx, String action, @Nullable String id, @Nullable String from, boolean missed, boolean video) {
        Intent i = new Intent(ctx, CallService.class).setAction(action);
        i.putExtra(EXTRA_VIDEO, video);
        if (id != null) i.putExtra(EXTRA_ID, id);
        if (from != null) i.putExtra(EXTRA_FROM, from);
        i.putExtra(EXTRA_MISSED, missed);
        try {
            if (ACTION_RING.equals(action) || ACTION_ONGOING.equals(action)) androidx.core.content.ContextCompat.startForegroundService(ctx, i);
            else ctx.startService(i);
            return true;
        } catch (RuntimeException refused) {
            if (ACTION_RING.equals(action) && id != null && !handled.contains(id)) {
                ensureChannels(ctx);
                try {
                    NotificationManagerCompat.from(ctx).notify(NOTIF_CALL, incomingNotification(ctx, id, from == null || from.isEmpty() ? CALLER : from, video));
                } catch (SecurityException ignored) {
                    // notifications are off for the app
                }
            } else if (ACTION_STOP_RING.equals(action) || ACTION_END.equals(action)) {
                // no service to stop: just the notification a refused ring left
                NotificationManagerCompat.from(ctx).cancel(NOTIF_CALL);
                if (missed && id != null) showMissed(ctx, from == null || from.isEmpty() ? CALLER : from);
            }
            return false;
        }
    }
}
