import { beforeEach, describe, expect, it } from 'vitest';
import { TaskStore } from '../../js/lib/store.js';
import { createTask } from '../../js/lib/tasks.js';
import { createChromeStorage } from '../helpers/chrome-storage.js';

let storage;
let store;

const task = (id, fields = {}) => ({ ...createTask({ name: `Task ${id}` }, 1000, id), ...fields });

beforeEach(() => {
  storage = createChromeStorage();
  store = new TaskStore(storage);
});

describe('TaskStore', () => {
  it('saves, reads and removes tasks one key per task', async () => {
    await store.save([task('a'), task('b')]);

    expect(Object.keys(await storage.local.get(null)).sort()).toEqual(['task:a', 'task:b']);
    expect((await store.list()).map((t) => t.id).sort()).toEqual(['a', 'b']);
    expect((await store.get('a')).name).toBe('Task a');
    expect(await store.get('missing')).toBeNull();

    await store.remove(['a']);
    expect((await store.list()).map((t) => t.id)).toEqual(['b']);
  });

  it('ignores keys that are not tasks and repairs stored values', async () => {
    await storage.local.set({ sort_by: 'name', 'task:x': { name: 'X', time: 'oops' }, 'task:bad': null });
    expect(await store.list()).toEqual([expect.objectContaining({ id: 'x', name: 'X', time: 0 })]);
  });

  it('keeps session logs in local storage and removes them with the task', async () => {
    await store.save([task('a'), task('b')]);
    await store.addSessions([{ taskId: 'a', session: [1, 2] }, { taskId: 'a', session: [3, 4] }, { taskId: 'b', session: [5, 6] }]);
    expect(await store.logs()).toEqual({ a: [[1, 2], [3, 4]], b: [[5, 6]] });

    await store.remove(['a']);
    expect(await store.logs()).toEqual({ b: [[5, 6]] });

    await store.clearLogs(['b']);
    expect(await store.logs()).toEqual({});
  });

  it('replaces the session log of one task', async () => {
    await store.addSessions([{ taskId: 'a', session: [1, 2] }, { taskId: 'b', session: [5, 6] }]);

    await store.replaceSessions('a', [[1, 3], [4, 5]]);
    expect(await store.logs()).toEqual({ a: [[1, 3], [4, 5]], b: [[5, 6]] });

    await store.replaceSessions('a', []);
    expect(await storage.local.get(null)).toEqual({ 'log:b': [[5, 6]] });
  });

  it('restores deleted and reset tasks with their sessions', async () => {
    await store.save([task('a', { time: 90 }), task('b', { time: 30 })]);
    await store.addSessions([{ taskId: 'a', session: [1, 91] }]);
    const before = { tasks: await store.list(), logs: await store.logs() };

    await store.removeAll();
    await store.restore(before.tasks, before.logs);
    expect(await store.list()).toEqual(before.tasks);
    expect(await store.logs()).toEqual({ a: [[1, 91]] });

    // A session added after the snapshot goes again, as does a log the task did not have.
    await store.addSessions([{ taskId: 'a', session: [100, 110] }, { taskId: 'b', session: [100, 130] }]);
    await store.restore(before.tasks, before.logs);
    expect(await store.logs()).toEqual({ a: [[1, 91]] });
  });

  it('removeAll leaves settings alone', async () => {
    await storage.local.set({ sort_by: 'name' });
    await store.save([task('a')]);
    await store.addSessions([{ taskId: 'a', session: [1, 2] }]);

    await store.removeAll();
    expect(await storage.local.get(null)).toEqual({ sort_by: 'name' });
  });
});

describe('sync (issue #9)', () => {
  it('moves tasks to sync storage and merges them with other devices', async () => {
    await store.save([task('mine', { updatedAt: 5 }), task('both', { name: 'local copy', updatedAt: 1 })]);
    await storage.sync.set({
      'task:theirs': task('theirs'),
      'task:both': task('both', { name: 'synced copy', updatedAt: 9 }),
    });

    await store.setSyncEnabled(true);

    expect(await store.isSyncEnabled()).toBe(true);
    expect(Object.keys(await storage.local.get(null))).toEqual(['sync_enabled']);
    const tasks = Object.fromEntries((await store.list()).map((t) => [t.id, t.name]));
    expect(tasks).toEqual({ mine: 'Task mine', theirs: 'Task theirs', both: 'synced copy' });
  });

  it('writes to sync storage while sync is on', async () => {
    await store.setSyncEnabled(true);
    await store.save([task('a')]);
    expect(await storage.sync.get(null)).toHaveProperty('task:a');
    expect(await storage.local.get(null)).not.toHaveProperty('task:a');
  });

  it('keeps a local copy when sync is turned off and leaves synced data alone', async () => {
    await store.setSyncEnabled(true);
    await store.save([task('a')]);

    await store.setSyncEnabled(false);

    expect(await storage.local.get(null)).toHaveProperty('task:a');
    expect(await storage.sync.get(null)).toHaveProperty('task:a');
    expect(await store.isSyncEnabled()).toBe(false);
  });

  it('stays local and keeps every task when sync storage is full', async () => {
    const notes = 'x'.repeat(7000);
    await store.save(Array.from({ length: 20 }, (_, i) => task(`t${i}`, { notes })));

    await expect(store.setSyncEnabled(true)).rejects.toThrow(/QUOTA_BYTES/);

    expect(await store.isSyncEnabled()).toBe(false);
    expect(await store.list()).toHaveLength(20);
    expect(await storage.sync.get(null)).toEqual({});
  });

  it('reports an item that is too big for sync', async () => {
    await store.setSyncEnabled(true);
    await expect(store.save([task('big', { notes: 'x'.repeat(9000) })])).rejects.toThrow(/QUOTA_BYTES_PER_ITEM/);
  });

  it('fits a realistic task list in the sync quota', async () => {
    await store.setSyncEnabled(true);
    const tasks = Array.from({ length: 300 }, (_, i) => task(crypto.randomUUID(), {
      name: `Task number ${i}`, project: 'Some client project', rate: '50 EUR', notes: 'A short note about the task.',
    }));
    await expect(store.save(tasks)).resolves.toBeUndefined();
  });
});
