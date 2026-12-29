import test from 'node:test';
import assert from 'node:assert/strict';
import {
  beepAt, buildPlan, endTime, eventsBetween, nextBeep, parseTimestamps, shouldDuck, validateConfig,
} from '../public/schedule.js';

const fixed = (o = {}) => validateConfig({ mode: 'fixed', interval: 15, countdown: 3, offset: 0.5, leadIn: false, ...o });
const custom = (times, o = {}) => validateConfig({ mode: 'custom', times, countdown: 3, offset: 0.5, leadIn: false, ...o });
const times = (events, kind) => events.filter((e) => e.kind === kind).map((e) => e.t);

test('parses seconds and clock notation, rejects junk', () => {
  assert.deepEqual(parseTimestamps('10s, 25 1:30\n1:00:00;2.5'), [10, 25, 90, 3600, 2.5]);
  for (const bad of ['abc', '-5', '1:2:3:4', '10m']) assert.throws(() => parseTimestamps(bad));
});

test('validation sorts, de-duplicates and rejects bad values', () => {
  assert.deepEqual(custom([40, 10, 10]).times, [10, 40]);
  assert.throws(() => custom([]));
  assert.throws(() => custom([0.5]), /offset/);
  assert.throws(() => custom([NaN]));
  assert.throws(() => fixed({ interval: 0 }));
  assert.throws(() => fixed({ countdown: 1.5 }));
  assert.throws(() => fixed({ offset: -1 }));
  assert.throws(() => fixed({ mode: 'other' }));
});

test('offset moves every beep early; zero is exact', () => {
  assert.deepEqual(times(eventsBetween(custom([10, 25, 40, 60]), 0, 100), 'beep'), [9.5, 24.5, 39.5, 59.5]);
  assert.deepEqual(times(eventsBetween(fixed({ offset: 0 }), 0, 46), 'beep'), [15, 30, 45]);
});

test('countdown ticks lead up to the beep', () => {
  assert.deepEqual(times(eventsBetween(custom([10]), 0, 100), 'tick'), [6.5, 7.5, 8.5]);
  assert.deepEqual(times(eventsBetween(custom([10], { countdown: 0 }), 0, 100), 'tick'), []);
});

test('ticks never run into the previous beep or the session start', () => {
  const events = eventsBetween(fixed({ interval: 2, countdown: 10, offset: 0, leadIn: true }), -5, 4.1);
  assert.deepEqual(events.map((e) => e.t), [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4]);
});

test('no drift after a million intervals', () => {
  const c = fixed({ interval: 0.1 * 11, offset: 0 });
  assert.ok(Math.abs(beepAt(c, 999_999).play - 1_100_000) < 1e-6);
});

test('windowed scheduling yields each event exactly once', () => {
  for (const c of [fixed({ interval: 7.3, leadIn: true }), custom([3, 4, 5.2, 90], { leadIn: true })]) {
    const windows = [];
    for (let i = -50; i < 1000; i++) windows.push(...eventsBetween(c, i / 10, (i + 1) / 10));
    assert.deepEqual(windows, eventsBetween(c, -5, 100));
  }
});

test('next beep advances at the play time and ends for custom lists', () => {
  assert.equal(nextBeep(fixed(), 14.4).index, 0);
  assert.equal(nextBeep(fixed(), 14.5).index, 1);
  assert.equal(nextBeep(custom([10]), 9.5), undefined);
});

test('other audio is lowered only around countdowns', () => {
  const c = custom([10, 30]);
  for (const [t, expected] of [[5.9, false], [6.1, true], [9.9, true], [10.1, false], [26.1, true], [30.1, false]]) {
    assert.equal(shouldDuck(c, t), expected, `t=${t}`);
  }
  assert.equal(shouldDuck(custom([10], { leadIn: true }), -5), true);
});

test('only custom sessions end by themselves', () => {
  assert.ok(Math.abs(endTime(custom([10, 60])) - 60.1) < 1e-9);
  assert.equal(endTime(fixed()), Infinity);
});

test('native plan holds every sound once and lowers audio when the web engine would', () => {
  for (const c of [custom([4, 5.2, 30], { leadIn: true }), fixed({ interval: 20 })]) {
    const plan = buildPlan(c);
    const sounds = plan.windows.flatMap((w) => w.sounds);
    assert.deepEqual(sounds, eventsBetween(c, -5, plan.end).map((e) => ({ t: e.t, beep: e.kind === 'beep' })));
    for (let t = 10.03; t < 60; t += 0.1) {
      assert.equal(plan.windows.some((w) => t >= w.from && t < w.to), t < plan.end && shouldDuck(c, t), `t=${t}`);
    }
  }
  assert.equal(buildPlan(custom([4, 5.2], { leadIn: true })).windows.length, 1); // gaps under 1 s merge
});
