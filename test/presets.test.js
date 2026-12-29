import test from 'node:test';
import assert from 'node:assert/strict';
import { PresetStore } from '../public/presets.js';

const memory = () => {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), data };
};
const config = { mode: 'custom', times: [10, 25], countdown: 3, offset: 0.5, leadIn: true };

test('create, edit, duplicate and delete survive a reload', () => {
  const storage = memory();
  const store = new PresetStore(storage);
  const a = store.save({ name: ' HIIT ', config });
  const b = store.duplicate(a.id);
  store.save({ id: a.id, name: 'Edited', config: { ...config, offset: 0 } });
  let reloaded = new PresetStore(storage);
  assert.deepEqual(reloaded.presets.map((p) => [p.name, p.config.offset]), [['Edited', 0], ['HIIT copy', 0.5]]);
  assert.deepEqual(reloaded.get(b.id).config, config);
  reloaded.delete(a.id);
  assert.deepEqual(new PresetStore(storage).presets.map((p) => p.name), ['HIIT copy']);
});

test('rejects nameless and invalid presets', () => {
  const store = new PresetStore(memory());
  assert.throws(() => store.save({ name: ' ', config }));
  assert.throws(() => store.save({ name: 'x', config: { ...config, times: [] } }));
});

test('unreadable data is set aside, and a failed write changes nothing', () => {
  const storage = memory();
  storage.setItem('interval-timer.presets', '{broken');
  const store = new PresetStore(storage);
  assert.equal(storage.getItem('interval-timer.presets.unreadable'), '{broken');
  storage.setItem = () => { throw new Error('full'); };
  assert.throws(() => store.save({ name: 'x', config }), /full/);
  assert.equal(store.presets.length, 0);
});
