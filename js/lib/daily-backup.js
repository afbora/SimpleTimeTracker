// Daily backups, only when the user turns them on (off by default).
//
// Once a day the tasks and their sessions are copied into this browser's IndexedDB,
// away from chrome.storage: backups never use up its quota and so can never stop
// the timers from being saved. The last KEEP_DAYS days are kept. Restoring a day
// replaces the tasks; what was there before is kept as one more backup, so a
// restore can be undone.

import { formatDate, startOfDay } from './time.js';
import { elapsed, stopTask } from './tasks.js';

export const BACKUP_DB = 'SimpleTimeTrackerBackups';
const BACKUP_STORE = 'backups';
export const KEEP_DAYS = 7;
/** The id of the copy taken right before a restore. */
export const BEFORE_RESTORE = 'before-restore';

// ---------------------------------------------------------------------------
// Pure helpers

/** The id of the daily backup taken at `ms`: its local date, YYYY-MM-DD. */
export const dayId = (ms) => formatDate(ms);

export function createRecord(id, tasks, logs, now = Date.now()) {
  return {
    id,
    at: now,
    count: tasks.length,
    seconds: tasks.filter((task) => !task.archived).reduce((sum, task) => sum + elapsed(task, now), 0),
    tasks,
    logs,
  };
}

/** Daily backups beyond the newest `keep` ones; the copy from before a restore stays. */
export function idsToPrune(ids, keep = KEEP_DAYS) {
  return ids.filter((id) => id !== BEFORE_RESTORE).sort().reverse().slice(keep);
}

/**
 * The tasks and sessions of a backup as they are restored. A task that was running
 * when the backup was taken stops at that moment; otherwise it would count every
 * hour since.
 */
export function restoredData(record) {
  const logs = structuredClone(record.logs ?? {});
  const tasks = record.tasks.map((task) => {
    const { task: stopped, session } = stopTask(task, record.at);
    if (session) {
      logs[task.id] = [...(logs[task.id] ?? []), session];
    }
    return stopped;
  });

  return { tasks, logs };
}

/** "Today, 09:12", "Yesterday, 18:40" or "Thursday 3 December, 09:05" in the page's language. */
export function backupLabel(at, lang = 'en', now = Date.now()) {
  const days = Math.round((startOfDay(now) - startOfDay(at)) / 86_400_000);
  const time = new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit' }).format(at);
  let day;

  if (days === 0 || days === 1) {
    day = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(-days, 'day');
  } else {
    day = new Intl.DateTimeFormat(lang, { weekday: 'long', day: 'numeric', month: 'long' }).format(at);
  }

  // "bugün" and "суббота" start with a capital in a list.
  return `${day.charAt(0).toLocaleUpperCase(lang)}${day.slice(1)}, ${time}`;
}

// ---------------------------------------------------------------------------
// IndexedDB

const request = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

function openDb(idb) {
  const req = idb.open(BACKUP_DB, 1);
  req.onupgradeneeded = () => req.result.createObjectStore(BACKUP_STORE, { keyPath: 'id' });
  return request(req);
}

async function withStore(idb, mode, fn) {
  const db = await openDb(idb);
  try {
    const tx = db.transaction(BACKUP_STORE, mode);
    const done = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    const result = await fn(tx.objectStore(BACKUP_STORE));
    await done;
    return result;
  } finally {
    db.close();
  }
}

const withLock = (locks, fn) => (locks ? locks.request('simple-time-tracker-backup', fn) : fn());

/** The backups, newest first, without their tasks: { id, at, count, seconds }. */
export async function listBackups({ idb = globalThis.indexedDB } = {}) {
  const records = await withStore(idb, 'readonly', (store) => request(store.getAll()));
  return records
    .map(({ id, at, count, seconds }) => ({ id, at, count, seconds }))
    .sort((a, b) => b.at - a.at);
}

/**
 * Takes today's backup unless there is one, and drops the oldest. Returns the new
 * backup's summary, or null when today's was already there.
 */
export function takeDailyBackup(store, { idb = globalThis.indexedDB, locks = globalThis.navigator?.locks, now = Date.now() } = {}) {
  return withLock(locks, async () => {
    const id = dayId(now);
    const ids = await withStore(idb, 'readonly', (backups) => request(backups.getAllKeys()));

    if (ids.includes(id)) {
      return null;
    }

    const [tasks, logs] = await Promise.all([store.list(), store.logs()]);
    const record = createRecord(id, tasks, logs, now);

    await withStore(idb, 'readwrite', (backups) => {
      backups.put(record);
      for (const old of idsToPrune([...ids, id])) {
        backups.delete(old);
      }
    });

    return { id, at: record.at, count: record.count, seconds: record.seconds };
  });
}

/**
 * Replaces the tasks and sessions with those of a backup. The tasks as they are now
 * are kept first as the BEFORE_RESTORE backup, so this can be undone the same way.
 */
export function restoreDailyBackup(store, id, { idb = globalThis.indexedDB, locks = globalThis.navigator?.locks, now = Date.now() } = {}) {
  return withLock(locks, async () => {
    const record = await withStore(idb, 'readonly', (backups) => request(backups.get(id)));

    if (!record) {
      throw new Error('missing-backup');
    }

    const [tasks, logs] = await Promise.all([store.list(), store.logs()]);
    await withStore(idb, 'readwrite', (backups) => backups.put(createRecord(BEFORE_RESTORE, tasks, logs, now)));

    const restored = restoredData(record);
    await store.removeAll();
    await store.restore(restored.tasks, restored.logs);

    return { id, at: record.at, count: record.count };
  });
}
