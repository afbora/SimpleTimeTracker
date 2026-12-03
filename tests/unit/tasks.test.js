import { describe, expect, it } from 'vitest';
import {
  adjustTask, archiveTask, countdownEnd, createTask, elapsed, finishCountdowns, groupByProject, mergeTasks,
  normalizeTask, projectColor, remainingSeconds, removeInterval, resetTask, secondsThisWeek, secondsToday, sortTasks, startTask,
  stopTask, toggleTimers, totalSeconds, updateTask,
} from '../../js/lib/tasks.js';

const T0 = Date.UTC(2026, 11, 3, 10, 0, 0);
const sec = (n) => n * 1000;

const make = (fields = {}, now = T0) => ({ ...createTask({ name: 'Task', ...fields }, now, fields.id ?? 'id-' + Math.random()), ...fields });

describe('createTask / normalizeTask', () => {
  it('creates a stopped task with trimmed text', () => {
    const task = createTask({ name: '  Write docs ', project: ' Acme ' }, T0, 'abc');
    expect(task).toEqual({
      id: 'abc', name: 'Write docs', project: 'Acme', rate: '', notes: '',
      time: 0, running: false, start: T0, stoppedAt: 0, countdown: 0, archived: false, createdAt: T0, updatedAt: T0,
    });
  });

  it('repairs broken values', () => {
    const task = normalizeTask({ id: 7, time: NaN, running: 1, start: 'x' }, T0);
    expect(task).toMatchObject({ id: '7', name: '', time: 0, running: true, start: T0 });
  });

  it('reads v3.0 tasks without countdown and archive fields', () => {
    expect(normalizeTask({ id: 'x', name: 'Old', countdown: 'x', archived: 'yes' }, T0)).toMatchObject({ countdown: 0, archived: true });
    expect(normalizeTask({ id: 'x', name: 'Old' }, T0)).toMatchObject({ countdown: 0, archived: false });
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

  it('keeps the session start of a running task, so the session history stays whole', () => {
    const running = startTask(make({ time: 100 }), T0);
    const edited = updateTask(running, { time: 1000 }, T0 + sec(40));
    expect(edited).toMatchObject({ start: T0, time: 960 });
  });

  it('moves the session start when the new total is shorter than the session', () => {
    const running = startTask(make({ time: 100 }), T0);
    const edited = updateTask(running, { time: 10 }, T0 + sec(40));
    expect(edited).toMatchObject({ time: 0, start: T0 + sec(30) });
    expect(elapsed(edited, T0 + sec(40))).toBe(10);
  });

  it('sets and clears the countdown', () => {
    expect(updateTask(make(), { countdown: 1500 }, T0).countdown).toBe(1500);
    expect(updateTask(make({ countdown: 1500 }), { countdown: 0 }, T0).countdown).toBe(0);
  });
});

describe('adjustTask (+5 / −5)', () => {
  it('adds time', () => {
    expect(adjustTask(make({ time: 60 }), 300, T0 + 1)).toMatchObject({ time: 360, updatedAt: T0 + 1 });
  });

  it('never goes below zero', () => {
    expect(adjustTask(make({ time: 60 }), -300, T0).time).toBe(0);
  });

  it('takes the rest from the running session', () => {
    const running = startTask(make({ time: 60 }), T0);
    const adjusted = adjustTask(running, -300, T0 + sec(600));
    expect(adjusted).toMatchObject({ time: 0, start: T0 + sec(240), running: true });
    expect(elapsed(adjusted, T0 + sec(600))).toBe(360);
  });

  it('does not move the session start into the future', () => {
    const running = startTask(make(), T0);
    const adjusted = adjustTask(running, -300, T0 + sec(100));
    expect(adjusted.start).toBe(T0 + sec(100));
    expect(elapsed(adjusted, T0 + sec(100))).toBe(0);
  });
});

describe('archiveTask', () => {
  it('stops a running task and records its session', () => {
    const running = startTask(make({ time: 10 }), T0);
    const { task, session } = archiveTask(running, true, T0 + sec(50));
    expect(task).toMatchObject({ archived: true, running: false, time: 60 });
    expect(session).toEqual([T0 / 1000, T0 / 1000 + 50]);
  });

  it('brings a task back without starting it', () => {
    const { task, session } = archiveTask(make({ archived: true, time: 5 }), false, T0);
    expect(task).toMatchObject({ archived: false, running: false, time: 5 });
    expect(session).toBeNull();
  });

  it('is undone by starting the task', () => {
    expect(startTask(make({ archived: true }), T0).archived).toBe(false);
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

  it('never resumes an archived task', () => {
    const archived = { ...make({ id: 'a', archived: true }), stoppedAt: T0 };
    const other = { ...make({ id: 'b' }), stoppedAt: T0 - sec(5) };
    expect(toggleTimers([archived, other], T0 + sec(1)).tasks.map((t) => t.id)).toEqual(['b']);
  });

  it('resumes only the task started last in single-task mode', () => {
    const a = { ...make({ id: 'a' }), stoppedAt: T0, start: T0 - sec(50) };
    const b = { ...make({ id: 'b' }), stoppedAt: T0, start: T0 - sec(20) };
    expect(toggleTimers([a, b], T0 + sec(1), { single: true }).tasks.map((t) => t.id)).toEqual(['b']);
    expect(toggleTimers([a, b], T0 + sec(1)).tasks).toHaveLength(2);
  });
});

describe('countdown (issue #16)', () => {
  const counting = (countdown, time = 0) => startTask(make({ countdown, time }), T0);

  it('ends countdown seconds after the session started', () => {
    expect(countdownEnd(counting(1500))).toBe(T0 + sec(1500));
    expect(countdownEnd(make({ countdown: 1500 }))).toBeNull();
    expect(countdownEnd(counting(0))).toBeNull();
  });

  it('counts down the current session only', () => {
    const task = counting(60, 1000);
    expect(remainingSeconds(task, T0 + sec(15))).toBe(45);
    expect(remainingSeconds(task, T0 + sec(90))).toBe(0);
  });

  it('stops finished countdowns at the moment they ended', () => {
    const done = { ...counting(60, 10), id: 'done' };
    const busy = { ...counting(600), id: 'busy' };
    const result = finishCountdowns([done, busy, make({ id: 'idle' })], T0 + sec(300));
    expect(result.tasks.map((t) => [t.id, t.running, t.time, t.stoppedAt])).toEqual([['done', false, 70, T0 + sec(60)]]);
    expect(result.sessions).toEqual([{ taskId: 'done', session: [T0 / 1000, T0 / 1000 + 60] }]);
  });
});

describe('removeInterval (idle time)', () => {
  const s = T0 / 1000;

  it('cuts the idle time out of finished sessions', () => {
    const task = make({ time: 3000 });
    const sessions = [[s, s + 1000], [s + 1000 + 100, s + 3100]];
    const result = removeInterval(task, sessions, sec(s + 500), sec(s + 1500), T0 + sec(4000));
    // 500 s from the first session and 400 s from the second.
    expect(result.task.time).toBe(2100);
    expect(result.sessions).toEqual([[s, s + 500], [s + 1500, s + 3100]]);
  });

  it('splits a session that spans the whole idle time', () => {
    const result = removeInterval(make({ time: 1000 }), [[s, s + 1000]], sec(s + 200), sec(s + 300), T0 + sec(2000));
    expect(result.task.time).toBe(900);
    expect(result.sessions).toEqual([[s, s + 200], [s + 300, s + 1000]]);
  });

  it('ends the running session where the idle time began and continues after it', () => {
    const running = startTask(make({ time: 50 }), T0);
    const result = removeInterval(running, [], T0 + sec(600), T0 + sec(1200), T0 + sec(1300));
    expect(result.task).toMatchObject({ running: true, time: 650, start: T0 + sec(1200) });
    expect(result.sessions).toEqual([[s, s + 600]]);
    expect(elapsed(result.task, T0 + sec(1300))).toBe(750);
  });

  it('leaves sessions outside the idle time alone', () => {
    const result = removeInterval(make({ time: 100 }), [[s, s + 100]], sec(s + 500), sec(s + 900), T0 + sec(1000));
    expect(result.task.time).toBe(100);
    expect(result.sessions).toEqual([[s, s + 100]]);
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

  it('counts the time since the week began', () => {
    // Thursday 3 December 2026; the week began on Monday 30 November, or on Sunday 29 November.
    const monday = Date.UTC(2026, 10, 30) / 1000;
    const logs = {
      a: [[monday - 7200, monday - 3600], [monday - 600, monday + 600]],
      b: [[monday + 86_400, monday + 90_000]],
    };
    const now = T0;
    const running = startTask(make(), now - sec(60));
    expect(secondsThisWeek([running], logs, now)).toBe(600 + 3600 + 60);
    expect(secondsThisWeek([running], logs, now, 7)).toBe(3600 + 1200 + 3600 + 60);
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

  it('uses the color picked in the options', () => {
    expect(projectColor(' ACME ', { acme: '#123456' })).toBe('#123456');
    expect(projectColor('Acme', { acme: 'red' })).toBe(projectColor('Acme'));
  });
});
