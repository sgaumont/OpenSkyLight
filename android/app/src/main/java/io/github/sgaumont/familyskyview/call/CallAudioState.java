package io.github.sgaumont.familyskyview.call;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.media.AudioPlaybackConfiguration;
import android.media.AudioRecordingConfiguration;
import android.media.MediaRecorder;
import android.media.audiofx.AcousticEchoCanceler;
import android.media.audiofx.AudioEffect;
import android.os.Build;
import android.webkit.WebView;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * How Android runs a call's sound right now (v0.8.218), for the call-quality report's `device`
 * (src/shared/calls.ts PhoneAudio). The WebView decides it all: with a built-in echo canceller
 * on offer it opens the mic as VOICE_COMMUNICATION with that canceller attached and switches to
 * IN_COMMUNICATION mode, and only sound it starts after that plays as voice. Read-only.
 */
final class CallAudioState {
    private CallAudioState() {
    }

    static JSObject read(Context ctx) {
        JSObject o = new JSObject();
        o.put("model", clip((Build.MANUFACTURER + " " + Build.MODEL).trim(), 80));
        o.put("sdk", Build.VERSION.SDK_INT);
        String webview = "";
        try {
            PackageInfo p = WebView.getCurrentWebViewPackage();
            if (p != null && p.versionName != null) webview = p.versionName;
        } catch (RuntimeException ignored) {
            // no WebView package info
        }
        o.put("webview", clip(webview, 40));
        boolean aec = false;
        try {
            aec = AcousticEchoCanceler.isAvailable();
        } catch (RuntimeException ignored) {
            // effects service unavailable
        }
        o.put("aecAvailable", aec);

        String mode = "";
        String route = "";
        boolean speaker = false;
        JSArray mics = new JSArray();
        JSArray players = new JSArray();
        AudioManager am = ctx.getSystemService(AudioManager.class);
        if (am != null) {
            mode = modeName(am.getMode());
            speaker = am.isSpeakerphoneOn();
            if (Build.VERSION.SDK_INT >= 31) {
                AudioDeviceInfo d = am.getCommunicationDevice();
                if (d != null) route = deviceName(d.getType());
            }
            try {
                for (AudioRecordingConfiguration r : am.getActiveRecordingConfigurations()) {
                    if (mics.length() >= 4) break;
                    JSObject m = new JSObject();
                    m.put("source", sourceName(r.getClientAudioSource()));
                    Set<String> fx = new LinkedHashSet<>();
                    boolean silenced = false;
                    if (Build.VERSION.SDK_INT >= 29) {
                        silenced = r.isClientSilenced();
                        addEffects(fx, r.getClientEffects());
                        addEffects(fx, r.getEffects());
                    }
                    JSArray effects = new JSArray();
                    for (String e : fx) {
                        if (effects.length() >= 8) break;
                        effects.put(clip(e, 60));
                    }
                    m.put("effects", effects);
                    m.put("silenced", silenced);
                    mics.put(m);
                }
            } catch (RuntimeException ignored) {
                // not available on this phone
            }
            try {
                // what's playing, as usages with a count ("MEDIA×2")
                Map<String, Integer> usages = new LinkedHashMap<>();
                for (AudioPlaybackConfiguration p : am.getActivePlaybackConfigurations()) {
                    AudioAttributes a = p.getAudioAttributes();
                    String u = usageName(a.getUsage());
                    Integer n = usages.get(u);
                    usages.put(u, n == null ? 1 : n + 1);
                }
                for (Map.Entry<String, Integer> e : usages.entrySet()) {
                    if (players.length() >= 12) break;
                    players.put(e.getValue() > 1 ? e.getKey() + "×" + e.getValue() : e.getKey());
                }
            } catch (RuntimeException ignored) {
                // not available on this phone
            }
        }
        o.put("mode", mode);
        o.put("route", route);
        o.put("speakerphone", speaker);
        o.put("mics", mics);
        o.put("players", players);
        return o;
    }

    private static void addEffects(Set<String> into, List<AudioEffect.Descriptor> fx) {
        if (fx == null) return;
        for (AudioEffect.Descriptor d : fx) {
            if (d == null) continue;
            if (AudioEffect.EFFECT_TYPE_AEC.equals(d.type)) into.add("AEC" + (d.name != null ? " (" + d.name + ")" : ""));
            else if (AudioEffect.EFFECT_TYPE_NS.equals(d.type)) into.add("NS");
            else if (AudioEffect.EFFECT_TYPE_AGC.equals(d.type)) into.add("AGC");
            else if (d.name != null) into.add(d.name);
        }
    }

    private static String clip(String s, int max) {
        return s.length() <= max ? s : s.substring(0, max);
    }

    private static String modeName(int m) {
        switch (m) {
            case AudioManager.MODE_NORMAL: return "NORMAL";
            case AudioManager.MODE_RINGTONE: return "RINGTONE";
            case AudioManager.MODE_IN_CALL: return "IN_CALL";
            case AudioManager.MODE_IN_COMMUNICATION: return "IN_COMMUNICATION";
            case 4: return "CALL_SCREENING";
            case 5: return "CALL_REDIRECT";
            case 6: return "COMMUNICATION_REDIRECT";
            default: return "MODE_" + m;
        }
    }

    private static String sourceName(int s) {
        switch (s) {
            case MediaRecorder.AudioSource.DEFAULT: return "DEFAULT";
            case MediaRecorder.AudioSource.MIC: return "MIC";
            case MediaRecorder.AudioSource.CAMCORDER: return "CAMCORDER";
            case MediaRecorder.AudioSource.VOICE_RECOGNITION: return "VOICE_RECOGNITION";
            case MediaRecorder.AudioSource.VOICE_COMMUNICATION: return "VOICE_COMMUNICATION";
            case MediaRecorder.AudioSource.UNPROCESSED: return "UNPROCESSED";
            case 10: return "VOICE_PERFORMANCE";
            default: return "SOURCE_" + s;
        }
    }

    private static String usageName(int u) {
        switch (u) {
            case AudioAttributes.USAGE_MEDIA: return "MEDIA";
            case AudioAttributes.USAGE_VOICE_COMMUNICATION: return "VOICE_COMMUNICATION";
            case AudioAttributes.USAGE_VOICE_COMMUNICATION_SIGNALLING: return "VOICE_SIGNALLING";
            case AudioAttributes.USAGE_ALARM: return "ALARM";
            case AudioAttributes.USAGE_NOTIFICATION: return "NOTIFICATION";
            case AudioAttributes.USAGE_NOTIFICATION_RINGTONE: return "RINGTONE";
            case AudioAttributes.USAGE_ASSISTANCE_SONIFICATION: return "SONIFICATION";
            case AudioAttributes.USAGE_GAME: return "GAME";
            case AudioAttributes.USAGE_UNKNOWN: return "UNKNOWN";
            default: return "USAGE_" + u;
        }
    }

    private static String deviceName(int t) {
        switch (t) {
            case AudioDeviceInfo.TYPE_BUILTIN_EARPIECE: return "EARPIECE";
            case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER: return "SPEAKER";
            case AudioDeviceInfo.TYPE_WIRED_HEADSET:
            case AudioDeviceInfo.TYPE_WIRED_HEADPHONES: return "WIRED";
            case AudioDeviceInfo.TYPE_BLUETOOTH_SCO: return "BLUETOOTH";
            case AudioDeviceInfo.TYPE_USB_HEADSET: return "USB";
            case 26: return "BLUETOOTH_LE";
            default: return "TYPE_" + t;
        }
    }
}
