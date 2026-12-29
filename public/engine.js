// Runs a session: keeps the audio graph supplied with precisely timed sounds and
// asks the platform to lower other audio around them. See docs/FEASIBILITY.md for
// why each platform is treated differently.
import { AudioClock } from './clock.js';
import { BEEP_LENGTH, LEAD_IN, endTime, eventsBetween, shouldDuck } from './schedule.js';

const TICK_MS = 200;
const LOOKAHEAD = 75; // hidden tabs may run timers only once a minute
const MAX_LATE = 0.25; // a sound later than this is dropped, not played at the wrong time
const START_DELAY = 0.6; // time for the audio output to open and other audio to fade

export const platform = {
  // Only WebKit has navigator.audioSession; every iOS browser is WebKit.
  webkitSession: 'audioSession' in navigator,
  android: /Android/.test(navigator.userAgent),
};

export class Engine {
  state = 'idle'; // idle | starting | running | paused | done
  #scheduled = new Map();
  #clock = new AudioClock();

  /** `onUpdate` runs several times a second during a session and on every state change. */
  constructor(onUpdate) {
    this.onUpdate = onUpdate;
  }

  /** Seconds since the session start; negative during the lead-in. */
  get elapsed() {
    if (this.state === 'idle') return 0;
    // `frozen` is where the current run began, or where the last one stopped.
    return this.state === 'running' ? Math.max(this.frozen, (performance.now() - this.origin) / 1000) : this.frozen;
  }

  get interrupted() {
    return this.state === 'running' && this.ctx.state !== 'running';
  }

  /** Must be called from a tap or click. `audioMode` is 'music' or 'locked'. */
  async start(config, audioMode) {
    this.stop();
    this.config = config;
    this.audioMode = audioMode;
    // 'ambient' mixes with music. 'playback' survives a locked screen but stops music.
    if (platform.webkitSession) navigator.audioSession.type = audioMode === 'locked' ? 'playback' : 'ambient';
    // A new context per session: iOS can leave an old one permanently silent.
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    this.#buildGraph();
    this.frozen = config.leadIn ? -LEAD_IN : 0;
    await this.#run();
  }

  pause() {
    if (this.state !== 'running') return;
    this.frozen = this.elapsed;
    this.#halt('paused');
    this.ctx.suspend();
  }

  async resume() {
    if (this.state === 'paused') await this.#run();
  }

  stop() {
    if (this.state === 'idle') return;
    this.#halt('idle');
    this.ctx.close();
  }

  /** Call when the user returns to the app: phone calls and other apps can stop our audio. */
  recover() {
    if (this.interrupted) this.ctx.resume().catch(() => {});
  }

  async #run() {
    const ctx = this.ctx;
    this.state = 'starting';
    if (this.audioMode === 'locked') this.#playLockedElement();
    try {
      await ctx.resume();
    } catch (error) {
      if (this.ctx === ctx && this.state === 'starting') this.stop();
      throw error;
    }
    if (this.ctx !== ctx || this.state !== 'starting') return; // stopped while waiting
    this.origin = performance.now() + (START_DELAY - this.frozen) * 1000;
    this.state = 'running';
    this.#clock.reset();
    this.timer = setInterval(() => this.#tick(), TICK_MS);
    this.#tick();
  }

  #halt(state) {
    clearInterval(this.timer);
    this.state = state;
    for (const { node } of this.#scheduled.values()) node.stop();
    this.#scheduled.clear();
    this.#setDucked(false);
    this.lockedElement?.pause();
    this.onUpdate();
  }

