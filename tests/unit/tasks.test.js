import { describe, expect, it } from 'vitest';
import {
  createTask, elapsed, groupByProject, mergeTasks, normalizeTask, projectColor, resetTask, secondsToday,
  sortTasks, startTask, stopTask, toggleTimers, totalSeconds, updateTask,
} from '../../js/lib/tasks.js';

const T0 = Date.UTC(2026, 11, 3, 10, 0, 0);
const sec = (n) => n * 1000;

const make = (fields = {}, now = T0) => ({ ...createTask({ name: 'Task', ...fields }, now, fields.id ?? 'id-' + Math.random()), ...fields });

describe('createTask / normalizeTask', () => {
  it('creates a stopped task with trimmed text', () => {
    const task = createTask({ name: '  Write docs ', project: ' Acme ' }, T0, 'abc');
    expect(task).toEqual({
      id: 'abc', name: 'Write docs', project: 'Acme', rate: '', notes: '',
      time: 0, running: false, start: T0, stoppedAt: 0, createdAt: T0, updatedAt: T0,
    });
  });

  it('repairs broken values', () => {
    const task = normalizeTask({ id: 7, time: NaN, running: 1, start: 'x' }, T0);
    expect(task).toMatchObject({ id: '7', name: '', time: 0, running: true, start: T0 });
  });
});

describe('start, stop and elapsed', () => {
  it('counts the running session on top of the stored time', () => {
    const task = startTask(make({ time: 100 }), T0);
    expect(task.running).toBe(true);
    expect(elapsed(task, T0 + sec(30))).toBe(130);
  });

  it('starting a running task changes nothing', () => {
    const task = startTask(make(), T0);
    expect(startTask(task, T0 + sec(50))).toBe(task);
  });

  it('stopping adds the session and records it', () => {
    const task = startTask(make({ time: 100 }), T0);
    const { task: stopped, session } = stopTask(task, T0 + sec(61));
    expect(stopped).toMatchObject({ running: false, time: 161, stoppedAt: T0 + sec(61) });
    expect(session).toEqual([T0 / 1000, T0 / 1000 + 61]);
  });

  it('stopping a stopped task changes nothing', () => {
    const task = make({ time: 5 });
    expect(stopTask(task, T0)).toEqual({ task, session: null });
  });

  it('drops sessions shorter than the minimum (issue #19)', () => {
    const task = startTask(make({ time: 100 }), T0);
    const short = stopTask(task, T0 + sec(20), { minSeconds: 30 });
    expect(short.task).toMatchObject({ running: false, time: 100 });
    expect(short.session).toBeNull();

    const long = stopTask(task, T0 + sec(30), { minSeconds: 30 });
    expect(long.task.time).toBe(130);
  });

  it('ignores a start time from a device whose clock is ahead', () => {
    const task = startTask(make({ time: 10 }), T0 + sec(5));
    expect(elapsed(task, T0)).toBe(10);
    expect(stopTask(task, T0).session).toBeNull();
  });
});

describe('resetTask', () => {
  it('zeroes a stopped task', () => {
    expect(resetTask(make({ time: 500 }), T0 + 1).time).toBe(0);
  });

  it('restarts a running task from zero (v2 left the old start, so it never showed 0)', () => {
    const running = startTask(make({ time: 500 }), T0);
    const reset = resetTask(running, T0 + sec(100));
    expect(reset.running).toBe(true);
    expect(elapsed(reset, T0 + sec(100))).toBe(0);
    expect(elapsed(reset, T0 + sec(110))).toBe(10);
  });
});

describe('updateTask', () => {
  it('updates text fields', () => {
    const task = updateTask(make(), { name: ' New ', project: 'P', rate: '50', notes: ' keep spaces ' }, T0 + 1);
    expect(task).toMatchObject({ name: 'New', project: 'P', rate: '50', notes: ' keep spaces ', updatedAt: T0 + 1 });
  });

  it('sets a new total; a running task keeps counting from it', () => {
    const running = startTask(make({ time: 100 }), T0);
    const edited = updateTask(running, { time: 3600 }, T0 + sec(40));
    expect(elapsed(edited, T0 + sec(40))).toBe(3600);
    expect(elapsed(edited, T0 + sec(45))).toBe(3605);
  });
});

