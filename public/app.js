import { Engine, platform } from './engine.js';
import { NativeEngine } from './native-engine.js';
import { PresetStore } from './presets.js';
import { beepAt, nextBeep, parseTimestamps, validateConfig } from './schedule.js';

const $ = (id) => document.getElementById(id);
const form = $('config');
const fields = form.elements;
const store = new PresetStore(localStorage);
const native = Boolean(globalThis.Capacitor?.isNativePlatform());
const engine = native ? new NativeEngine(render) : new Engine(render);
let loadedId;
let wakeLock;
let shown; // state last rendered

// ---- Formatting ----

function clock(seconds) {
  const s = Math.abs(seconds);
  const pad = (n) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  const rest = pad(Math.floor(s % 60)) + (s % 1 ? (s % 1).toFixed(2).slice(1).replace(/0+$/, '') : '');
  return (seconds < 0 ? '−' : '') + (h ? `${h}:${pad(m)}:${rest}` : `${m}:${rest}`);
}

const describe = (c) => `${c.mode === 'fixed' ? `Every ${c.interval} s` : c.times.map(clock).join(', ')} · ${c.countdown} s countdown`;

// ---- Configuration form ----

function readConfig() {
  const number = (field) => (field.value.trim() === '' ? NaN : Number(field.value));
  const mode = fields.mode.value;
  return validateConfig({
    mode,
    ...(mode === 'fixed' ? { interval: number(fields.interval) } : { times: parseTimestamps(fields.times.value) }),
    countdown: number(fields.countdown),
    offset: number(fields.offset),
    leadIn: fields.leadIn.checked,
  });
}

function writeConfig(config) {
  fields.mode.value = config.mode;
  if (config.mode === 'fixed') fields.interval.value = config.interval;
  else fields.times.value = config.times.map(clock).join(', ');
  fields.countdown.value = config.countdown;
  fields.offset.value = config.offset;
  fields.leadIn.checked = config.leadIn;
  showMode();
}

function showMode() {
  for (const label of form.querySelectorAll('[data-mode]')) label.hidden = label.dataset.mode !== fields.mode.value;
}

/** Runs an action and shows its error, if any, to the user. */
async function attempt(action) {
  $('message').textContent = '';
  try {
    await action();
  } catch (error) {
    $('message').textContent = error.message;
  }
}

// ---- Presets ----

function renderPresets() {
  $('no-presets').hidden = store.presets.length > 0;
  $('save').hidden = !loadedId;
  $('presets').replaceChildren(...store.presets.map((preset) => {
    const button = (text, label, action) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.setAttribute('aria-label', `${label} ${preset.name}`);
      b.disabled = fieldsLocked();
      b.onclick = () => attempt(() => { action(); renderPresets(); });
      return b;
    };
    const load = button(preset.name, 'Load', () => loadPreset(preset));
    load.className = 'load';
    load.setAttribute('aria-pressed', preset.id === loadedId);
    load.append(Object.assign(document.createElement('small'), { textContent: describe(preset.config) }));
    const li = document.createElement('li');
    li.append(
      load,
      button('Duplicate', 'Duplicate', () => store.duplicate(preset.id)),
      button('Delete', 'Delete', () => {
        if (!confirm(`Delete preset "${preset.name}"?`)) return;
        store.delete(preset.id);
        if (loadedId === preset.id) loadedId = undefined;
      }),
    );
    return li;
  }));
}

function loadPreset(preset) {
  loadedId = preset.id;
  fields.name.value = preset.name;
  writeConfig(preset.config);
}

const savePreset = (id) => attempt(() => {
  loadPreset(store.save({ id, name: fields.name.value, config: readConfig() }));
  renderPresets();
  navigator.storage?.persist?.(); // ask the browser not to evict presets
});

// ---- Session display ----

const fieldsLocked = () => !['idle', 'done'].includes(engine.state);

