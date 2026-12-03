// CSV export (RFC 4180). A UTF-8 BOM makes Excel read non-ASCII names correctly.

import { earningsNumber, parseRate, taskEarnings } from './earnings.js';
import { elapsed, sessionSeconds } from './tasks.js';
import { formatClock, formatDate, formatDuration } from './time.js';

export function csvField(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows) {
  return '﻿' + rows.map((row) => row.map(csvField).join(',')).join('\r\n') + '\r\n';
}

/**
 * One row per task with the v2 columns, in the v2 order and without a header, so
 * existing spreadsheets keep working: id, project, name, time, date of last start,
 * rate, notes. Earnings (from the hourly rate) come last.
 */
export function summaryCsv(tasks, now = Date.now()) {
  const rows = [...tasks]
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((task) => [
      task.id, task.project, task.name, formatDuration(elapsed(task, now)), formatDate(task.start), task.rate, task.notes,
      earningsNumber(taskEarnings(task, now)?.value),
    ]);

  return toCsv(rows);
}

export const SESSION_HEADER = ['Project', 'Task', 'Date', 'Start', 'End', 'Duration', 'Seconds', 'Earnings'];

/**
 * One row per session with start and end times (issues #6 and #11). A running
 * session is listed with an empty end.
 */
export function sessionsCsv(tasks, logs, now = Date.now()) {
  const rows = [];

  for (const task of tasks) {
    for (const [start, end] of logs[task.id] ?? []) {
      rows.push({ task, start: start * 1000, end: end * 1000, seconds: end - start });
    }
    if (task.running) {
      rows.push({ task, start: task.start, end: null, seconds: sessionSeconds(task, now) });
    }
  }

  rows.sort((a, b) => a.start - b.start);

  return toCsv([
    SESSION_HEADER,
    ...rows.map(({ task, start, end, seconds }) => {
      const rate = parseRate(task.rate);
      return [
        task.project,
        task.name,
        formatDate(start),
        formatClock(start),
        end === null ? '' : formatClock(end),
        formatDuration(seconds),
        seconds,
        rate ? earningsNumber((rate.amount * seconds) / 3600) : '',
      ];
    }),
  ]);
}
