// Pure task logic: no DOM, no chrome.* calls, so all of it can be unit tested.
//
// Task shape (v3):
//   id         string   random UUID (unique across devices, needed for sync)
//   name       string
//   project    string
//   rate       string   hourly rate as typed by the user
//   notes      string
//   time       number   seconds tracked in finished sessions
//   running    boolean
//   start      number   epoch ms of the last start (the current session start while running)
//   stoppedAt  number   epoch ms of the last stop, 0 if never stopped
//   createdAt  number   epoch ms
//   updatedAt  number   epoch ms, newer wins when two copies are merged
//
// A session is [startSeconds, endSeconds] in epoch seconds.

import { startOfDay } from './time.js';

export const newId = () => crypto.randomUUID();

const toNumber = (value, fallback = 0) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

/** Returns a task with every field present and of the right type. */
export function normalizeTask(raw, now = Date.now()) {
  return {
    id: String(raw.id),
    name: String(raw.name ?? ''),
    project: String(raw.project ?? ''),
    rate: String(raw.rate ?? ''),
    notes: String(raw.notes ?? ''),
    time: Math.max(0, Math.floor(toNumber(raw.time))),
    running: Boolean(raw.running),
    start: toNumber(raw.start, now),
    stoppedAt: toNumber(raw.stoppedAt),
    createdAt: toNumber(raw.createdAt),
    updatedAt: toNumber(raw.updatedAt),
  };
}

export function createTask(fields, now = Date.now(), id = newId()) {
  return normalizeTask({
    name: fields.name?.trim(),
    project: fields.project?.trim(),
    rate: fields.rate?.trim(),
    notes: fields.notes,
    id,
    time: 0,
    running: false,
    start: now,
    stoppedAt: 0,
    createdAt: now,
    updatedAt: now,
  }, now);
}

/** Seconds of the current session; never negative, even if another device's clock is ahead. */
export function sessionSeconds(task, now = Date.now()) {
  return task.running ? Math.max(0, Math.floor((now - task.start) / 1000)) : 0;
}

/** Total seconds including the running session. */
export function elapsed(task, now = Date.now()) {
  return task.time + sessionSeconds(task, now);
}

export function startTask(task, now = Date.now()) {
  if (task.running) {
    return task;
  }
  return { ...task, running: true, start: now, updatedAt: now };
}

/**
 * Stops a running task. Sessions shorter than `minSeconds` are thrown away, so the
 * task goes back to the time it had before it was started (issue #19).
 */
export function stopTask(task, now = Date.now(), { minSeconds = 0 } = {}) {
  if (!task.running) {
    return { task, session: null };
  }

  const seconds = sessionSeconds(task, now);
  const keep = seconds > 0 && seconds >= minSeconds;
  const startSeconds = Math.floor(task.start / 1000);

  return {
    task: {
      ...task,
      running: false,
      time: keep ? task.time + seconds : task.time,
      stoppedAt: now,
      updatedAt: now,
    },
    session: keep ? [startSeconds, startSeconds + seconds] : null,
  };
}

/** Sets the time to zero. A running task keeps running from now. */
export function resetTask(task, now = Date.now()) {
  return { ...task, time: 0, start: now, updatedAt: now };
}

/**
 * Applies edited fields. When `time` is given it becomes the new total; a running
 * task then continues counting from that total.
 */
export function updateTask(task, fields, now = Date.now()) {
  const next = { ...task, updatedAt: now };

  for (const key of ['name', 'project', 'rate']) {
    if (fields[key] !== undefined) {
      next[key] = String(fields[key]).trim();
    }
  }

  if (fields.notes !== undefined) {
    next.notes = String(fields.notes);
  }

  if (fields.time !== undefined) {
    next.time = Math.max(0, Math.floor(fields.time));
    if (task.running) {
      next.start = now;
    }
  }

  return next;
}

/**
 * Pause or resume, for the keyboard shortcut (issue #17): stops every running task,
 * or when nothing runs, starts again the task(s) stopped last.
 */