describe('toggleTimers (keyboard shortcut, issue #17)', () => {
  it('pauses every running task', () => {
    const a = startTask(make({ id: 'a' }), T0);
    const b = startTask(make({ id: 'b' }), T0);
    const c = make({ id: 'c' });
    const result = toggleTimers([a, b, c], T0 + sec(10));
    expect(result.tasks.map((t) => [t.id, t.running])).toEqual([['a', false], ['b', false]]);
    expect(result.sessions).toHaveLength(2);
  });

  it('resumes the tasks paused last', () => {
    const paused = toggleTimers([startTask(make({ id: 'a' }), T0), startTask(make({ id: 'b' }), T0)], T0 + sec(10)).tasks;
    const older = { ...make({ id: 'c' }), stoppedAt: T0 - sec(100) };
    const result = toggleTimers([...paused, older], T0 + sec(20));
    expect(result.tasks.map((t) => t.id).sort()).toEqual(['a', 'b']);
    expect(result.tasks.every((t) => t.running)).toBe(true);
  });

  it('starts the newest task when none was ever stopped', () => {
    const result = toggleTimers([make({ id: 'old' }, T0), make({ id: 'new' }, T0 + 5)], T0 + sec(1));
    expect(result.tasks.map((t) => t.id)).toEqual(['new']);
  });

  it('does nothing without tasks', () => {
    expect(toggleTimers([], T0)).toEqual({ tasks: [], sessions: [] });
  });
});

describe('sortTasks', () => {
  const tasks = [
    make({ id: '1', name: 'banana', project: 'b', createdAt: 1, start: 30, time: 5 }),
    make({ id: '2', name: 'Apple', project: 'a', createdAt: 2, start: 10, time: 50, running: true }),
    make({ id: '3', name: 'cherry', project: 'c', createdAt: 3, start: 20, time: 1 }),
  ];
  const ids = (list) => list.map((t) => t.id);

  it('defaults to creation order', () => {
    expect(ids(sortTasks(tasks, {}))).toEqual(['1', '2', '3']);
  });

  it.each([
    ['name', 'asc', ['2', '1', '3']],
    ['name', 'desc', ['3', '1', '2']],
    ['project', 'asc', ['2', '1', '3']],
    ['start', 'asc', ['2', '3', '1']],
    ['id', 'desc', ['3', '2', '1']],
  ])('sorts by %s %s', (sortBy, direction, expected) => {
    expect(ids(sortTasks(tasks, { sort_by: sortBy, sort_direction: direction }))).toEqual(expected);
  });

  it('sorts by time including the running session', () => {
    const now = T0 + sec(1000);
    expect(ids(sortTasks(tasks, { sort_by: 'time', sort_direction: 'desc' }, now))[0]).toBe('2');
  });

  it('puts running tasks first with dynamic ordering', () => {
    expect(ids(sortTasks(tasks, { dynamic_tasks: true, sort_by: 'name', sort_direction: 'desc' }))).toEqual(['2', '3', '1']);
  });

  it('falls back to creation order for an unknown field', () => {
    expect(ids(sortTasks(tasks, { sort_by: 'nope' }))).toEqual(['1', '2', '3']);
  });
});

describe('groupByProject (issue #10)', () => {
  it('groups in project order with tasks without a project last', () => {
    const groups = groupByProject([
      make({ id: '1', project: 'Beta' }),
      make({ id: '2', project: '' }),
      make({ id: '3', project: 'alpha' }),
      make({ id: '4', project: 'Beta' }),
    ]);
    expect(groups.map((g) => [g.project, g.tasks.map((t) => t.id)])).toEqual([
      ['alpha', ['3']],
      ['Beta', ['1', '4']],
      ['', ['2']],
    ]);
  });
});

describe('totals', () => {
  it('adds up all tasks including running sessions', () => {
    const tasks = [make({ time: 100 }), startTask(make({ time: 50 }), T0)];
    expect(totalSeconds(tasks, T0 + sec(10))).toBe(160);
  });

  it('counts only time since local midnight for today (issue #6)', () => {
    const midnight = Date.UTC(2026, 11, 3) / 1000;
    const logs = {
      a: [[midnight - 600, midnight + 300], [midnight + 1000, midnight + 1100]],
      b: [[midnight - 5000, midnight - 4000]],
    };
    const running = startTask(make(), (midnight + 2000) * 1000);
    expect(secondsToday([running], logs, (midnight + 2060) * 1000)).toBe(300 + 100 + 60);
  });
});

describe('mergeTasks', () => {
  it('keeps the newest copy of each task', () => {
    const a1 = make({ id: 'a', name: 'old', updatedAt: 1 });
    const a2 = make({ id: 'a', name: 'new', updatedAt: 2 });
    const b = make({ id: 'b', updatedAt: 1 });
    const merged = mergeTasks([a2, b], [a1]);
    expect(merged.map((t) => [t.id, t.name])).toEqual([['a', 'new'], ['b', 'Task']]);
  });
});

describe('projectColor (issue #14)', () => {
  it('is stable, case-insensitive and empty without a project', () => {
    expect(projectColor('Acme')).toBe(projectColor(' acme '));
    expect(projectColor('Acme')).toMatch(/^#[0-9a-f]{6}$/);
    expect(projectColor('')).toBeNull();
  });
});
