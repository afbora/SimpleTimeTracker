// Persistence on chrome.storage.
//
//   task:<id>   one key per task, in storage.local or, with sync on, in storage.sync.
//               One key per task keeps each item far below the 8 KB sync item limit and
//               lets Chrome resolve concurrent edits per task.
//   log:<id>    the task's finished sessions, always in storage.local (sync quota is 100 KB).
//   settings    plain keys in storage.local (see settings.js).

import { mergeTasks, normalizeTask } from './tasks.js';

export const TASK_PREFIX = 'task:';
export const LOG_PREFIX = 'log:';

export const taskKey = (id) => TASK_PREFIX + id;
export const logKey = (id) => LOG_PREFIX + id;
export const isTaskKey = (key) => key.startsWith(TASK_PREFIX);
export const isLogKey = (key) => key.startsWith(LOG_PREFIX);

const tasksIn = (items) => Object.entries(items)
  .filter(([key, value]) => isTaskKey(key) && value && typeof value === 'object')
  .map(([key, value]) => normalizeTask({ ...value, id: key.slice(TASK_PREFIX.length) }));

/** Storage entries for tasks. The id lives in the key only, which saves sync quota. */
export const taskEntries = (tasks) => Object.fromEntries(tasks.map(({ id, ...task }) => [taskKey(id), task]));

export class TaskStore {
  /** @param {{local: chrome.storage.StorageArea, sync: chrome.storage.StorageArea}} storage */
  constructor(storage) {
    this.local = storage.local;
    this.sync = storage.sync;
  }

  async isSyncEnabled() {
    const { sync_enabled: enabled } = await this.local.get({ sync_enabled: false });
    return Boolean(enabled);
  }

  /** The storage area tasks are kept in right now. */
  async area() {
    return (await this.isSyncEnabled()) ? this.sync : this.local;
  }

  async list() {
    return tasksIn(await (await this.area()).get(null));
  }

  async get(id) {
    const key = taskKey(id);
    const items = await (await this.area()).get(key);
    return items[key] ? normalizeTask({ ...items[key], id }) : null;
  }

  async save(tasks) {
    if (tasks.length > 0) {
      await (await this.area()).set(taskEntries(tasks));
    }
  }

  async remove(ids) {
    if (ids.length > 0) {
      await (await this.area()).remove(ids.map(taskKey));
      await this.local.remove(ids.map(logKey));
    }
  }

  async removeAll() {
    const area = await this.area();
    const taskKeys = Object.keys(await area.get(null)).filter(isTaskKey);
    const logKeys = Object.keys(await this.local.get(null)).filter(isLogKey);

    if (taskKeys.length > 0) {
      await area.remove(taskKeys);
    }
    if (logKeys.length > 0) {
      await this.local.remove(logKeys);
    }
  }

  /** @returns {Promise<Record<string, Array<[number, number]>>>} sessions by task id */
  async logs() {
    const items = await this.local.get(null);
    return Object.fromEntries(Object.entries(items)
      .filter(([key, value]) => isLogKey(key) && Array.isArray(value))
      .map(([key, value]) => [key.slice(LOG_PREFIX.length), value]));
  }

  /** @param {Array<{taskId: string, session: [number, number]}>} entries */
  async addSessions(entries) {
    if (entries.length === 0) {
      return;
    }

    const keys = [...new Set(entries.map((entry) => logKey(entry.taskId)))];
    const current = await this.local.get(keys);

    for (const { taskId, session } of entries) {
      const key = logKey(taskId);
      current[key] = [...(current[key] ?? []), session];
    }

    await this.local.set(current);
  }

  async clearLogs(ids) {
    if (ids.length > 0) {
      await this.local.remove(ids.map(logKey));
    }
  }

  /**
   * Writes tasks back with their sessions as they were, e.g. to undo a delete or a
   * reset. `logs` holds the sessions by task id; a task without any loses its log.
   */
  async restore(tasks, logs) {
    await this.save(tasks);

    const keep = tasks.filter((task) => logs[task.id]?.length > 0);
    const empty = tasks.filter((task) => !(logs[task.id]?.length > 0));

    if (keep.length > 0) {
      await this.local.set(Object.fromEntries(keep.map((task) => [logKey(task.id), logs[task.id]])));
    }
    await this.clearLogs(empty.map((task) => task.id));
  }

  async replaceSessions(id, sessions) {
    if (sessions.length > 0) {
      await this.local.set({ [logKey(id)]: sessions });
    } else {
      await this.local.remove(logKey(id));
    }
  }

  /**
   * Moves tasks between local and sync storage. Turning sync on merges this device's
   * tasks into what other devices already synced; if sync storage is full it throws and
   * nothing changes. Turning it off keeps a local copy and leaves synced data alone.
   */
  async setSyncEnabled(enabled) {
    if (enabled === (await this.isSyncEnabled())) {
      return;
    }

    if (enabled) {
      const localItems = await this.local.get(null);
      const merged = mergeTasks(tasksIn(await this.sync.get(null)), tasksIn(localItems));

      if (merged.length > 0) {
        await this.sync.set(taskEntries(merged));
      }

      await this.local.set({ sync_enabled: true });
      const localTaskKeys = Object.keys(localItems).filter(isTaskKey);
      if (localTaskKeys.length > 0) {
        await this.local.remove(localTaskKeys);
      }
    } else {
      const synced = tasksIn(await this.sync.get(null));
      await this.local.set({ ...taskEntries(synced), sync_enabled: false });
    }
  }
}
