package io.github.yinonkstarkey.intervaltimer;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.app.Instrumentation;
import android.content.Context;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.AudioTimestamp;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Runs a real session behind a locked screen while a stand-in "music player" holds audio focus. */
@RunWith(AndroidJUnit4.class)
public class TimerSessionTest {

    private static final double INTERVAL = 5;
    private static final int BEEPS = 6;

    private final Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
    private final Context context = instrumentation.getTargetContext();

    /** Every 5 s: a tick one second before the beep, as buildPlan would give it. */
    private static JSONObject plan() throws Exception {
        JSONArray windows = new JSONArray();
        for (int i = 1; i <= BEEPS; i++) {
            double t = i * INTERVAL;
            windows.put(new JSONObject()
                .put("from", t - 1.5).put("to", t + 0.5)
                .put("sounds", new JSONArray()
                    .put(new JSONObject().put("t", t - 1).put("beep", false))
                    .put(new JSONObject().put("t", t).put("beep", true))));
        }
        return new JSONObject().put("end", BEEPS * INTERVAL + 0.6).put("windows", windows);
    }

    private void onMain(ThrowingRunnable action) {
        instrumentation.runOnMainSync(() -> {
            try {
                action.run();
            } catch (Exception e) {
                throw new AssertionError(e);
            }
        });
    }

    private interface ThrowingRunnable {
        void run() throws Exception;
    }

    private void press(String key) throws Exception {
        instrumentation.getUiAutomation().executeShellCommand("input keyevent " + key).close();
        SystemClock.sleep(1000);
    }

    @After
    public void cleanUp() throws Exception {
        TimerSession.probe = null;
        onMain(TimerService::stop);
        press("KEYCODE_WAKEUP");
    }

    @Test
    public void beepsOnTimeAndDucksWhileLocked() throws Exception {
        AudioManager audio = context.getSystemService(AudioManager.class);
        List<String> focus = Collections.synchronizedList(new ArrayList<>());
        List<Double> errors = Collections.synchronizedList(new ArrayList<>());
        HandlerThread music = new HandlerThread("music");
        music.start();
        AudioFocusRequest musicFocus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setOnAudioFocusChangeListener(change -> {
                TimerSession session = TimerService.session;
                focus.add(String.format(Locale.ROOT, "%d@%.2f", change, session == null ? -1 : session.elapsed()));
            }, new Handler(music.getLooper()))
            .build();

        // When each sound is really presented, read back 0.4 s later from a fresh timestamp.
        long[] origin = new long[1];
        Handler later = new Handler(music.getLooper());
        TimerSession.probe = (t, frame, track) -> later.postDelayed(() -> {
            AudioTimestamp stamp = new AudioTimestamp();
            if (!track.getTimestamp(stamp)) return;
            double heard = stamp.nanoTime + (frame - stamp.framePosition) * 1e9 / track.getSampleRate();
            errors.add((heard - origin[0]) / 1e9 - t);
        }, 400);

        try (ActivityScenario<MainActivity> ignored = ActivityScenario.launch(MainActivity.class)) {
            // Android 15 and later grant focus only to visible apps or foreground services.
            assertEquals(AudioManager.AUDIOFOCUS_REQUEST_GRANTED, audio.requestAudioFocus(musicFocus));
            onMain(() -> {
                TimerService.start(context, plan(), "{}");
                origin[0] = System.nanoTime() - (long) (TimerService.session.elapsedForTest() * 1e9);
            });
            press("KEYCODE_SLEEP");
            assertFalse("screen should be off", context.getSystemService(PowerManager.class).isInteractive());
            SystemClock.sleep((long) ((BEEPS * INTERVAL + 1.5) * 1000));

            Log.i("TimerTest", "focus " + focus);
            Log.i("TimerTest", "errors " + errors);
            assertFalse("screen should still be off", context.getSystemService(PowerManager.class).isInteractive());
            assertEquals(TimerSession.State.DONE, TimerService.session.state());

            assertEquals("one drop and one return per beep: " + focus, 2 * BEEPS, focus.size());
            for (int i = 0; i < BEEPS; i++) {
                double beep = (i + 1) * INTERVAL;
                assertFocus(focus.get(2 * i), AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK, beep - 1.5);
                assertFocus(focus.get(2 * i + 1), AudioManager.AUDIOFOCUS_GAIN, beep + 0.5);
            }
            assertEquals("all sounds measured", 2 * BEEPS, errors.size());
            for (double error : errors) assertTrue("within 50 ms: " + errors, Math.abs(error) <= 0.05);
        } finally {
            audio.abandonAudioFocusRequest(musicFocus);
            music.quit();
        }
    }

    private static void assertFocus(String event, int change, double at) {
        String[] parts = event.split("@");
        assertEquals(event, change, Integer.parseInt(parts[0]));
        assertEquals(event, at, Double.parseDouble(parts[1]), 0.3);
    }

    @Test
    public void pauseFreezesAndStopClears() throws Exception {
        try (ActivityScenario<MainActivity> ignored = ActivityScenario.launch(MainActivity.class)) {
            onMain(() -> TimerService.start(context, plan(), "{}"));
            SystemClock.sleep(2600);
            onMain(TimerService::pause);
            double paused = TimerService.session.elapsed();
            assertEquals(2, paused, 0.3);
            SystemClock.sleep(1500);
            assertEquals(paused, TimerService.session.elapsed(), 0);
            onMain(TimerService::resume);
            SystemClock.sleep(1600);
            assertEquals(paused + 1, TimerService.session.elapsed(), 0.3);
            onMain(TimerService::stop);
            assertNull(TimerService.session);
        }
    }

    @Test
    public void startButtonReachesTheNativePlayer() throws Exception {
        try (ActivityScenario<MainActivity> app = ActivityScenario.launch(MainActivity.class)) {
            // Clicks until the page has loaded and the session exists.
            for (int i = 0; i < 40 && TimerService.session == null; i++) {
                SystemClock.sleep(500);
                app.onActivity(activity -> activity.getBridge().getWebView().evaluateJavascript(
                    "if (document.getElementById('phase').textContent === 'Ready') document.getElementById('main-button').click()",
                    null));
            }
            assertEquals(TimerSession.State.RUNNING, TimerService.session.state());
            SystemClock.sleep(2000);
            String[] phase = new String[1];
            app.onActivity(activity -> activity.getBridge().getWebView().evaluateJavascript(
                "document.getElementById('phase').textContent + '/' + document.getElementById('main-button').textContent",
                value -> phase[0] = value));
            SystemClock.sleep(500);
            assertEquals("\"Get ready/Pause\"", phase[0]);
        }
    }
}
