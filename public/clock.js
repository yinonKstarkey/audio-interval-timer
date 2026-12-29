// Maps performance.now() (the session clock) to AudioContext time (the playback clock).
//
// The two run on different crystals and drift apart by up to ~100 ppm (0.36 s per
// hour), and the audio clock stops during interruptions such as phone calls. So
// the session is anchored to performance.now() and the mapping is re-measured
// continuously.

const WINDOW = 40;
const RECENT = 5;
const STEP = 0.015;

export class AudioClock {
  #offsets = [];
  #latencies = [];

  sample(contextTime, latency, perfMs) {
    this.#offsets.push(contextTime - perfMs / 1000);
    this.#latencies.push(latency);
    if (this.#offsets.length > WINDOW) {
      this.#offsets.shift();
      this.#latencies.shift();
    }
    // An output stall (start-up, Bluetooth switch, overload) sets the audio clock
    // back for good. Forget everything measured before it.
    if (Math.max(...this.#offsets.slice(-RECENT)) < Math.max(...this.#offsets) - STEP) {
      this.#offsets = this.#offsets.slice(-RECENT);
      this.#latencies = this.#latencies.slice(-RECENT);
    }
  }

  reset() {
    this.#offsets = [];
    this.#latencies = [];
  }

  /** Context time at which to start a sound so it is heard at `perfMs`. */
  toContextTime(perfMs) {
    // currentTime only advances once per hardware buffer, so it reads late and
    // never early: the largest offset is the most accurate.
    const offset = Math.max(...this.#offsets);
    const latency = [...this.#latencies].sort((a, b) => a - b)[this.#latencies.length >> 1];
    return perfMs / 1000 + offset - latency;
  }
}
