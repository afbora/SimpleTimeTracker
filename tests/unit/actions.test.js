import { beforeEach, describe, expect, it } from 'vitest';
import { adjust, discardIdle, finishDueCountdowns, setArchived, toggleAll, toggleTask } from '../../js/lib/actions.js';
import { DEFAULT_SETTINGS } from '../../js/lib/settings.js';
import { TaskStore } from '../../js/lib/store.js';
import { createTask, startTask } from '../../js/lib/tasks.js';
import { createChromeStorage } from '../helpers/chrome-storage.js';

const T0 = Date.UTC(2026, 11, 3, 10, 0, 0);
const S0 = T0 / 1000;
const SINGLE = { ...DEFAULT_SETTINGS, single_task: true };
let store;

beforeEach(async () => {
  store = new TaskStore(createChromeStorage());
  await store.save([createTask({ name: 'A' }, T0, 'a'), createTask({ name: 'B' }, T0 + 1, 'b')]);
});

describe('toggleTask', () => {
  it('starts, then stops and logs the session', async () => {
    await toggleTask(store, 'a', DEFAULT_SETTINGS, T0);
    expect((await store.get('a')).running).toBe(true);

    await toggleTask(store, 'a', DEFAULT_SETTINGS, T0 + 90_000);
    expect(await store.get('a')).toMatchObject({ running: false, time: 90 });
    expect(await store.logs()).toEqual({ a: [[T0 / 1000, T0 / 1000 + 90]] });
  });

  it('respects the minimum session length', async () => {
    const settings = { ...DEFAULT_SETTINGS, min_timer_seconds: 60 };
    await toggleTask(store, 'a', settings, T0);
    await toggleTask(store, 'a', settings, T0 + 30_000);
    expect((await store.get('a')).time).toBe(0);
    expect(await store.logs()).toEqual({});
  });

  it('ignores an unknown task', async () => {
    await expect(toggleTask(store, 'nope', DEFAULT_SETTINGS, T0)).resolves.toBeUndefined();
  });
});

describe('toggleAll', () => {
  it('pauses running tasks and resumes them', async () => {
    await toggleTask(store, 'a', DEFAULT_SETTINGS, T0);
    await toggleTask(store, 'b', DEFAULT_SETTINGS, T0);

    await toggleAll(store, DEFAULT_SETTINGS, T0 + 10_000);
    expect((await store.list()).some((t) => t.running)).toBe(false);
    expect(Object.keys(await store.logs()).sort()).toEqual(['a', 'b']);

    await toggleAll(store, DEFAULT_SETTINGS, T0 + 20_000);
    expect((await store.list()).every((t) => t.running)).toBe(true);
  });
});

describe('single-task mode', () => {
  it('stops the running task when another one starts', async () => {
    await toggleTask(store, 'a', SINGLE, T0);
    await toggleTask(store, 'b', SINGLE, T0 + 60_000);

    expect(await store.get('a')).toMatchObject({ running: false, time: 60 });
    expect((await store.get('b')).running).toBe(true);
    expect(await store.logs()).toEqual({ a: [[S0, S0 + 60]] });
  });

  it('lets tasks run side by side when it is off', async () => {
    await toggleTask(store, 'a', DEFAULT_SETTINGS, T0);
    await toggleTask(store, 'b', DEFAULT_SETTINGS, T0 + 60_000);
    expect((await store.list()).every((t) => t.running)).toBe(true);
  });

  it('resumes only one task with the keyboard shortcut', async () => {
    await toggleTask(store, 'a', DEFAULT_SETTINGS, T0);
    await toggleTask(store, 'b', DEFAULT_SETTINGS, T0 + 1000);
    await toggleAll(store, SINGLE, T0 + 10_000);

    await toggleAll(store, SINGLE, T0 + 20_000);
    expect((await store.list()).filter((t) => t.running).map((t) => t.id)).toEqual(['b']);
  });
});

describe('adjust', () => {
  it('adds and subtracts five minutes', async () => {
    await adjust(store, 'a', 300, T0);
    expect((await store.get('a')).time).toBe(300);

    await adjust(store, 'a', -600, T0);
    expect((await store.get('a')).time).toBe(0);
  });

  it('ignores an unknown task', async () => {
    await expect(adjust(store, 'nope', 300, T0)).resolves.toBeUndefined();
  });
});

describe('setArchived', () => {
  it('stops and archives a task, then brings it back', async () => {
    await toggleTask(store, 'a', DEFAULT_SETTINGS, T0);
    await setArchived(store, 'a', true, DEFAULT_SETTINGS, T0 + 50_000);

    expect(await store.get('a')).toMatchObject({ archived: true, running: false, time: 50 });
    expect(await store.logs()).toEqual({ a: [[S0, S0 + 50]] });

    await setArchived(store, 'a', false, DEFAULT_SETTINGS, T0 + 60_000);
    expect(await store.get('a')).toMatchObject({ archived: false, running: false, time: 50 });
  });
});

describe('finishDueCountdowns', () => {
  it('stops countdowns that are over, once', async () => {
    await store.save([startTask({ ...(await store.get('a')), countdown: 60 }, T0)]);

    expect(await finishDueCountdowns(store, T0 + 30_000)).toEqual([]);

    const finished = await finishDueCountdowns(store, T0 + 120_000);
    expect(finished.map((t) => t.id)).toEqual(['a']);
    expect(await store.get('a')).toMatchObject({ running: false, time: 60, stoppedAt: T0 + 60_000 });
    expect(await store.logs()).toEqual({ a: [[S0, S0 + 60]] });

    expect(await finishDueCountdowns(store, T0 + 130_000)).toEqual([]);
  });
});

describe('discardIdle', () => {
  it('removes the idle time from the running session and the session log', async () => {
    await store.save([startTask({ ...(await store.get('a')), time: 100 }, T0)]);
    await store.addSessions([{ taskId: 'a', session: [S0 - 100, S0] }]);

    await discardIdle(store, { from: T0 + 600_000, to: T0 + 1_200_000, taskIds: ['a', 'gone'] }, T0 + 1_300_000);

    expect(await store.get('a')).toMatchObject({ running: true, time: 700, start: T0 + 1_200_000 });
    expect(await store.logs()).toEqual({ a: [[S0 - 100, S0], [S0, S0 + 600]] });
  });

  it('removes idle time from a session that already ended', async () => {
    await toggleTask(store, 'b', DEFAULT_SETTINGS, T0);
    await toggleTask(store, 'b', DEFAULT_SETTINGS, T0 + 1_000_000);

    await discardIdle(store, { from: T0 + 200_000, to: T0 + 500_000, taskIds: ['b'] }, T0 + 1_100_000);

    expect((await store.get('b')).time).toBe(700);
    expect(await store.logs()).toEqual({ b: [[S0, S0 + 200], [S0 + 500, S0 + 1000]] });
  });
});
