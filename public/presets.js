import { validateConfig } from './schedule.js';

const KEY = 'interval-timer.presets';

/** Preset: { id, name, config }. `storage` is localStorage, or a stand-in under test. */
export class PresetStore {
  constructor(storage) {
    this.storage = storage;
    this.presets = [];
    const raw = storage.getItem(KEY);
    if (raw === null) return;
    try {
      this.presets = JSON.parse(raw).map((p) => ({
        id: String(p.id), name: String(p.name), config: validateConfig(p.config),
      }));
    } catch {
      // Unreadable data is set aside, not overwritten by the next save.
      storage.setItem(`${KEY}.unreadable`, raw);
    }
  }

  get(id) {
    return this.presets.find((p) => p.id === id);
  }

  /** Creates a preset, or updates the one with the given id. */
  save({ id, name, config }) {
    name = name.trim();
    if (!name) throw new Error('Give the preset a name.');
    const preset = { id: id ?? crypto.randomUUID(), name, config: validateConfig(config) };
    this.#commit(this.get(id)
      ? this.presets.map((p) => (p.id === id ? preset : p))
      : [...this.presets, preset]);
    return preset;
  }

  duplicate(id) {
    const { name, config } = this.get(id);
    return this.save({ name: `${name} copy`, config });
  }

  delete(id) {
    this.#commit(this.presets.filter((p) => p.id !== id));
  }

  #commit(next) {
    this.storage.setItem(KEY, JSON.stringify(next)); // may throw when storage is full: memory stays unchanged
    this.presets = next;
  }
}