export function toggleTimers(tasks, now = Date.now(), { minSeconds = 0 } = {}) {
  const running = tasks.filter((task) => task.running);

  if (running.length > 0) {
    const results = running.map((task) => stopTask(task, now, { minSeconds }));
    return {
      tasks: results.map((result) => result.task),
      sessions: results.filter((result) => result.session).map((result) => ({ taskId: result.task.id, session: result.session })),
    };
  }

  const lastStop = Math.max(0, ...tasks.map((task) => task.stoppedAt));
  let resume = tasks.filter((task) => lastStop > 0 && task.stoppedAt === lastStop);

  if (resume.length === 0 && tasks.length > 0) {
    resume = [tasks.reduce((latest, task) => (task.createdAt > latest.createdAt ? task : latest))];
  }

  return { tasks: resume.map((task) => startTask(task, now)), sessions: [] };
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

const SORTERS = {
  id: (a, b) => a.createdAt - b.createdAt,
  name: (a, b) => collator.compare(a.name, b.name),
  project: (a, b) => collator.compare(a.project, b.project),
  start: (a, b) => a.start - b.start,
  time: (a, b, now) => elapsed(a, now) - elapsed(b, now),
};

/** Sorts with the v2 option names: sort_by, sort_direction and dynamic_tasks (running first). */
export function sortTasks(tasks, settings = {}, now = Date.now()) {
  const compare = SORTERS[settings.sort_by] ?? SORTERS.id;
  const direction = settings.sort_direction === 'desc' ? -1 : 1;

  return [...tasks].sort((a, b) => (settings.dynamic_tasks ? Number(b.running) - Number(a.running) : 0)
    || direction * compare(a, b, now)
    || a.createdAt - b.createdAt
    || a.id.localeCompare(b.id));
}

/** Groups already sorted tasks by project; tasks without a project come last (issue #10). */
export function groupByProject(sortedTasks) {
  const groups = new Map();

  for (const task of sortedTasks) {
    const project = task.project.trim();
    if (!groups.has(project)) {
      groups.set(project, []);
    }
    groups.get(project).push(task);
  }

  return [...groups]
    .map(([project, tasks]) => ({ project, tasks }))
    .sort((a, b) => (a.project === '') - (b.project === '') || collator.compare(a.project, b.project));
}

export function totalSeconds(tasks, now = Date.now()) {
  return tasks.reduce((sum, task) => sum + elapsed(task, now), 0);
}

const overlap = (start, end, from, to) => Math.max(0, Math.min(end, to) - Math.max(start, from));

/** Seconds tracked since local midnight, from the session log plus running sessions (issue #6). */
export function secondsToday(tasks, logs, now = Date.now()) {
  const from = startOfDay(now) / 1000;
  const to = now / 1000;
  let sum = 0;

  for (const sessions of Object.values(logs)) {
    for (const [start, end] of sessions) {
      sum += overlap(start, end, from, to);
    }
  }

  for (const task of tasks) {
    if (task.running) {
      sum += overlap(task.start / 1000, to, from, to);
    }
  }

  return Math.floor(sum);
}

/** Merges two task lists by id; the copy changed last wins. */
export function mergeTasks(...lists) {
  const byId = new Map();

  for (const task of lists.flat()) {
    const current = byId.get(task.id);
    if (!current || task.updatedAt > current.updatedAt) {
      byId.set(task.id, task);
    }
  }

  return [...byId.values()];
}

const PROJECT_COLORS = ['#e57373', '#f06292', '#ba68c8', '#7986cb', '#4fc3f7', '#4db6ac', '#aed581', '#ffb74d', '#a1887f', '#90a4ae'];

/** A stable color for a project name, or null without a project (issue #14). */
export function projectColor(project) {
  const name = String(project ?? '').trim().toLowerCase();

  if (name === '') {
    return null;
  }

  let hash = 7;
  for (const char of name) {
    hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  }

  return PROJECT_COLORS[hash % PROJECT_COLORS.length];
}
