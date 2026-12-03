// Idle detection (optional, off by default). The service worker records when the
// computer went idle while timers ran; back at the computer, the popup offers to
// remove that time.
//
//   idle_started  { from, taskIds }       while the computer is idle or locked
//   idle_pending  { from, to, taskIds }   waiting for "remove" or "keep" in the popup

export const IDLE_MINUTES = [5, 10, 15, 30, 60];

/**
 * Works out what to store when chrome.idle reports a new state.
 * @returns {{set: object, remove: string[]} | null} null when nothing changes
 */
export function idleTransition(state, { tasks, settings, idleStarted }, now = Date.now()) {
  if (!settings.idle_detection) {
    return idleStarted ? { set: {}, remove: ['idle_started'] } : null;
  }

  const thresholdMs = settings.idle_minutes * 60_000;
  const running = tasks.filter((task) => task.running);

  if (state === 'idle' || state === 'locked') {
    if (idleStarted || running.length === 0) {
      return null;
    }
    // "idle" fires after the threshold without input; "locked" fires right away.
    const from = state === 'idle' ? now - thresholdMs : now;
    return { set: { idle_started: { from, taskIds: running.map((task) => task.id) } }, remove: [] };
  }

  if (state === 'active' && idleStarted) {
    const taskIds = running.filter((task) => idleStarted.taskIds.includes(task.id)).map((task) => task.id);

    if (taskIds.length === 0 || now - idleStarted.from < thresholdMs) {
      return { set: {}, remove: ['idle_started'] };
    }

    return { set: { idle_pending: { from: idleStarted.from, to: now, taskIds } }, remove: ['idle_started'] };
  }

  return null;
}
