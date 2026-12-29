// Same interface as Engine, for the Android and iOS apps: the native player owns the
// session, and this mirrors its state so the interface can draw it.
import { buildPlan } from './schedule.js';

const PLUGIN = 'IntervalAudio';
const REFRESH_MS = 200;

export class NativeEngine {
  state = 'idle';
  interrupted = false;
  audioMode = 'native';
  #elapsed = 0;
  #receivedAt = 0;

  constructor(onUpdate) {
    this.onUpdate = onUpdate;
    Capacitor.addListener(PLUGIN, 'change', (status) => this.#apply(status));
    this.recover(); // the session may have outlived the page
  }

  get elapsed() {
    return this.#elapsed + (this.state === 'running' ? (performance.now() - this.#receivedAt) / 1000 : 0);
  }

  start(config) {
    // `config` travels along so a reopened page can show the session it belongs to.
    return this.#call('start', { plan: JSON.stringify(buildPlan(config)), config: JSON.stringify(config) });
  }

  pause() { return this.#call('pause'); }
  resume() { return this.#call('resume'); }
  stop() { return this.#call('stop'); }
  recover() { return this.#call('status'); }

  async #call(method, options = {}) {
    this.#apply(await Capacitor.nativePromise(PLUGIN, method, options));
  }

  #apply({ state, elapsed, interrupted, config }) {
    this.state = state;
    this.interrupted = Boolean(interrupted);
    this.#elapsed = elapsed;
    this.#receivedAt = performance.now();
    this.config = config ? JSON.parse(config) : undefined;
    clearInterval(this.timer);
    if (state === 'running') this.timer = setInterval(this.onUpdate, REFRESH_MS);
    this.onUpdate();
  }
}
