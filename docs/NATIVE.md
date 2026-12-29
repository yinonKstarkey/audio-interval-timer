# Phone apps

The Android and iOS apps wrap the web app in `public/` with [Capacitor](https://capacitorjs.com).
Interface, presets and scheduling are shared. Only the sound is native, because a browser cannot
lower other apps' audio and keep running behind a locked screen ([why](FEASIBILITY.md)).

## How it works

`schedule.js` turns a timer into a plan: when to lower other audio, and when each sound plays.
`native-engine.js` hands the plan to the native player, which runs it without the page.

| | Android (`TimerSession.java`, `TimerService.java`) | iOS (`TimerSession.swift`) |
|---|---|---|
| Runs while locked | Foreground media-playback service | `audio` background mode with a near-silent loop |
| Lowers other audio | Requests audio focus "transient, may duck", then gives it up | Activates an audio session with `.duckOthers`, then deactivates it |
| Exact timing | Sounds placed at audio frames, checked against the hardware timestamp | Sounds queued at host times |

Good to know:

- Apps that play speech, such as podcast players, may pause instead of getting quieter.
- Fixed intervals stop after 12 hours in the phone apps.
- The Android notification has Pause and Stop buttons. iOS shows no lock-screen controls, because
  apps that mix with other audio do not get them.
- On iOS, pausing while locked can suspend the app. Open it to resume.

## Install on Android

1. On GitHub open Actions, *Phone apps*, the latest run, and download `interval-timer-android`.
2. Unzip it and open `app-debug.apk` on the phone. Allow installing from that source when asked.

Each CI run signs with a new debug key. If an update is refused, uninstall the old version first,
which also deletes its presets.

To build locally, with JDK 21 and the Android SDK:

```sh
npm ci
npx cap sync android
cd android && ./gradlew assembleDebug
```

## Install on iPhone

Needs a Mac with Xcode. CI only checks that the app compiles.

```sh
npm ci
npx cap sync ios
npx cap open ios
```

In Xcode select your team under Signing & Capabilities, choose the phone and press Run.
With a free Apple account the app stops opening after 7 days. TestFlight or the App Store needs the
paid Apple Developer Program.

After changing anything in `public/`, run `npx cap sync` again.

## What has been tested

| | Result |
|---|---|
| Android 15 and 17 emulators, screen off, 6 countdowns | Another audio client was told to duck before every countdown and to return after every beep, each within 0.15 s of plan |
| Android sound timing, from the audio output's own timestamps | Within 0.03 ms, except one sound at 49 ms on the Android 17 emulator |
| iOS simulator | The player runs, and switches between mixing and ducking within 0.04 s of plan |
| Real phones, Spotify, a locked iPhone, Bluetooth, phone calls | **Not tested** |

CI repeats the emulator and simulator checks on every change to the apps.

## Test on a real phone

Do the iPhone test first: Apple does not document whether ducking can be switched on and off
while the phone is locked, and the iOS app depends on it.

Set 15 s interval, 3 s countdown, 0.5 s early, and play Spotify.

1. Start, lock the phone and listen for 2 minutes. Music must drop before each countdown, return
   right after the beep, and never stop.
2. Leave it locked for 30 minutes, then listen again. It must still beep, on schedule.
3. Compare a beep against a stopwatch at the start and after 30 minutes. The gap must not change.
4. Repeat step 1 with Bluetooth headphones, then connect or disconnect them mid-session.
5. Take a phone call mid-session. Beeps must return afterwards, still on schedule.
6. Pause and resume in the app, and on Android also from the notification.

If step 1 fails on iPhone, see the device log for "Timer audio unavailable".
