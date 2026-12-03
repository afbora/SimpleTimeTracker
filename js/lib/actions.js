// Task operations that read and write storage. Shared by the popup and the service worker.

import { startTask, stopTask, toggleTimers } from './tasks.js';

/** Starts or stops one task and records the finished session. */
export async function toggleTask(store, id, settings, now = Date.now()) {
  const task = await store.get(id);

  if (!task) {
    return;
  }

  if (!task.running) {
    await store.save([startTask(task, now)]);
    return;
  }

  const result = stopTask(task, now, { minSeconds: settings.min_timer_seconds });
  await store.save([result.task]);

  if (result.session) {
    await store.addSessions([{ taskId: id, session: result.session }]);
  }
}

/** Keyboard shortcut: pause everything that runs, or resume what was paused last. */
export async function toggleAll(store, settings, now = Date.now()) {
  const result = toggleTimers(await store.list(), now, { minSeconds: settings.min_timer_seconds });
  await store.save(result.tasks);
  await store.addSessions(result.sessions);
  return result;
}
