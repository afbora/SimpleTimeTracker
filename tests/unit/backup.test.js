import { describe, expect, it } from 'vitest';
import { createBackup, mergeBackup, parseBackup } from '../../js/lib/backup.js';
import { createTask } from '../../js/lib/tasks.js';

const task = (id, fields = {}) => ({ ...createTask({ name: id }, 1000, id), ...fields });

describe('backup', () => {
  it('round-trips tasks and sessions', () => {
    const tasks = [task('a', { time: 60 }), task('b')];
    const logs = { a: [[1, 61]] };
    expect(parseBackup(createBackup(tasks, logs))).toEqual({ tasks, logs });
  });

  it.each(['not json', '{}', '{"app":"Other","tasks":[]}', '{"app":"SimpleTimeTracker"}'])('rejects %j', (text) => {
    expect(() => parseBackup(text)).toThrow('invalid-backup');
  });

  it('drops broken tasks and sessions', () => {
    const text = JSON.stringify({
      app: 'SimpleTimeTracker',
      tasks: [{ id: 'a', name: 'A' }, { name: 'no id' }, null],
      logs: { a: [[1, 2], [5, 3], 'x', [1, 2, 3]], ghost: [[1, 2]] },
    });
    const backup = parseBackup(text);
    expect(backup.tasks.map((t) => t.id)).toEqual(['a']);
    expect(backup.logs).toEqual({ a: [[1, 2]] });
  });

  it('merges without duplicating sessions', () => {
    const current = { tasks: [task('a', { updatedAt: 5, name: 'current' })], logs: { a: [[1, 2]] } };
    const backup = { tasks: [task('a', { updatedAt: 1, name: 'old' }), task('b')], logs: { a: [[1, 2], [3, 4]], b: [[5, 6]] } };
    const merged = mergeBackup(current, backup);
    expect(merged.tasks.map((t) => [t.id, t.name])).toEqual([['a', 'current'], ['b', 'b']]);
    expect(merged.logs).toEqual({ a: [[1, 2], [3, 4]], b: [[5, 6]] });
  });
});
