import { describe, expect, it } from 'vitest';
import { fileStamp, formatClock, formatDate, formatDuration, parseDuration, startOfDay } from '../../js/lib/time.js';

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
