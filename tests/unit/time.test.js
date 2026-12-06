import { describe, expect, it } from 'vitest';
import {
  fileStamp, firstDayOfWeek, formatClock, formatDate, formatDuration, formatHoursMinutes, parseDuration, startOfDay, startOfWeek,
} from '../../js/lib/time.js';

describe('formatDuration', () => {
  it.each([
    [0, '0:00:00'],
    [5, '0:00:05'],
    [3723, '1:02:03'],
    [36000, '10:00:00'],
    [90061, '25:01:01'],
  ])('formats %i seconds as %s', (seconds, text) => {
    expect(formatDuration(seconds)).toBe(text);
  });

  it('never shows NaN or negative values', () => {
    expect(formatDuration(NaN)).toBe('0:00:00');
    expect(formatDuration(undefined)).toBe('0:00:00');
    expect(formatDuration(-20)).toBe('0:00:00');
  });
});

describe('formatHoursMinutes', () => {
  it.each([
    [0, '0:00'],
    [59, '0:00'],
    [60, '0:01'],
    [3723, '1:02'],
    [75_759, '21:02'],
    [-20, '0:00'],
    [NaN, '0:00'],
  ])('formats %d seconds as %s', (seconds, text) => {
    expect(formatHoursMinutes(seconds)).toBe(text);
  });
});

describe('parseDuration', () => {
  it.each([
    ['1:02:03', 3723],
    ['01:02:03', 3723],
    ['0:00:05', 5],
    ['1:30', 5400],
    ['90', 5400],
    ['1.5', 90],
    ['90m', 5400],
    ['45s', 45],
    ['2h', 7200],
    ['1h 30m', 5400],
    ['1h30m15s', 5415],
    ['1,5h', 5400],
    [' 1H 5M ', 3900],
  ])('reads %j as %i seconds', (text, seconds) => {
    expect(parseDuration(text)).toBe(seconds);
  });

  it.each(['', '   ', 'abc', '1:60:00', '1:00:60', '1::2', '-5', '1x', 'h'])('rejects %j', (text) => {
    expect(parseDuration(text)).toBeNull();
  });

  it('round-trips formatDuration', () => {
    for (const seconds of [0, 59, 3600, 3723, 86399, 360000]) {
      expect(parseDuration(formatDuration(seconds))).toBe(seconds);
    }
  });
});

describe('dates', () => {
  const ms = Date.UTC(2026, 0, 5, 9, 7, 3);

  it('formats local dates and times with padding', () => {
    expect(formatDate(ms)).toBe('2026-01-05');
    expect(formatClock(ms)).toBe('09:07:03');
    expect(fileStamp(ms)).toBe('2026-01-05_0907');
  });

  it('finds local midnight', () => {
    expect(startOfDay(ms)).toBe(Date.UTC(2026, 0, 5));
  });
});

describe('weeks', () => {
  const thursday = Date.UTC(2026, 11, 3, 10, 0, 0);
  const sunday = Date.UTC(2026, 11, 6, 23, 59, 0);

  it('starts on Monday or Sunday', () => {
    expect(startOfWeek(thursday)).toBe(Date.UTC(2026, 10, 30));
    expect(startOfWeek(thursday, 7)).toBe(Date.UTC(2026, 10, 29));
    expect(startOfWeek(sunday, 1)).toBe(Date.UTC(2026, 10, 30));
    expect(startOfWeek(sunday, 7)).toBe(Date.UTC(2026, 11, 6));
  });

  it('crosses months and years', () => {
    expect(startOfWeek(Date.UTC(2027, 0, 1, 12))).toBe(Date.UTC(2026, 11, 28));
  });

  it('knows where the week starts', () => {
    expect(firstDayOfWeek('tr')).toBe(1);
    expect(firstDayOfWeek('de-DE')).toBe(1);
    expect(firstDayOfWeek('en-US')).toBe(7);
    expect(firstDayOfWeek('not a locale')).toBe(1);
  });
});
