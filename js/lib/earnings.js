// Earnings from the free-text hourly rate: "50 USD", "€40", "40,5 EUR/h".
// The amount keeps the way the rate was written: currency, its position and decimal mark.

import { elapsed } from './tasks.js';

const NUMBER = /\d+(?:[.,]\d+)?/;
const PER_HOUR = /\s*\/\s*\p{L}+\.?\s*$/u;

/** @returns {{amount: number, currency: string, format: (value: number) => string} | null} */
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

  const comma = match[0].includes(',');
  const prefix = text.slice(0, match.index);
  const suffix = text.slice(match.index + match[0].length).replace(PER_HOUR, '');

  return {
    amount,
    currency: (prefix + suffix).trim(),
    format: (value) => {
      const number = value.toFixed(2);
      return prefix + (comma ? number.replace('.', ',') : number) + suffix;
    },
  };
}

/** What the task has earned so far, or null without a usable rate. */
export function taskEarnings(task, now = Date.now()) {
  const rate = parseRate(task.rate);
  return rate ? { value: (rate.amount * elapsed(task, now)) / 3600, rate } : null;
}

/** Earned amounts per currency, formatted, e.g. ["520.00 USD", "€80.00"]. */
export function formatEarnings(tasks, now = Date.now()) {
  const byCurrency = new Map();

  for (const task of tasks) {
    const earned = taskEarnings(task, now);
    if (earned) {
      const entry = byCurrency.get(earned.rate.currency) ?? { value: 0, format: earned.rate.format };
      entry.value += earned.value;
      byCurrency.set(earned.rate.currency, entry);
    }
  }

  return [...byCurrency.values()].map((entry) => entry.format(entry.value));
}

/** Plain number for CSV files: "51.73", or "" without a rate. */
export function earningsNumber(value) {
  return value === null || value === undefined ? '' : value.toFixed(2);
}
