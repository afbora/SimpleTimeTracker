import { describe, expect, it } from 'vitest';
import { csvField, sessionsCsv, summaryCsv, toCsv } from '../../js/lib/csv.js';
import { createTask, startTask } from '../../js/lib/tasks.js';

const T0 = Date.UTC(2026, 11, 3, 9, 5, 0);
const BOM = '﻿';
const lines = (csv) => csv.slice(1).split('\r\n').slice(0, -1);

describe('csvField', () => {
  it.each([
    ['plain', 'plain'],
    ['a,b', '"a,b"'],
    ['say "hi"', '"say ""hi"""'],
    ['line1\nline2', '"line1\nline2"'],
    [42, '42'],
    [null, ''],
  ])('escapes %j', (value, expected) => {
    expect(csvField(value)).toBe(expected);
  });
});

describe('toCsv', () => {
  it('starts with a BOM and uses CRLF', () => {
    expect(toCsv([['a', 'b'], ['c', 'd']])).toBe(`${BOM}a,b\r\nc,d\r\n`);
  });
});

describe('summaryCsv', () => {
  it('keeps the v2 columns, adds earnings and escapes text (v2 broke rows on commas and new lines)', () => {
    const task = {
      ...createTask({ name: 'Şirket toplantısı, "haftalık"', project: 'İç işler', rate: '50 USD' }, T0, 'id-1'),
      time: 3723,
      notes: 'line1, with comma\nline2',
    };

    expect(lines(summaryCsv([task], T0))).toEqual([
      'id-1,İç işler,"Şirket toplantısı, ""haftalık""",1:02:03,2026-12-03,50 USD,"line1, with comma\nline2",51.71',
    ]);
  });

  it('includes the running session and lists tasks in creation order', () => {
    const second = createTask({ name: 'B' }, T0 + 1, 'b');
    const first = startTask(createTask({ name: 'A' }, T0, 'a'), T0);
    const csv = lines(summaryCsv([second, first], T0 + 65_000));
    expect(csv.map((line) => line.split(',').slice(0, 4).join(','))).toEqual(['a,,A,0:01:05', 'b,,B,0:00:00']);
  });
});

describe('sessionsCsv (issues #6 and #11)', () => {
  it('lists each session with date, start, end and duration, oldest first', () => {
    const task = createTask({ name: 'Design', project: 'Acme' }, T0, 'd');
    const logs = { d: [[T0 / 1000 + 3600, T0 / 1000 + 5400], [T0 / 1000, T0 / 1000 + 600]] };

    expect(lines(sessionsCsv([task], logs, T0))).toEqual([
      'Project,Task,Date,Start,End,Duration,Seconds,Earnings',
      'Acme,Design,2026-12-03,09:05:00,09:15:00,0:10:00,600,',
      'Acme,Design,2026-12-03,10:05:00,10:35:00,0:30:00,1800,',
    ]);
  });

  it('adds what each session earned', () => {
    const task = createTask({ name: 'Paid', rate: '€40/h' }, T0, 'p');
    const logs = { p: [[T0 / 1000, T0 / 1000 + 1800]] };
    expect(lines(sessionsCsv([task], logs, T0))[1]).toBe(',Paid,2026-12-03,09:05:00,09:35:00,0:30:00,1800,20.00');
  });

  it('lists a running session with an empty end', () => {
    const task = startTask(createTask({ name: 'Live' }, T0, 'l'), T0);
    expect(lines(sessionsCsv([task], {}, T0 + 90_000))[1]).toBe(',Live,2026-12-03,09:05:00,,0:01:30,90,');
  });

  it('skips sessions of deleted tasks', () => {
    expect(lines(sessionsCsv([], { gone: [[1, 2]] }, T0))).toHaveLength(1);
  });
});
