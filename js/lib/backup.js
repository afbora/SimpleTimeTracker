// JSON backup and restore of tasks and their session history.

import { mergeTasks, normalizeTask } from './tasks.js';

export const BACKUP_APP = 'SimpleTimeTracker';
export const BACKUP_VERSION = 1;

export function createBackup(tasks, logs, now = Date.now()) {
  return JSON.stringify({ app: BACKUP_APP, version: BACKUP_VERSION, exportedAt: new Date(now).toISOString(), tasks, logs }, null, 2);
}

const isSession = (value) => Array.isArray(value)
  && value.length === 2
  && value.every(Number.isFinite)
  && value[0] <= value[1];

/** Parses a backup file; throws when the text is not a Simple Time Tracker backup. */
export function parseBackup(text, now = Date.now()) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('invalid-backup');
  }

  if (data?.app !== BACKUP_APP || !Array.isArray(data.tasks)) {
    throw new Error('invalid-backup');
  }

  const tasks = data.tasks
    .filter((task) => task && typeof task === 'object' && typeof task.id === 'string' && task.id !== '')
    .map((task) => normalizeTask(task, now));

  const ids = new Set(tasks.map((task) => task.id));
  const logs = {};

  for (const [id, sessions] of Object.entries(data.logs ?? {})) {
    if (ids.has(id) && Array.isArray(sessions)) {
      logs[id] = sessions.filter(isSession);
    }
  }

  return { tasks, logs };
}

/** Restores on top of what exists: tasks merge by id (newer wins), sessions are de-duplicated. */
export function mergeBackup(current, backup) {
  const tasks = mergeTasks(current.tasks, backup.tasks);
  const logs = { ...current.logs };

  for (const [id, sessions] of Object.entries(backup.logs)) {
    const seen = new Set((logs[id] ?? []).map((session) => session.join('-')));
    logs[id] = [...(logs[id] ?? []), ...sessions.filter((session) => !seen.has(session.join('-')))];
  }

  return { tasks, logs };
}
