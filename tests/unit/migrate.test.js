import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { convertLegacyTasks, migrate, readLegacyTasks, SCHEMA_VERSION } from '../../js/lib/migrate.js';
import { TaskStore } from '../../js/lib/store.js';
import { elapsed } from '../../js/lib/tasks.js';
import { createChromeStorage } from '../helpers/chrome-storage.js';

const NOW = Date.UTC(2026, 11, 3, 14, 0, 0);

// Rows exactly as v2.3.0 (JsStore 4) stored them, captured from the real extension.
const V2_ROWS = [
  { id: 1, name: 'Design review', project: 'Acme', time: 3723, start: new Date('2026-12-03T13:37:01.044Z'), running: 0, rate: '50 USD', notes: 'line1, with comma\nline2 "quoted"' },
  { id: 2, name: 'Şirket toplantısı, "haftalık"', project: 'İç işler', time: 0, start: new Date('2026-12-03T13:37:05.101Z'), running: 1, rate: '', notes: '' },
  { id: 3, name: 'Bug fixing', project: '', time: 0, start: new Date('2026-12-03T13:37:03.347Z'), running: 0, rate: '', notes: '' },
];

/** Recreates the IndexedDB layout JsStore 4 made for v2: version 2, three stores. */
async function createV2Database(idb, rows) {
  const db = await new Promise((resolve, reject) => {
    const request = idb.open('simpleTimeTracker', 2);
    request.onupgradeneeded = () => {
      const database = request.result;
      database.createObjectStore('JsStore_Meta', { keyPath: 'key' }).createIndex('key', 'key', { unique: true });
      database.createObjectStore('migration', { keyPath: 'id' });
      const tasks = database.createObjectStore('tasks', { keyPath: 'id' });
      for (const column of ['id', 'name', 'notes', 'project', 'rate', 'running', 'start', 'time']) {
        tasks.createIndex(column, column);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  await new Promise((resolve, reject) => {
    const tx = db.transaction(['tasks', 'JsStore_Meta'], 'readwrite');
    rows.forEach((row) => tx.objectStore('tasks').put(row));
    tx.objectStore('JsStore_Meta').put({ key: 'JsStore_DbSchema', value: { name: 'simpleTimeTracker', version: 2 } });
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });

  db.close();
}

let idb;
let storage;
let counter;
const newId = () => `uuid-${++counter}`;

beforeEach(() => {
  idb = new IDBFactory();
  storage = createChromeStorage();
  counter = 0;
});

describe('readLegacyTasks', () => {
  it('reads every v2 row', async () => {
    await createV2Database(idb, V2_ROWS);
    const rows = await readLegacyTasks(idb);
    expect(rows.map((row) => row.id)).toEqual([1, 2, 3]);
  });

  it('returns nothing and creates no database on a fresh install', async () => {
    expect(await readLegacyTasks(idb)).toEqual([]);
    expect(await idb.databases()).toEqual([]);
  });

  it('copes with a database without a tasks store', async () => {
    await new Promise((resolve) => {
      const request = idb.open('simpleTimeTracker', 1);
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
    });
    expect(await readLegacyTasks(idb)).toEqual([]);
  });
});

describe('convertLegacyTasks', () => {
  it('keeps names, times, notes, running state and order', () => {
    const tasks = convertLegacyTasks([...V2_ROWS].reverse(), NOW, newId);

    expect(tasks.map((t) => t.name)).toEqual(['Design review', 'Şirket toplantısı, "haftalık"', 'Bug fixing']);
    expect(tasks[0]).toMatchObject({ time: 3723, running: false, rate: '50 USD', notes: 'line1, with comma\nline2 "quoted"', project: 'Acme' });
    expect(tasks[1]).toMatchObject({ running: true, start: Date.parse('2026-12-03T13:37:05.101Z') });
    expect(tasks[0].createdAt).toBeLessThan(tasks[1].createdAt);
    expect(tasks[1].createdAt).toBeLessThan(tasks[2].createdAt);
  });

  it('keeps counting a task that was running during the upgrade', () => {
    const [, running] = convertLegacyTasks(V2_ROWS, NOW, newId);
    const sinceStart = Math.floor((NOW - Date.parse('2026-12-03T13:37:05.101Z')) / 1000);
    expect(elapsed(running, NOW)).toBe(sinceStart);
  });

  it('repairs values that v2 bugs could leave behind', () => {
    const [task] = convertLegacyTasks([{ id: 9, name: 'x', project: 'null', time: NaN, start: 'not a date', running: '1', rate: undefined, notes: null }], NOW, newId);
    expect(task).toMatchObject({ project: '', time: 0, start: NOW, running: true, rate: '', notes: '' });
  });
});

describe('migrate', () => {
  it('moves v2 tasks into chrome.storage once and keeps the old database', async () => {
    await createV2Database(idb, V2_ROWS);

    const first = await migrate({ local: storage.local, idb, locks: null, now: NOW, newId });
    expect(first).toEqual({ migrated: 3, skipped: false });

    const store = new TaskStore(storage);
    const tasks = await store.list();
    expect(tasks.map((t) => t.name).sort()).toEqual(['Bug fixing', 'Design review', 'Şirket toplantısı, "haftalık"']);
    expect((await storage.local.get('schema_version')).schema_version).toBe(SCHEMA_VERSION);

    const second = await migrate({ local: storage.local, idb, locks: null, now: NOW, newId });
    expect(second).toEqual({ migrated: 0, skipped: true });
    expect(await store.list()).toHaveLength(3);

    expect(await readLegacyTasks(idb)).toHaveLength(3);
  });

  it('keeps v2 settings', async () => {
    await storage.local.set({ dynamic_tasks: true, sort_by: 'name', sort_direction: 'desc' });
    await migrate({ local: storage.local, idb, locks: null, now: NOW, newId });
    expect(await storage.local.get(['dynamic_tasks', 'sort_by', 'sort_direction'])).toEqual({ dynamic_tasks: true, sort_by: 'name', sort_direction: 'desc' });
  });

  it('only marks the schema on a fresh install', async () => {
    await migrate({ local: storage.local, idb, locks: null, now: NOW, newId });
    expect(await storage.local.get(null)).toEqual({ schema_version: SCHEMA_VERSION });
  });

  it('runs once when the popup and the service worker start together', async () => {
    await createV2Database(idb, V2_ROWS);
    let queue = Promise.resolve();
    const locks = { request: (name, fn) => (queue = queue.then(fn)) };

    await Promise.all([
      migrate({ local: storage.local, idb, locks, now: NOW, newId }),
      migrate({ local: storage.local, idb, locks, now: NOW, newId }),
    ]);

    expect(await new TaskStore(storage).list()).toHaveLength(3);
  });
});
