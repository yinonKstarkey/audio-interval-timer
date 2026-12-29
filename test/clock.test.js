import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioClock } from '../public/clock.js';

test('stays within 5 ms over 2 h with 100 ppm skew, 20 ms buffers and output latency', () => {
  const clock = new AudioClock();
  const audioTime = (ms) => (ms / 1000) * 1.0001 + 3;
  for (let ms = 0; ms < 7_200_000; ms += 200 + (ms % 7)) {
    clock.sample(Math.floor(audioTime(ms) / 0.02) * 0.02, 0.05, ms);
    if (ms > 10_000 && ms % 50 === 0) {
      const error = clock.toContextTime(ms + 1000) - (audioTime(ms + 1000) - 0.05);
      assert.ok(Math.abs(error) < 0.005, `error ${error} at ${ms} ms`);
    }
  }
});

test('re-anchors after an interruption', () => {
  const clock = new AudioClock();
  clock.sample(10, 0, 10_000);
  clock.reset();
  clock.sample(10, 0, 40_000); // audio clock stood still for 30 s
  assert.equal(clock.toContextTime(41_000), 11);
});

test('recovers within about a second when the audio output stalls', () => {
  const clock = new AudioClock();
  const audioTime = (ms) => ms / 1000 - (ms >= 5000 ? 0.285 : 0);
  for (let ms = 0; ms <= 6200; ms += 200) clock.sample(audioTime(ms), 0, ms);
  assert.ok(Math.abs(clock.toContextTime(7000) - audioTime(7000)) < 0.001);
});
