import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  backupLabel, BEFORE_RESTORE, createRecord, dayId, idsToPrune, listBackups, restoreDailyBackup, restoredData,
  takeDailyBackup,
} from '../../js/lib/daily-backup.js';
import { TaskStore } from '../../js/lib/store.js';
import { createTask, elapsed } from '../../js/lib/tasks.js';
import { createChromeStorage } from '../helpers/chrome-storage.js';

// Tests run with TZ=UTC.
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 7, 9, 12, 0);

const task = (id, fields = {}) => ({ ...createTask({ name: `Task ${id}` }, NOW - 10 * DAY, id), ...fields });

let idb;
let store;

beforeEach(() => {
  idb = new IDBFactory();
  store = new TaskStore(createChromeStorage());
});

describe('helpers', () => {
  it('names a daily backup after its local date', () => {
    expect(dayId(NOW)).toBe('2026-12-07');
    expect(dayId(Date.UTC(2026, 11, 7, 23, 59))).toBe('2026-12-07');
  });

  it('keeps the newest days and the copy from before a restore', () => {
    const ids = ['2026-12-01', '2026-12-07', BEFORE_RESTORE, '2026-12-03', '2026-12-02', '2026-12-04', '2026-12-05', '2026-12-06', '2026-11-30'];
    expect(idsToPrune(ids)).toEqual(['2026-11-30']);
    expect(idsToPrune(ids, 6).sort()).toEqual(['2026-11-30', '2026-12-01']);
    expect(idsToPrune(['2026-12-07'])).toEqual([]);
  });

  it('sums the time of the tasks that are not archived', () => {
    const record = createRecord('x', [task('a', { time: 60 }), task('b', { time: 30, archived: true }), task('c', { running: true, start: NOW - 120_000 })], {}, NOW);
    expect(record).toMatchObject({ id: 'x', at: NOW, count: 3, seconds: 180 });
  });

  it('stops a task that was running when the backup was taken, at that moment', () => {
    const running = task('a', { time: 100, running: true, start: NOW - 60_000 });
    const { tasks, logs } = restoredData({ at: NOW, tasks: [running, task('b')], logs: { a: [[1, 2]] } });

    expect(tasks[0]).toMatchObject({ running: false, time: 160, stoppedAt: NOW });
    expect(elapsed(tasks[0], NOW + DAY)).toBe(160);
    expect(logs.a).toEqual([[1, 2], [NOW / 1000 - 60, NOW / 1000]]);
    expect(logs.b).toBeUndefined();
  });

  it('labels a backup by day and time', () => {
    expect(backupLabel(NOW - 60_000, 'en', NOW)).toBe('Today, 09:11 AM');
    expect(backupLabel(NOW - DAY, 'tr', NOW)).toBe('Dün, 09:12');
    expect(backupLabel(NOW - 4 * DAY, 'de', NOW)).toBe('Donnerstag, 3. Dezember, 09:12');
    expect(backupLabel(NOW - 2 * DAY, 'ru', NOW)).toBe('Суббота, 5 декабря, 09:12');
  });
});

describe('daily backups', () => {
  it('takes one backup a day and keeps the last seven', async () => {
    await store.save([task('a', { time: 60 })]);

    expect(await takeDailyBackup(store, { idb, now: NOW })).toMatchObject({ id: '2026-12-07', count: 1, seconds: 60 });
    expect(await takeDailyBackup(store, { idb, now: NOW + 3_600_000 })).toBeNull();

    for (let day = 1; day <= 8; day++) {
      await takeDailyBackup(store, { idb, now: NOW + day * DAY });
    }

    const backups = await listBackups({ idb });
    expect(backups.map((backup) => backup.id)).toEqual(['2026-12-15', '2026-12-14', '2026-12-13', '2026-12-12', '2026-12-11', '2026-12-10', '2026-12-09']);
    expect(backups[0]).not.toHaveProperty('tasks');
  });

  it('goes back to a day and keeps what was there to go back again', async () => {
    await store.save([task('a', { time: 60 })]);
    await store.addSessions([{ taskId: 'a', session: [1, 61] }]);
    await takeDailyBackup(store, { idb, now: NOW });

    // Later that day: a new task, and the old one deleted.
    await store.save([task('b', { time: 30 })]);
    await store.remove(['a']);

    await restoreDailyBackup(store, '2026-12-07', { idb, now: NOW + 3_600_000 });
    expect((await store.list()).map((item) => item.id)).toEqual(['a']);
    expect(await store.logs()).toEqual({ a: [[1, 61]] });

    const backups = await listBackups({ idb });
    expect(backups.map((backup) => backup.id)).toEqual([BEFORE_RESTORE, '2026-12-07']);

    await restoreDailyBackup(store, BEFORE_RESTORE, { idb, now: NOW + 7_200_000 });
    expect((await store.list()).map((item) => item.id)).toEqual(['b']);
  });

  it('refuses a backup that is not there', async () => {
    await expect(restoreDailyBackup(store, '2020-01-01', { idb })).rejects.toThrow('missing-backup');
  });
});
