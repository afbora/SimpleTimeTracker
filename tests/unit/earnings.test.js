import { describe, expect, it } from 'vitest';
import { earningsNumber, formatAmount, formatEarnings, parseRate, taskEarnings } from '../../js/lib/earnings.js';
import { createTask, startTask } from '../../js/lib/tasks.js';

const T0 = Date.UTC(2026, 11, 3, 10, 0, 0);
const task = (rate, time) => ({ ...createTask({ name: 'Task', rate }, T0, `t-${rate}-${time}`), time });

describe('parseRate', () => {
  it.each([
    ['50 USD', 50, 'USD', 51.708, '51.71 USD'],
    ['€40', 40, '€', 80, '€80.00'],
    ['40,5 EUR/h', 40.5, 'EUR', 81, '81.00 EUR'],
    ['$25/hr', 25, '$', 50, '$50.00'],
    ['₺750 / saat', 750, '₺', 375, '₺375.00'],
    ['60', 60, '', 30, '30.00'],
    ['₺500/h + KDV', 500, '₺', 250, '₺250.00'],
    ['1500 TL/saat + KDV', 1500, 'TL', 750, '750.00 TL'],
    ['40 EUR + VAT', 40, 'EUR', 20, '20.00 EUR'],
  ])('reads %j', (rate, amount, currency, value, formatted) => {
    const parsed = parseRate(rate);
    expect(parsed).toMatchObject({ amount, currency });
    expect(parsed.format(value)).toBe(formatted);
  });

  it('formats the amount in the given language', () => {
    expect(parseRate('€40').format(1850.5, 'tr')).toBe('€1.850,50');
    expect(parseRate('40,5 EUR/h').format(81, 'de')).toBe('81,00 EUR');
  });

  it.each(['', 'free', '0 USD', null, undefined])('has no rate for %j', (rate) => {
    expect(parseRate(rate)).toBeNull();
  });
});

describe('taskEarnings', () => {
  it('counts the running session', () => {
    const running = startTask(task('60', 1800), T0);
    expect(taskEarnings(running, T0 + 1_800_000).value).toBe(60);
  });

  it('is null without a rate', () => {
    expect(taskEarnings(task('', 3600), T0)).toBeNull();
  });
});

describe('formatEarnings', () => {
  it('adds up per currency and skips tasks without a rate', () => {
    const tasks = [task('50 USD', 3600), task('20 USD', 1800), task('€40', 3600), task('', 3600)];
    expect(formatEarnings(tasks, T0)).toEqual(['60.00 USD', '€40.00']);
  });

  it('adds up one currency written in different ways', () => {
    const tasks = [task('₺500/h + KDV', 3600), task('₺300 + KDV', 3600), task('100 TL', 3600), task('50 tl/saat', 3600)];
    expect(formatEarnings(tasks, T0)).toEqual(['₺800.00', '150.00 TL']);
  });

  it('puts the largest amount first and leaves out what is still zero', () => {
    const tasks = [task('$50', 3600), task('€40', 7200), task('₺500/h + KDV', 0)];
    expect(formatEarnings(tasks, T0)).toEqual(['€80.00', '$50.00']);
  });

  it('formats the amounts in the given language', () => {
    const tasks = [task('₺500', 29_361), task('€40', 3600)];
    expect(formatEarnings(tasks, T0, 'tr')).toEqual(['₺4.077,92', '€40,00']);
  });

  it('is empty without rates', () => {
    expect(formatEarnings([task('', 100)], T0)).toEqual([]);
  });
});

describe('formatAmount', () => {
  it.each([
    ['en', 1850.5, '1,850.50'],
    ['tr', 1850.5, '1.850,50'],
    ['de', 51.708, '51,71'],
    ['en', 0, '0.00'],
  ])('formats in %s', (locale, value, text) => {
    expect(formatAmount(value, locale)).toBe(text);
  });
});

describe('earningsNumber', () => {
  it('rounds to cents for CSV files', () => {
    expect(earningsNumber(51.708)).toBe('51.71');
    expect(earningsNumber(null)).toBe('');
    expect(earningsNumber(undefined)).toBe('');
  });
});
