import { beforeEach, describe, expect, it } from 'vitest';
import { toggleAll, toggleTask } from '../../js/lib/actions.js';
import { DEFAULT_SETTINGS } from '../../js/lib/settings.js';
import { TaskStore } from '../../js/lib/store.js';
import { createTask } from '../../js/lib/tasks.js';
import { createChromeStorage } from '../helpers/chrome-storage.js';

const T0 = Date.UTC(2026, 11, 3, 10, 0, 0);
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
