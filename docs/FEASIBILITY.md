# Feasibility: what a web app can and cannot do

Assessed December 2026 from the browser engines' own source code and bug trackers.
Nothing here has been confirmed on a physical phone yet.

## Findings

**1. Lowering or pausing other apps' audio**

- *Android Chrome: possible, indirectly.* Chrome requests Android's "transient, may duck" audio focus
  for media elements of up to 5 seconds, and Android then lowers other apps
  ([media_content_type.cc](https://github.com/chromium/chromium/blob/main/media/base/media_content_type.cc),
  [AudioFocusDelegate.java](https://github.com/chromium/chromium/blob/main/content/public/android/java/src/org/chromium/content/browser/AudioFocusDelegate.java)).
  Web Audio is ignored for Android audio focus, so beeps alone would not lower anything
  ([media_session_impl.cc](https://github.com/chromium/chromium/blob/main/content/browser/media/session/media_session_impl.cc)).
  The app therefore loops a silent 4-second clip during each countdown.
- *iOS: not possible.* The Audio Session API has a `transient` type meant for this, but WebKit maps it
  to the plain Ambient category, which mixes and does not duck
  ([DOMAudioSession.cpp](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/Modules/audiosession/DOMAudioSession.cpp),
  [bug 264473](https://bugs.webkit.org/show_bug.cgi?id=264473)).
- *Windows and macOS: not possible.* Browsers offer pages no control over other programs' volume.

**2. Restoring it straight after the beep.** On Android, the system restores volume when the focus is
released; the app releases it about 0.1 s after the beep. Elsewhere nothing was lowered.

**3. Running with the screen locked**

- *iOS:* Web Audio is stopped in the background unless the page uses the `playback` session type
  ([AudioContext.cpp](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/Modules/webaudio/AudioContext.cpp)),
  and that type stops other apps' audio. Home-screen apps have also had audio bugs on iOS 18 and 26
  ([bug 291892](https://bugs.webkit.org/show_bug.cgi?id=291892), still open).
- *Android:* dependable background running needs a media notification, which Chrome shows only for
  a full media session. That takes full audio focus, so Spotify pauses.
- So on both systems a web app gets music *or* a locked screen, never both. The app offers each as a mode.

**4. ±50 ms accuracy.** Achievable while audio runs. Sounds are queued on the audio hardware clock up to
75 s ahead, so throttled JavaScript does not matter. Bluetooth is the exception: latency of 100 to 300 ms is
only corrected as far as the browser reports it. The early-beep offset can compensate for the rest.

## Acceptance criteria

| # | Criterion | Status |
|---|---|---|
| 1-3 | Schedules, countdown, offset, presets | Met |
| 4 | ±50 ms | Met on desktop Chromium: beeps within 11 ms, with 0.7 s page stalls, a pause and an interruption. The first lead-in tick, while audio opens, was about 170 ms late. Measured in the audio graph, not with a microphone |
| 5 | No accumulating drift | Met: every event is computed from the session start and re-checked against it |
| 6 | Music lowered only during countdowns, then restored | **Android: expected, needs a device check. iOS and desktop: not met** |
| 7 | Continues with the screen locked | **Only in "Screen locked" mode, which stops music. Needs a device check** |
| 8 | Consistent across platforms | **Not met** for audio, for the reasons above |

## Recommendation: a native shell for phones

Meeting 6 and 7 together needs native audio code. The most practical route is to wrap this same web app
with [Capacitor](https://capacitorjs.com) and replace only `engine.js` with a small native plugin.
The interface, presets and `schedule.js` stay as they are.

- **iOS:** `AVAudioSession` with `.playback` and `.duckOthers`, plus the `audio` background mode.
  Needs a Mac or a macOS CI runner to build, and an Apple Developer account to distribute.
  To prove first on a device: whether ducking can be switched on and off while locked.
- **Android:** a foreground media-playback service that requests
  `AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK` around each countdown.
- **Desktop:** the web version stays. Lowering Spotify there would need a separate native program.

## Device checklist

Run a 2-minute session, 15 s interval, 3 s countdown, with Spotify playing.

1. Android, "With music": music drops before each countdown and returns after the beep.
2. iPhone, "With music", silent switch off: beeps are audible over the music, which never stops.
3. Both, "With music": the screen does not lock.
4. Both, "Screen locked", 15 minutes locked: every beep plays.
5. Both: after a phone call, tapping the app restores the beeps on schedule.
6. Installed app, closed and reopened, then in airplane mode: a second session still has sound.
