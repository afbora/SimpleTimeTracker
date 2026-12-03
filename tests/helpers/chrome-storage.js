// In-memory stand-in for chrome.storage with the behaviour the extension relies on:
// JSON serialisation, get() with defaults, onChanged events and the sync quotas.

export const SYNC_QUOTA = { bytes: 102400, bytesPerItem: 8192, maxItems: 512 };

const clone = (value) => JSON.parse(JSON.stringify(value));
const size = (key, value) => key.length + JSON.stringify(value).length;

export class MemoryArea {
  constructor(name, emit, quota = null) {
    this.name = name;
    this.emit = emit;
    this.quota = quota;
    this.data = new Map();
    this.writes = 0;
  }

  async get(keys = null) {
    const all = Object.fromEntries([...this.data].map(([key, value]) => [key, clone(value)]));

    if (keys === null || keys === undefined) {
      return all;
    }
    if (typeof keys === 'string') {
      return keys in all ? { [keys]: all[keys] } : {};
    }
    if (Array.isArray(keys)) {
      return Object.fromEntries(keys.filter((key) => key in all).map((key) => [key, all[key]]));
    }
    return Object.fromEntries(Object.entries(keys).map(([key, fallback]) => [key, key in all ? all[key] : fallback]));
  }

  async set(items) {
    const next = new Map(this.data);

    for (const [key, value] of Object.entries(items)) {
      next.set(key, clone(value));
    }

    if (this.quota) {
      let total = 0;
      for (const [key, value] of next) {
        const itemSize = size(key, value);
        if (itemSize > this.quota.bytesPerItem) {
          throw new Error('QUOTA_BYTES_PER_ITEM quota exceeded');
        }
        total += itemSize;
      }
      if (total > this.quota.bytes) {
        throw new Error('QUOTA_BYTES quota exceeded');
      }
      if (next.size > this.quota.maxItems) {
        throw new Error('MAX_ITEMS quota exceeded');
      }
    }

    const changes = {};
    for (const [key, value] of Object.entries(items)) {
      changes[key] = { oldValue: this.data.get(key), newValue: clone(value) };
    }

    this.data = next;
    this.writes++;
    this.emit(changes, this.name);
  }

  async remove(keys) {
    const changes = {};

    for (const key of [keys].flat()) {
      if (this.data.has(key)) {
        changes[key] = { oldValue: this.data.get(key) };
        this.data.delete(key);
      }
    }

    this.writes++;
    this.emit(changes, this.name);
  }

  async clear() {
    await this.remove([...this.data.keys()]);
  }
}

export function createChromeStorage({ syncQuota = SYNC_QUOTA } = {}) {
  const listeners = new Set();
  const emit = (changes, area) => {
    if (Object.keys(changes).length > 0) {
      listeners.forEach((listener) => listener(changes, area));
    }
  };

  return {
    local: new MemoryArea('local', emit),
    sync: new MemoryArea('sync', emit, syncQuota),
    onChanged: {
      addListener: (listener) => listeners.add(listener),
      removeListener: (listener) => listeners.delete(listener),
    },
  };
}
