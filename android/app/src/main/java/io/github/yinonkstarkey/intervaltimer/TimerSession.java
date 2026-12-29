package io.github.yinonkstarkey.intervaltimer;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTimestamp;
import android.media.AudioTrack;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.Process;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Plays a plan from schedule.js (buildPlan). One thread writes a continuous stream,
 * silent between sounds, and places each sound at the frame that will be heard at its
 * time. Every position is derived from the session start, so errors cannot add up.
 */
class TimerSession {

    enum State { RUNNING, PAUSED, DONE }

    private static final double START_DELAY = 0.6; // time for the audio output to open
    private static final double MAX_LATE = 0.25; // later than this, a sound is dropped

    private static final class Window {
        double from;
        double to;
    }

    private static final class Sound {
        double t;
        boolean beep;
    }

    private final List<Window> windows = new ArrayList<>();
    private final List<Sound> sounds = new ArrayList<>();
    private final double end;
    private final Runnable onFinished;
    private final AudioManager audio;
    private final PowerManager.WakeLock wakeLock;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final AudioAttributes attributes = new AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build();
    private final AudioFocusRequest duck =
        new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            .setAudioAttributes(attributes)
            .build();

    private volatile State state = State.PAUSED;
    private volatile Thread thread;
    private volatile long originNs;
    private volatile double position; // where the current run began, or the last one stopped

    /** For tests: hears about each sound, with its time and its frame in the track. */
    interface Probe {
        void onSound(double t, long frame, AudioTrack track);
    }

    static volatile Probe probe;

    TimerSession(Context context, JSONObject plan, Runnable onFinished) throws JSONException {
        this.onFinished = onFinished;
        end = plan.getDouble("end");
        JSONArray list = plan.getJSONArray("windows");
        for (int i = 0; i < list.length(); i++) {
            JSONObject item = list.getJSONObject(i);
            Window window = new Window();
            window.from = item.getDouble("from");
            window.to = item.getDouble("to");
            windows.add(window);
            JSONArray items = item.getJSONArray("sounds");
            for (int j = 0; j < items.length(); j++) {
                Sound sound = new Sound();
                sound.t = items.getJSONObject(j).getDouble("t");
                sound.beep = items.getJSONObject(j).getBoolean("beep");
                sounds.add(sound);
            }
        }
        // A lead-in is the only thing that plays before zero.
        position = sounds.isEmpty() ? 0 : Math.min(0, sounds.get(0).t);
        audio = context.getSystemService(AudioManager.class);
        wakeLock = context.getSystemService(PowerManager.class)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "IntervalTimer:session");
        wakeLock.setReferenceCounted(false); // it may already have timed out when released
    }

    State state() {
        return state;
    }

    double elapsed() {
        return state == State.RUNNING ? Math.max(position, clock()) : position;
    }

    /** For tests: unlike elapsed(), not held at the start position during the start delay. */
    double elapsedForTest() {
        return clock();
    }

    private double clock() {
        return (System.nanoTime() - originNs) / 1e9;
    }

    void run() {
        if (state != State.PAUSED) return;
        originNs = System.nanoTime() + (long) ((START_DELAY - position) * 1e9);
        state = State.RUNNING;
        wakeLock.acquire((long) ((end - position + 60) * 1000));
        thread = new Thread(this::play, "timer-audio");
        thread.start();
    }

    void pause() {
        if (state != State.RUNNING) return;
        double at = elapsed();
        Thread playing = thread;
        thread = null; // tells the audio thread to finish
        try {
            playing.join(1000);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        position = at;
        state = State.PAUSED;
        wakeLock.release();
    }

    private void finish(Thread finished) {
        if (thread != finished) return; // paused at the last moment
        thread = null;
        position = end;
        state = State.DONE;
        wakeLock.release();
        onFinished.run();
    }

    private void play() {
        Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO);
        int rate = AudioTrack.getNativeOutputSampleRate(AudioManager.STREAM_MUSIC);
        short[] tick = tone(rate, 880, 0.08);
        short[] beep = tone(rate, 1320, 0.4);
        short[] chunk = new short[rate / 50];
        AudioTimestamp stamp = new AudioTimestamp();
        AudioTrack track = null;
        long written = 0;
        short[] current = null;
        int offset = 0;
        boolean ducked = false;
        int window = 0;
        int next = 0;
        while (next < sounds.size() && sounds.get(next).t < position) next++;

        try {
            while (thread == Thread.currentThread() && clock() < end) {
                if (track == null) {
                    track = open(rate);
                    written = 0;
                }

                double now = clock();
                while (window < windows.size() && windows.get(window).to <= now) window++;
                boolean wanted = window < windows.size() && windows.get(window).from <= now;
                if (wanted != ducked) {
                    // A refusal (during a call, say) is not retried: the beep still plays.
                    if (wanted) audio.requestAudioFocus(duck);
                    else audio.abandonAudioFocusRequest(duck);
                    ducked = wanted;
                }

                java.util.Arrays.fill(chunk, (short) 0);
                if (next < sounds.size()) {
                    long frame = frameAt(track, stamp, rate, originNs + (long) (sounds.get(next).t * 1e9));
                    if (frame < written - MAX_LATE * rate) {
                        next++;
                    } else if (frame < written + chunk.length) {
                        int at = (int) Math.max(0, frame - written);
                        current = sounds.get(next).beep ? beep : tick;
                        offset = -at;
                        if (probe != null) probe.onSound(sounds.get(next).t, written + at, track);
                        next++;
                    }
                }
                if (current != null) {
                    for (int i = Math.max(0, -offset); i < chunk.length && offset + i < current.length; i++) {
                        chunk[i] = current[offset + i];
                    }
                    offset += chunk.length;
                    if (offset >= current.length) current = null;
                }

                int count = track.write(chunk, 0, chunk.length);
                if (count < 0) { // the output went away, such as a Bluetooth headset
                    track.release();
                    track = null;
                    current = null;
                } else {
                    written += count;
                }
            }
        } finally {
            if (track != null) track.release();
            if (ducked) audio.abandonAudioFocusRequest(duck);
        }
        Thread self = Thread.currentThread();
        if (thread == self) main.post(() -> finish(self));
    }

    private AudioTrack open(int rate) {
        int minimum = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT);
        AudioTrack track = new AudioTrack.Builder()
            .setAudioAttributes(attributes)
            .setAudioFormat(new AudioFormat.Builder()
                .setSampleRate(rate)
                .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .build())
            .setBufferSizeInBytes(Math.max(minimum, rate / 5 * 2)) // 200 ms rides out scheduling hiccups
            .build();
        track.play();
        return track;
    }

    /** The frame that is heard at `ns`, including output latency where the device reports it. */
    private static long frameAt(AudioTrack track, AudioTimestamp stamp, int rate, long ns) {
        if (track.getTimestamp(stamp) && stamp.framePosition > 0) {
            return stamp.framePosition + Math.round((ns - stamp.nanoTime) / 1e9 * rate);
        }
        long head = track.getPlaybackHeadPosition() & 0xffffffffL;
        return head + Math.round((ns - System.nanoTime()) / 1e9 * rate);
    }

    private static short[] tone(int rate, double frequency, double seconds) {
        short[] data = new short[(int) (seconds * rate)];
        for (int i = 0; i < data.length; i++) {
            double fade = Math.min(1, Math.min(i / (0.002 * rate), (data.length - i) / (0.02 * rate))); // no clicks
            data[i] = (short) (0.8 * Short.MAX_VALUE * fade * Math.sin(2 * Math.PI * frequency * i / rate));
        }
        return data;
    }
}
