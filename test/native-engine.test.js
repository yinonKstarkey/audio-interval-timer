import test from 'node:test';
import assert from 'node:assert/strict';
import { NativeEngine } from '../public/native-engine.js';
import { validateConfig } from '../public/schedule.js';

const config = validateConfig({ mode: 'custom', times: [10], countdown: 3, offset: 0.5, leadIn: false });
const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

test('mirrors the native session, including one that outlived the page', async (t) => {
  const calls = [];
  let status = { state: 'paused', elapsed: 4, config: JSON.stringify(config) };
  let change;
  globalThis.Capacitor = {
    addListener: (plugin, event, callback) => { change = callback; },
    nativePromise: async (plugin, method, options) => { calls.push([method, options]); return status; },
  };
  let updates = 0;
  const engine = new NativeEngine(() => { updates++; });
  t.after(() => clearInterval(engine.timer));
  await nextTurn();
  assert.deepEqual([engine.state, engine.elapsed, engine.config], ['paused', 4, config]);

  status = { state: 'running', elapsed: -0, config: JSON.stringify(config) };
  await engine.start(config);
  const [method, options] = calls.at(-1);
  assert.equal(method, 'start');
  assert.deepEqual(JSON.parse(options.plan).windows[0].sounds.map((s) => s.t), [6.5, 7.5, 8.5, 9.5]);
  const before = engine.elapsed;
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(engine.elapsed - before > 0.03);

  change({ state: 'done', elapsed: 10.1 });
  assert.equal(engine.state, 'done');
  assert.equal(engine.elapsed, 10.1);
  assert.ok(updates >= 3);
});
