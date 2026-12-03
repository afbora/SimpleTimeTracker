// One-time upgrade from v2, which kept tasks in IndexedDB through JsStore:
// database "simpleTimeTracker", object store "tasks", rows like
// { id: 1, name, project, time: 3723, start: Date, running: 0|1, rate, notes }.
//
// The old database is left untouched as a backup.

import { normalizeTask, newId as randomId } from './tasks.js';
import { taskEntries } from './store.js';

export const SCHEMA_VERSION = 3;
export const LEGACY_DB_NAME = 'simpleTimeTracker';
export const LEGACY_STORE_NAME = 'tasks';

/** Reads every v2 task, or [] when there is no v2 database. Never creates one. */
export async function readLegacyTasks(idb) {
  if (typeof idb.databases === 'function') {
    const databases = await idb.databases();
    if (!databases.some((db) => db.name === LEGACY_DB_NAME)) {
      return [];
    }
  }

  const db = await new Promise((resolve) => {
    const request = idb.open(LEGACY_DB_NAME);
    // The database does not exist: abort so that opening it does not create it.
    request.onupgradeneeded = () => request.transaction.abort();
    request.onsuccess = () => resolve(request.result);
    request.onerror = (event) => {
      event.preventDefault?.();
      resolve(null);
    };
  });

  if (!db) {
    return [];
  }

  try {
    if (!db.objectStoreNames.contains(LEGACY_STORE_NAME)) {
      return [];
    }

    return await new Promise((resolve, reject) => {
      const request = db.transaction(LEGACY_STORE_NAME, 'readonly').objectStore(LEGACY_STORE_NAME).getAll();
      request.onsuccess = () => resolve(request.result ?? []);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

// v2's WebSQL import wrote String(null) for empty projects.
const optionalText = (value) => (value == null || value === 'null' || value === 'undefined' ? '' : String(value));

const toMillis = (value, fallback) => {
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : fallback;
};

/** Converts v2 rows to v3 tasks, keeping their order, times and running state. */
export function convertLegacyTasks(rows, now = Date.now(), newId = randomId) {
  const sorted = rows
    .filter((row) => row && typeof row === 'object')
    .sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0));

  return sorted.map((row, index) => normalizeTask({
    id: newId(),
    name: String(row.name ?? ''),
    project: optionalText(row.project),
    rate: optionalText(row.rate),
    notes: optionalText(row.notes),
    time: row.time,
    running: row.running === 1 || row.running === true || row.running === '1',
    start: toMillis(row.start, now),
    stoppedAt: 0,
    // v2 listed tasks by their numeric id; creation order keeps that order.
    createdAt: now - (sorted.length - index),
    updatedAt: now,
  }, now));
}

/**
 * Runs the v2 -> v3 upgrade once. Safe to call from the popup and the service worker
 * at the same time: a Web Lock serialises them and the schema version makes it a no-op.
 */
export async function migrate({
  local,
  idb = globalThis.indexedDB,
  locks = globalThis.navigator?.locks,
  now = Date.now(),
  newId = randomId,
}) {
  const run = async () => {
    const { schema_version: version = 0 } = await local.get('schema_version');

    if (version >= SCHEMA_VERSION) {
      return { migrated: 0, skipped: true };
    }

    const tasks = idb ? convertLegacyTasks(await readLegacyTasks(idb), now, newId) : [];

    await local.set({
      ...taskEntries(tasks),
      schema_version: SCHEMA_VERSION,
    });

    return { migrated: tasks.length, skipped: false };
  };

  return locks ? locks.request('simple-time-tracker-migration', run) : run();
}
