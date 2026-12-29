# Audio Interval Timer

A web timer that beeps at exact times, by fixed interval or custom list, with an audible countdown.
It installs as an app, works offline, and has no account, backend or dependencies.

**Read this first:** a web app cannot do everything on a phone. No browser lets a page lower other
apps' music *and* keep running behind a locked screen. See [docs/FEASIBILITY.md](docs/FEASIBILITY.md).

| | Music lowered during countdown | Screen locked, music playing | Screen locked, no music |
|---|---|---|---|
| Android Chrome | Yes, with the app on screen | No | Yes ("Screen locked" mode) |
| iPhone / iPad | No, beeps play over music | No | Yes ("Screen locked" mode) |
| Windows / macOS | No, beeps play over music | n/a | n/a |

The phone rows follow from browser source code and still need checking on real devices
([checklist](docs/FEASIBILITY.md#device-checklist)).

## Use

- **Install:** Android Chrome: menu, *Install app*. iOS Safari: Share, *Add to Home Screen*.
  Desktop Chrome or Edge: install icon in the address bar.
- **Early beep:** every beep plays this long before its scheduled time (default 0.5 s, 0 is exact).
  The countdown moves with it.
- **With music:** keep the app on screen. It stops the phone from locking.
- **Screen locked:** the timer runs behind the lock screen, and other audio stops.
- **iPhone:** in "With music" mode the silent switch also mutes the beeps.
- Presets live in this browser only. On iOS, install the app: Safari deletes data of
  websites that are not installed and not visited for 7 days.

## Develop

Needs Node 22 or later. There is no build step: `public/` is the site.

```sh
npm test    # scheduling, clock and preset tests
npm start   # http://localhost:8080
```

The service worker serves files cache-first. While developing, tick *Update on reload* and
*Bypass for network* in DevTools, Application, Service workers.

| File | Role |
|---|---|
| `public/schedule.js` | Pure timing maths: when each tick and beep plays, when to lower music |
| `public/clock.js` | Maps the session clock to the audio clock and corrects drift |
| `public/engine.js` | Audio graph, scheduling, per-platform behaviour |
| `public/presets.js` | Preset storage |
| `public/app.js` | Interface |
| `public/sw.js` | Offline cache |

## Deploy

In the GitHub repository choose Settings, Pages, Source: *GitHub Actions*. Every push to `main`
then runs the tests and publishes. On a free GitHub plan, Pages needs a public repository.
Installed apps pick up a release the next time they are fully closed and reopened.
