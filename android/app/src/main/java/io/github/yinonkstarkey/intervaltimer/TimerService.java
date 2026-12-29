package io.github.yinonkstarkey.intervaltimer;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.IBinder;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Keeps the process alive, and allowed to use audio focus, while a session exists.
 * It is started from the visible app: Android 17 refuses background audio otherwise.
 * Everything here runs on the main thread.
 */
public class TimerService extends Service {

    private static final String CHANNEL = "timer";
    private static final int NOTIFICATION_ID = 1;

    static TimerSession session;
    static String config;
    static Runnable onChange;
    private static TimerService instance;

    static void start(Context context, JSONObject plan, String newConfig) throws JSONException {
        TimerSession next = new TimerSession(context.getApplicationContext(), plan, TimerService::finished);
        if (session != null) session.pause();
        session = next;
        config = newConfig;
        ContextCompat.startForegroundService(context, new Intent(context, TimerService.class));
        session.run();
        changed();
    }

    static void pause() {
        if (session != null) session.pause();
        changed();
    }

    static void resume() {
        if (session != null) session.run();
        changed();
    }

    static void stop() {
        if (session != null) session.pause();
        session = null;
        config = null;
        changed();
    }

    private static void finished() {
        changed();
    }

    private static void changed() {
        if (instance != null) instance.update();
        if (onChange != null) onChange.run();
    }

    @Override
    public void onCreate() {
        instance = this;
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL, "Running timer", NotificationManager.IMPORTANCE_LOW));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        // Always first: Android ends the app if a started foreground service does not show itself.
        show();
        String action = intent == null ? null : intent.getAction();
        if ("pause".equals(action)) pause();
        else if ("resume".equals(action)) resume();
        else if ("stop".equals(action)) stop();
        else update();
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        if (session != null) session.pause();
        instance = null;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void update() {
        if (session == null || session.state() == TimerSession.State.DONE) {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
            stopSelf();
        } else {
            show();
        }
    }

    private void show() {
        boolean running = session != null && session.state() == TimerSession.State.RUNNING;
        PendingIntent open = PendingIntent.getActivity(
            this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        Notification notification = new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle(running ? "Timer running" : "Timer paused")
            .setContentIntent(open)
            .setOngoing(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(0, running ? "Pause" : "Resume", command(running ? "pause" : "resume"))
            .addAction(0, "Stop", command("stop"))
            .build();
        ServiceCompat.startForeground(
            this, NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
    }

    private PendingIntent command(String action) {
        return PendingIntent.getService(
            this, 0, new Intent(this, TimerService.class).setAction(action), PendingIntent.FLAG_IMMUTABLE);
    }
}
