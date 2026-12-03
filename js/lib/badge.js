// What the toolbar icon shows: the running time, "RUN", or "END" when a countdown is over.

import { elapsed, remainingSeconds } from './tasks.js';

export const BADGE_COLORS = Object.freeze({ running: '#2e7d32', idle: '#ef6c00', done: '#c62828' });

/** Fits a duration in the four characters of a badge: 0m … 59m, 1:00 … 9:59, 10h … 999h. */
export function formatBadge(seconds, roundUp = false) {
  const value = Math.max(0, seconds);
  const minutes = roundUp ? Math.ceil(value / 60) : Math.floor(value / 60);

  if (minutes < 60) {
    return `${minutes}m`;
  }

  const hours = Math.floor(minutes / 60);
  return hours < 10 ? `${hours}:${String(minutes % 60).padStart(2, '0')}` : `${Math.min(hours, 999)}h`;
}

/**
 * @returns {{text: string, color: string, nextUpdate: number | null}} nextUpdate is when the
 * text changes next (epoch ms), so the service worker can sleep until then.
 */
export function badgeState(tasks, { settings, idlePending = false, countdownDone = false }, now = Date.now()) {
  if (countdownDone) {
    return { text: 'END', color: BADGE_COLORS.done, nextUpdate: null };
  }

  const running = tasks.filter((task) => task.running);

  if (running.length === 0) {
    return { text: '', color: BADGE_COLORS.running, nextUpdate: null };
  }

  const color = idlePending ? BADGE_COLORS.idle : BADGE_COLORS.running;

  if (!settings.badge_time) {
    return { text: 'RUN', color, nextUpdate: null };
  }

  const latest = running.reduce((a, b) => (b.start > a.start ? b : a));

  if (latest.countdown > 0) {
    const leftMs = latest.countdown * 1000 - (now - latest.start);
    return {
      text: formatBadge(remainingSeconds(latest, now), true),
      color,
      nextUpdate: leftMs > 0 ? now + (leftMs % 60000 || 60000) : null,
    };
  }

  const elapsedMs = latest.time * 1000 + Math.max(0, now - latest.start);
  return { text: formatBadge(elapsed(latest, now)), color, nextUpdate: now + 60000 - (elapsedMs % 60000) };
}
