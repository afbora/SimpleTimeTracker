import { describe, expect, it } from 'vitest';
import { idleTransition } from '../../js/lib/idle.js';
import { DEFAULT_SETTINGS } from '../../js/lib/settings.js';
import { createTask, startTask } from '../../js/lib/tasks.js';

const T0 = Date.UTC(2026, 11, 3, 10, 0, 0);
const MIN = 60_000;
const ON = { ...DEFAULT_SETTINGS, idle_detection: true, idle_minutes: 10 };
const running = (id) => startTask(createTask({ name: id }, T0, id), T0);
const stopped = (id) => createTask({ name: id }, T0, id);

describe('idleTransition', () => {
  it('is off by default', () => {
    expect(DEFAULT_SETTINGS.idle_detection).toBe(false);
    expect(idleTransition('idle', { tasks: [running('a')], settings: DEFAULT_SETTINGS }, T0)).toBeNull();
  });

  it('forgets a started idle time when detection is turned off', () => {
    const idleStarted = { from: T0, taskIds: ['a'] };
    expect(idleTransition('active', { tasks: [running('a')], settings: DEFAULT_SETTINGS, idleStarted }, T0)).toEqual({ set: {}, remove: ['idle_started'] });
  });

  it('dates "idle" back by the threshold and "locked" to now', () => {
    const tasks = [running('a'), stopped('b')];
    expect(idleTransition('idle', { tasks, settings: ON }, T0 + 30 * MIN)).toEqual({
      set: { idle_started: { from: T0 + 20 * MIN, taskIds: ['a'] } }, remove: [],
    });
    expect(idleTransition('locked', { tasks, settings: ON }, T0 + 30 * MIN).set.idle_started.from).toBe(T0 + 30 * MIN);
  });

  it('ignores idle time without running tasks or when already recorded', () => {
    expect(idleTransition('idle', { tasks: [stopped('a')], settings: ON }, T0)).toBeNull();
    const idleStarted = { from: T0, taskIds: ['a'] };
    expect(idleTransition('locked', { tasks: [running('a')], settings: ON, idleStarted }, T0 + MIN)).toBeNull();
  });

  it('asks about the idle time when the user is back', () => {
    const idleStarted = { from: T0, taskIds: ['a', 'b', 'c'] };
    const tasks = [running('a'), stopped('b'), running('d')];
    expect(idleTransition('active', { tasks, settings: ON, idleStarted }, T0 + 15 * MIN)).toEqual({
      set: { idle_pending: { from: T0, to: T0 + 15 * MIN, taskIds: ['a'] } }, remove: ['idle_started'],
    });
  });

  it('does not ask about a short lock or when the tasks were stopped', () => {
    const idleStarted = { from: T0, taskIds: ['a'] };
    expect(idleTransition('active', { tasks: [running('a')], settings: ON, idleStarted }, T0 + 2 * MIN)).toEqual({ set: {}, remove: ['idle_started'] });
    expect(idleTransition('active', { tasks: [stopped('a')], settings: ON, idleStarted }, T0 + 20 * MIN)).toEqual({ set: {}, remove: ['idle_started'] });
  });

  it('does nothing when active without a recorded idle time', () => {
    expect(idleTransition('active', { tasks: [running('a')], settings: ON }, T0)).toBeNull();
  });
});
