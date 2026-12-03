// Pure task logic: no DOM, no chrome.* calls, so all of it can be unit tested.
//
// Task shape (v3):
//   id         string   random UUID (unique across devices, needed for sync)
//   name       string
//   project    string
//   rate       string   hourly rate as typed by the user, e.g. "50 USD"
//   notes      string
//   time       number   seconds tracked in finished sessions
//   running    boolean
//   start      number   epoch ms of the last start (the current session start while running)
//   stoppedAt  number   epoch ms of the last stop, 0 if never stopped
//   countdown  number   seconds a session may last before it stops by itself, 0 for none (issue #16)
//   archived   boolean  hidden from the list unless archived tasks are shown
//   createdAt  number   epoch ms
//   updatedAt  number   epoch ms, newer wins when two copies are merged
//
// A session is [startSeconds, endSeconds] in epoch seconds.

import { startOfDay, startOfWeek } from './time.js';

export const newId = () => crypto.randomUUID();

const toNumber = (value, fallback = 0) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

const wholeSeconds = (value) => Math.max(0, Math.floor(toNumber(value)));

/** Returns a task with every field present and of the right type. */
export function normalizeTask(raw, now = Date.now()) {
  return {
    id: String(raw.id),
    name: String(raw.name ?? ''),
    project: String(raw.project ?? ''),
    rate: String(raw.rate ?? ''),
    notes: String(raw.notes ?? ''),
    time: wholeSeconds(raw.time),
    running: Boolean(raw.running),
    start: toNumber(raw.start, now),
    stoppedAt: toNumber(raw.stoppedAt),
    countdown: wholeSeconds(raw.countdown),
    archived: Boolean(raw.archived),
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
    countdown: fields.countdown,
    id,
    time: 0,
    running: false,
    start: now,
    stoppedAt: 0,
    archived: false,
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
  return { ...task, running: true, start: now, archived: false, updatedAt: now };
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
 * Applies edited fields. When `time` is given it becomes the new total. A running
 * task keeps its session start where possible, so the session history stays right.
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

  if (fields.countdown !== undefined) {
    next.countdown = wholeSeconds(fields.countdown);
  }

  if (fields.time !== undefined) {
    const total = wholeSeconds(fields.time);
    const session = sessionSeconds(task, now);

    if (total >= session) {
      next.time = total - session;
    } else {
      next.time = 0;
      next.start = now - total * 1000;
    }
  }

  return next;
}

/** Adds or subtracts seconds (the +5/−5 buttons). Never goes below zero. */
export function adjustTask(task, deltaSeconds, now = Date.now()) {
  if (deltaSeconds >= 0) {
    return { ...task, time: task.time + Math.floor(deltaSeconds), updatedAt: now };
  }

  let remove = Math.floor(-deltaSeconds);
  const fromTime = Math.min(task.time, remove);
  const next = { ...task, time: task.time - fromTime, updatedAt: now };
  remove -= fromTime;

  if (remove > 0 && task.running) {
    next.start = Math.min(now, task.start + remove * 1000);
  }

  return next;
}

/** Archives a task, stopping it first, or brings it back. */
export function archiveTask(task, archived, now = Date.now(), { minSeconds = 0 } = {}) {
  const { task: stopped, session } = archived ? stopTask(task, now, { minSeconds }) : { task, session: null };
  return { task: { ...stopped, archived, updatedAt: now }, session };
}

/**
 * Pause or resume, for the keyboard shortcut (issue #17): stops every running task,
 * or when nothing runs, starts again the task(s) stopped last. With `single` only one
 * task is resumed.
 */
export function toggleTimers(tasks, now = Date.now(), { minSeconds = 0, single = false } = {}) {
  const running = tasks.filter((task) => task.running);

  if (running.length > 0) {
    const results = running.map((task) => stopTask(task, now, { minSeconds }));
    return {
      tasks: results.map((result) => result.task),
      sessions: results.filter((result) => result.session).map((result) => ({ taskId: result.task.id, session: result.session })),
    };
  }

  const candidates = tasks.filter((task) => !task.archived);
  const lastStop = Math.max(0, ...candidates.map((task) => task.stoppedAt));
  let resume = candidates.filter((task) => lastStop > 0 && task.stoppedAt === lastStop);

  if (resume.length === 0 && candidates.length > 0) {
    resume = [candidates.reduce((latest, task) => (task.createdAt > latest.createdAt ? task : latest))];
  }

  if (single && resume.length > 1) {
    resume = [resume.reduce((latest, task) => (task.start > latest.start ? task : latest))];
  }

  return { tasks: resume.map((task) => startTask(task, now)), sessions: [] };
}

// ---------------------------------------------------------------------------
// Countdown (issue #16)

/** When the running countdown ends (epoch ms), or null. */
export function countdownEnd(task) {
  return task.running && task.countdown > 0 ? task.start + task.countdown * 1000 : null;
}

export function remainingSeconds(task, now = Date.now()) {
  return Math.max(0, task.countdown - sessionSeconds(task, now));
}

/** Stops every countdown that has ended, at the moment it ended. */
export function finishCountdowns(tasks, now = Date.now()) {
  const finished = tasks.filter((task) => {
    const end = countdownEnd(task);
    return end !== null && end <= now;
  });

  const results = finished.map((task) => stopTask(task, countdownEnd(task)));

  return {
    tasks: results.map((result) => result.task),
    sessions: results.filter((result) => result.session).map((result) => ({ taskId: result.task.id, session: result.session })),
  };
}

// ---------------------------------------------------------------------------
// Idle time

/**
 * Removes the time between `from` and `to` (epoch ms) from a task: from its finished
 * sessions and from the running one. Returns the new task and its new session list.
 */
export function removeInterval(task, sessions, from, to, now = Date.now()) {
  const fromSeconds = from / 1000;
  const toSeconds = to / 1000;
  let removed = 0;
  const kept = [];

  for (const [start, end] of sessions) {
    const overlapStart = Math.max(start, fromSeconds);
    const overlapEnd = Math.min(end, toSeconds);

    if (overlapEnd <= overlapStart) {
      kept.push([start, end]);
      continue;
    }

    removed += Math.round(overlapEnd - overlapStart);
    if (overlapStart > start) {
      kept.push([start, Math.floor(overlapStart)]);
    }
    if (end > overlapEnd) {
      kept.push([Math.ceil(overlapEnd), end]);
    }
  }

  const next = { ...task, time: Math.max(0, task.time - removed), updatedAt: now };

  // The running session: end it where the idle time began and continue from `to`.
  if (task.running && task.start < to && to <= now) {
    const cut = Math.max(task.start, from);
    const before = Math.floor((cut - task.start) / 1000);
    if (before > 0) {
      const startSeconds = Math.floor(task.start / 1000);
      kept.push([startSeconds, startSeconds + before]);
      next.time += before;
    }
    next.start = to;
  }

  return { task: next, sessions: kept.sort((a, b) => a[0] - b[0]) };
}

// ---------------------------------------------------------------------------
// Lists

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

/** Seconds tracked from `since` (epoch ms) until now: the session log plus running sessions. */
export function secondsSince(tasks, logs, since, now = Date.now()) {
  const from = since / 1000;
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

/** Seconds tracked since local midnight (issue #6). */
export function secondsToday(tasks, logs, now = Date.now()) {
  return secondsSince(tasks, logs, startOfDay(now), now);
}

/** Seconds tracked since the week began; `firstDay` is 1 for Monday … 7 for Sunday. */
export function secondsThisWeek(tasks, logs, now = Date.now(), firstDay = 1) {
  return secondsSince(tasks, logs, startOfWeek(now, firstDay), now);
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

export const projectKey = (project) => String(project ?? '').trim().toLowerCase();

/**
 * The color of a project: the one picked in the options, else a stable color
 * derived from the name, or null without a project (issue #14).
 */
export function projectColor(project, custom = {}) {
  const key = projectKey(project);

  if (key === '') {
    return null;
  }

  if (/^#[0-9a-f]{6}$/i.test(custom[key] ?? '')) {
    return custom[key];
  }

  let hash = 7;
  for (const char of key) {
    hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  }

  return PROJECT_COLORS[hash % PROJECT_COLORS.length];
}
