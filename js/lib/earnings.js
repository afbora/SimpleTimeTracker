// Earnings from the free-text hourly rate: "50 USD", "€40", "40,5 EUR/h".
// The amount keeps the currency and its position as written; the number follows the
// interface language, e.g. "€1,850.50" in English and "€1.850,50" in Turkish.

import { elapsed } from './tasks.js';

const NUMBER = /\d+(?:[.,]\d+)?/;
// "/h", "/ hr", "/saat", wherever it is after the amount.
const PER_HOUR = /\s*\/\s*\p{L}+\.?/gu;
// A note after the currency, like "+ VAT" or "+ KDV".
const NOTE = /\s*\+.*$/;

/** @returns {{amount: number, currency: string, format: (value: number, locale?: string) => string} | null} */
export function parseRate(rate) {
  const text = String(rate ?? '').trim();
  const match = NUMBER.exec(text);

  if (!match) {
    return null;
  }

  const amount = Number(match[0].replace(',', '.'));
  if (!(amount > 0)) {
    return null;
  }

  const prefix = text.slice(0, match.index);
  const suffix = text.slice(match.index + match[0].length).replace(NOTE, '').replace(PER_HOUR, '').trimEnd();

  return {
    amount,
    currency: (prefix + suffix).replace(/\s+/g, ' ').trim(),
    format: (value, locale = 'en') => prefix + formatAmount(value, locale) + suffix,
  };
}

/** 1850.5 -> "1,850.50" in English, "1.850,50" in Turkish. */
export function formatAmount(value, locale = 'en') {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
}

/** What the task has earned so far, or null without a usable rate. */
export function taskEarnings(task, now = Date.now()) {
  const rate = parseRate(task.rate);
  return rate ? { value: (rate.amount * elapsed(task, now)) / 3600, rate } : null;
}

/**
 * Earned amounts per currency, largest first, formatted, e.g. ["520.00 USD", "€80.00"].
 * A currency with nothing earned yet is left out.
 */
export function formatEarnings(tasks, now = Date.now(), locale = 'en') {
  const byCurrency = new Map();

  for (const task of tasks) {
    const earned = taskEarnings(task, now);
    if (earned) {
      // "TL" and "tl" are one currency.
      const key = earned.rate.currency.toLocaleUpperCase();
      const entry = byCurrency.get(key) ?? { value: 0, format: earned.rate.format };
      entry.value += earned.value;
      byCurrency.set(key, entry);
    }
  }

  return [...byCurrency.values()]
    .filter((entry) => entry.value >= 0.005)
    .sort((a, b) => b.value - a.value)
    .map((entry) => entry.format(entry.value, locale));
}

/** Plain number for CSV files: "51.73", or "" without a rate. */
export function earningsNumber(value) {
  return value === null || value === undefined ? '' : value.toFixed(2);
}