function render() {
  if (engine.state !== shown) {
    shown = engine.state;
    $('fields').disabled = $('audio-fields').disabled = fieldsLocked();
    $('stop').disabled = shown === 'idle';
    $('main-button').textContent = { running: 'Pause', paused: 'Resume' }[shown] ?? 'Start';
    renderPresets();
    updateWakeLock();
    updateMediaSession();
  }
  if (document.hidden) return;

  const { state, elapsed, config } = engine;
  // Whole seconds, rounding the lead-in up so it reads 5, 4, 3, 2, 1.
  $('elapsed').textContent = clock(Math.floor(elapsed));
  const active = state === 'running' || state === 'paused';
  const next = active ? nextBeep(config, elapsed) : undefined;
  const leading = active && elapsed < 0;
  const toNext = leading ? -elapsed : next ? next.play - elapsed : 0;
  const counting = state === 'running' && (leading || (next && toNext <= config.countdown));
  document.body.classList.toggle('countdown', Boolean(counting));
  $('phase').textContent = engine.interrupted ? 'Audio interrupted. Tap anywhere to restore it.'
    : state === 'idle' ? 'Ready' : state === 'done' ? 'Finished' : state === 'paused' ? 'Paused'
    : leading ? 'Get ready' : counting ? 'Countdown' : 'Running';
  $('remaining').textContent = next ? clock(Math.ceil(next.play - elapsed)) : '–';
  $('interval-count').textContent = !next ? '–'
    : config.mode === 'custom' ? `${next.index + 1} of ${config.times.length}` : `${next.index + 1}`;
  $('upcoming').textContent = next
    ? [0, 1, 2, 3].map((n) => beepAt(config, next.index + n)).filter(Boolean).map((b) => clock(b.scheduled)).join('  ·  ')
    : '–';
  const previous = next?.index ? beepAt(config, next.index - 1).play : 0;
  $('progress').value = next ? Math.max(0, (elapsed - previous) / (next.play - previous)) : 0;
}

// ---- Platform integration ----

/** With music, the screen must stay on: phones stop web audio that mixes once locked. */
async function updateWakeLock() {
  const wanted = engine.state === 'running' && engine.audioMode === 'music' && !document.hidden
    && (platform.android || platform.webkitSession);
  if (!wanted) {
    wakeLock?.release();
    wakeLock = undefined;
  } else if (!wakeLock || wakeLock.released) {
    try {
      const lock = await navigator.wakeLock.request('screen');
      if (engine.state === 'running') wakeLock = lock;
      else lock.release();
    } catch {
      $('message').textContent = 'This device did not allow the screen to stay on. Turn off auto-lock during the session.';
    }
  }
}

/** Lock-screen and headset controls. */
function updateMediaSession() {
  if (native || !('mediaSession' in navigator)) return;
  const locked = engine.audioMode === 'locked' && engine.state !== 'idle';
  navigator.mediaSession.metadata = locked ? new MediaMetadata({ title: 'Interval Timer' }) : null;
  navigator.mediaSession.playbackState = !locked ? 'none' : engine.state === 'running' ? 'playing' : 'paused';
  navigator.mediaSession.setActionHandler('play', locked ? () => attempt(() => engine.resume()) : null);
  navigator.mediaSession.setActionHandler('pause', locked ? () => engine.pause() : null);
}

function showAudioNote() {
  if (native) {
    $('audio-note').textContent = 'Other audio is lowered during each countdown, also with the screen locked.';
    return;
  }
  const locked = fields.audioMode.value === 'locked';
  $('audio-note').textContent = platform.webkitSession
    ? (locked ? 'Keeps running with the screen locked. Your music will stop.'
      : 'Beeps play over your music. Safari cannot lower the music, and the silent switch mutes the beeps.')
    : platform.android
      ? (locked ? 'Keeps running with the screen locked. Your music will stop.'
        : 'Music is lowered during each countdown. Keep this app on screen.')
      : 'Beeps play over your music. Desktop browsers cannot lower other apps.';
}

// ---- Wiring ----

form.addEventListener('submit', (event) => {
  event.preventDefault();
  attempt(() => {
    if (engine.state === 'running') return engine.pause();
    if (engine.state === 'paused') return engine.resume();
    if (engine.state === 'starting') return undefined;
    return engine.start(readConfig(), fields.audioMode.value);
  });
});
form.addEventListener('change', () => {
  showMode();
  showAudioNote();
  localStorage.setItem('interval-timer.audio-mode', fields.audioMode.value);
});
$('stop').onclick = () => engine.stop();
$('save').onclick = () => savePreset(loadedId);
$('save-new').onclick = () => savePreset();
document.addEventListener('click', () => engine.recover());
document.addEventListener('visibilitychange', () => {
  engine.recover();
  updateWakeLock();
  render();
});

fields.audioMode.value = localStorage.getItem('interval-timer.audio-mode') ?? 'music';
if (native || (!platform.webkitSession && !platform.android)) $('audio-fields').querySelectorAll('label').forEach((l) => { l.hidden = true; });
showMode();
showAudioNote();
render();

if (!native) navigator.serviceWorker?.register('sw.js'); // the apps bundle these files already