  #tick() {
    const { ctx, elapsed } = this;
    if (ctx.state === 'running') {
      this.#clock.sample(ctx.currentTime, ctx.outputLatency || ctx.baseLatency || 0, performance.now());
      this.#schedule(elapsed);
    } else {
      this.#clock.reset();
      this.recover();
    }
    this.#setDucked(shouldDuck(this.config, elapsed));
    if (elapsed >= endTime(this.config)) {
      this.frozen = elapsed;
      this.#halt('done');
      ctx.suspend();
    } else {
      this.onUpdate();
    }
  }

  #schedule(elapsed) {
    for (const event of eventsBetween(this.config, Math.max(this.frozen, elapsed - MAX_LATE), elapsed + LOOKAHEAD)) {
      const key = event.t.toFixed(3);
      const at = this.#clock.toContextTime(this.origin + event.t * 1000);
      const existing = this.#scheduled.get(key);
      if (existing) {
        const settled = existing.at < this.ctx.currentTime + 0.1; // playing or about to
        if (settled || Math.abs(existing.at - at) < 0.003) continue;
        existing.node.stop(); // the clocks drifted: move it
      } else if (at < this.ctx.currentTime - MAX_LATE) {
        continue;
      }
      const node = new AudioBufferSourceNode(this.ctx, { buffer: this.sounds[event.kind] });
      node.connect(this.output);
      node.start(Math.max(at, this.ctx.currentTime));
      this.#scheduled.set(key, { node, at });
    }
    for (const key of this.#scheduled.keys()) {
      if (Number(key) < elapsed - 2) this.#scheduled.delete(key);
    }
  }

  #buildGraph() {
    const { ctx } = this;
    this.output = new GainNode(ctx);
    this.output.connect(ctx.destination);
    this.sounds = { tick: tone(ctx, 880, 0.08), beep: tone(ctx, 1320, BEEP_LENGTH) };
    // An inaudibly quiet signal keeps the audio hardware awake (so sounds start on
    // time) and keeps Chrome from freezing the page in the background.
    const hum = new OscillatorNode(ctx, { frequency: 30 });
    hum.connect(new GainNode(ctx, { gain: 0.0005 })).connect(ctx.destination);
    hum.start();
  }

  /**
   * Android Chrome requests "transient, may duck" audio focus for media elements of
   * up to 5 s, and Android then lowers other apps. Web Audio never requests focus,
   * so a silent looping element does the ducking while Web Audio plays the sounds.
   */
  #setDucked(ducked) {
    if (!platform.android || this.audioMode !== 'music' || ducked === Boolean(this.duckElement)) return;
    if (ducked) {
      this.duckElement = new Audio(silentClip(4));
      this.duckElement.loop = true;
      this.duckElement.play().catch(() => {});
    } else {
      // Pausing alone would keep the focus; unloading releases it.
      this.duckElement.pause();
      this.duckElement.removeAttribute('src');
      this.duckElement.load();
      this.duckElement = null;
    }
  }

  /** A media element longer than 5 s makes the session a "media player", allowed to run behind a lock screen. */
  #playLockedElement() {
    this.lockedElement ??= Object.assign(new Audio(silentClip(10)), { loop: true });
    this.lockedElement.play().catch(() => {});
  }
}

function tone(ctx, frequency, seconds) {
  const rate = ctx.sampleRate;
  const buffer = new AudioBuffer({ length: Math.round(seconds * rate), sampleRate: rate });
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    const fade = Math.min(1, i / (0.002 * rate), (data.length - i) / (0.02 * rate)); // no clicks
    data[i] = 0.8 * fade * Math.sin((2 * Math.PI * frequency * i) / rate);
  }
  return buffer;
}

const clips = {};
/** Object URL of a near-silent 8 kHz mono 16-bit WAV. */
function silentClip(seconds) {
  if (clips[seconds]) return clips[seconds];
  const samples = seconds * 8000;
  const view = new DataView(new ArrayBuffer(44 + samples * 2));
  const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + samples * 2, true); text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true); view.setUint32(28, 16000, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++) view.setInt16(44 + i * 2, i % 2 ? 4 : -4, true);
  return (clips[seconds] = URL.createObjectURL(new Blob([view], { type: 'audio/wav' })));
}
