import { describe, expect, it } from 'vitest';
import { BADGE_COLORS, badgeState, formatBadge } from '../../js/lib/badge.js';
import { DEFAULT_SETTINGS } from '../../js/lib/settings.js';
import { createTask, startTask } from '../../js/lib/tasks.js';

const T0 = Date.UTC(2026, 11, 3, 10, 0, 0);
const sec = (n) => n * 1000;
const running = (id, start, fields = {}) => startTask({ ...createTask({ name: id }, T0, id), ...fields }, start);
const state = (tasks, now, extra = {}) => badgeState(tasks, { settings: DEFAULT_SETTINGS, ...extra }, now);

describe('formatBadge', () => {
  it.each([
    [0, '0m'],
    [59, '0m'],
    [59 * 60 + 59, '59m'],
    [3600, '1:00'],
    [9 * 3600 + 59 * 60, '9:59'],
    [10 * 3600, '10h'],
    [5000 * 3600, '999h'],
    [-5, '0m'],
  ])('shows %i seconds as %s', (seconds, text) => {
    expect(formatBadge(seconds)).toBe(text);
  });

  it('rounds up for countdowns', () => {
    expect(formatBadge(61, true)).toBe('2m');
    expect(formatBadge(60, true)).toBe('1m');
  });
});

describe('badgeState', () => {
  it('is empty when nothing runs', () => {
    expect(state([createTask({ name: 'x' }, T0, 'x')], T0)).toMatchObject({ text: '', nextUpdate: null });
  });

  it('shows the time of the task started last and wakes at the next minute', () => {
    const tasks = [running('old', T0 - sec(7200)), running('new', T0, { time: 3600 })];
    expect(state(tasks, T0 + sec(90))).toEqual({ text: '1:01', color: BADGE_COLORS.running, nextUpdate: T0 + sec(120) });
  });

  it('shows the time left of a countdown', () => {
    const task = running('c', T0, { countdown: 1500 });
    expect(state([task], T0 + sec(30))).toEqual({ text: '25m', color: BADGE_COLORS.running, nextUpdate: T0 + sec(60) });
  });

  it('shows RUN when the time is turned off', () => {
    const settings = { ...DEFAULT_SETTINGS, badge_time: false };
    expect(badgeState([running('a', T0)], { settings }, T0)).toEqual({ text: 'RUN', color: BADGE_COLORS.running, nextUpdate: null });
  });

  it('turns orange while idle time waits for an answer', () => {
    expect(state([running('a', T0)], T0, { idlePending: true }).color).toBe(BADGE_COLORS.idle);
  });

  it('shows END when a countdown is over', () => {
    expect(state([], T0, { countdownDone: true })).toEqual({ text: 'END', color: BADGE_COLORS.done, nextUpdate: null });
  });
});
