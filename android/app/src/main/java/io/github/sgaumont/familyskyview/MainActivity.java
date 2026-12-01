package io.github.sgaumont.familyskyview;

import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;

import com.getcapacitor.BridgeActivity;

import io.github.sgaumont.familyskyview.call.FamilySkyviewCallPlugin;
import io.github.sgaumont.familyskyview.push.FamilySkyviewPushPlugin;
import io.github.sgaumont.familyskyview.share.FamilySkyviewSharePlugin;
import io.github.sgaumont.familyskyview.update.FamilySkyviewUpdatePlugin;

public class MainActivity extends BridgeActivity {
    public static final String EXTRA_CALL_ID = "osl_call_id";
    public static final String EXTRA_CALL_ANSWER = "osl_call_answer";

    /** open the app for an incoming call: answer = the notification's Answer button */
    public static Intent callIntent(Context ctx, String id, boolean answer) {
        return new Intent(ctx, MainActivity.class)
                .setAction(answer ? "io.github.sgaumont.familyskyview.ANSWER" : "io.github.sgaumont.familyskyview.SHOW_CALL")
                .putExtra(EXTRA_CALL_ID, id)
                .putExtra(EXTRA_CALL_ANSWER, answer)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // app-local Capacitor plugins must be registered before the bridge starts
        registerPlugin(FamilySkyviewPushPlugin.class);
        registerPlugin(FamilySkyviewUpdatePlugin.class);
        registerPlugin(FamilySkyviewSharePlugin.class);
        registerPlugin(FamilySkyviewCallPlugin.class);
        super.onCreate(savedInstanceState);
        if (isCall(getIntent())) showOverLockScreen(true);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        if (isCall(intent)) showOverLockScreen(true);
        super.onNewIntent(intent);
    }

    private static boolean isCall(Intent intent) {
        return intent != null && intent.getStringExtra(EXTRA_CALL_ID) != null;
    }

    /** a call: the app shows over the lock screen and wakes the screen; off again when it ends */
    public void showOverLockScreen(boolean on) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(on);
            setTurnScreenOn(on);
            if (on) {
                KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
                // only lifts a swipe-only lock; a PIN lock still shows the app over it
                if (km != null) km.requestDismissKeyguard(this, null);
            }
        } else if (on) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        } else {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
    }
}
