// Task operations that read and write storage. Shared by the popup and the service worker.

import {
  adjustTask, archiveTask, finishCountdowns, removeInterval, startTask, stopTask, toggleTimers,
} from './tasks.js';

const withLock = (name, fn) => {
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(name, fn) : fn();
};

/** Starts or stops one task and records the finished session. */
export async function toggleTask(store, id, settings, now = Date.now()) {
  const task = await store.get(id);

  if (!task) {
    return;
  }

  if (task.running) {
    const result = stopTask(task, now, { minSeconds: settings.min_timer_seconds });
    await store.save([result.task]);
    if (result.session) {
      await store.addSessions([{ taskId: id, session: result.session }]);
    }
    return;
  }

  const changed = [startTask(task, now)];
  const sessions = [];

  // Single-task mode: starting one task stops the others.
  if (settings.single_task) {
    for (const other of await store.list()) {
      if (other.running && other.id !== id) {
        const result = stopTask(other, now, { minSeconds: settings.min_timer_seconds });
        changed.push(result.task);
        if (result.session) {
          sessions.push({ taskId: other.id, session: result.session });
        }
      }
    }
  }

  await store.save(changed);
  await store.addSessions(sessions);
}

/** Keyboard shortcut: pause everything that runs, or resume what was paused last. */
export async function toggleAll(store, settings, now = Date.now()) {
  const result = toggleTimers(await store.list(), now, { minSeconds: settings.min_timer_seconds, single: settings.single_task });
  await store.save(result.tasks);
  await store.addSessions(result.sessions);
  return result;
}

export async function adjust(store, id, deltaSeconds, now = Date.now()) {
  const task = await store.get(id);
  if (task) {
    await store.save([adjustTask(task, deltaSeconds, now)]);
  }
}

export async function setArchived(store, id, archived, settings, now = Date.now()) {
  const task = await store.get(id);

  if (!task) {
    return;
  }

  const result = archiveTask(task, archived, now, { minSeconds: settings.min_timer_seconds });
  await store.save([result.task]);
  if (result.session) {
    await store.addSessions([{ taskId: id, session: result.session }]);
  }
}

/**
 * Stops countdowns that are over. The popup and the service worker both call this; a
 * lock makes sure a session is recorded only once. Returns the stopped tasks.
 */
export function finishDueCountdowns(store, now = Date.now()) {
  return withLock('simple-time-tracker-countdown', async () => {
    const result = finishCountdowns(await store.list(), now);
    await store.save(result.tasks);
    await store.addSessions(result.sessions);
    return result.tasks;
  });
}

/** Removes idle time (see idle.js) from the tasks that ran during it. */
export async function discardIdle(store, pending, now = Date.now()) {
  const logs = await store.logs();

  for (const id of pending.taskIds) {
    const task = await store.get(id);
    if (task) {
      const result = removeInterval(task, logs[id] ?? [], pending.from, pending.to, now);
      await store.save([result.task]);
      await store.replaceSessions(id, result.sessions);
    }
  }
}
