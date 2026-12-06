// Pure time helpers. Durations are whole seconds, timestamps are epoch milliseconds.

const pad2 = (value) => String(value).padStart(2, '0');

/** 3723 -> "1:02:03" (same format as v2, hours are not padded). */
export function formatDuration(totalSeconds) {
  const seconds = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${h}:${pad2(m)}:${pad2(seconds % 60)}`;
}

/** 3723 -> "1:02", for totals where seconds are only noise. */
export function formatHoursMinutes(totalSeconds) {
  const seconds = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  return `${Math.floor(seconds / 3600)}:${pad2(Math.floor((seconds % 3600) / 60))}`;
}

const UNIT_SECONDS = { h: 3600, m: 60, s: 1 };
const CLOCK = /^\d+(?::\d{1,2}){1,2}$/;
const NUMBER = /^\d+(?:\.\d+)?$/;
const UNITS = /^(?:\d+(?:\.\d+)?\s*[hms]\s*)+$/;

/**
 * Parses what a person types as a duration and returns seconds, or null when it is not a duration.
 * Accepts "1:30:00" (h:mm:ss), "1:30" (h:mm), "1h 30m", "90m", "45s", "1.5h" and a plain number of minutes.
 */
export function parseDuration(input) {
  const text = String(input ?? '').trim().toLowerCase().replace(/,/g, '.');

  if (text === '') {
    return null;
  }

  if (CLOCK.test(text)) {
    const [h, m, s = 0] = text.split(':').map(Number);
    return m > 59 || s > 59 ? null : h * 3600 + m * 60 + s;
  }

  if (NUMBER.test(text)) {
    return Math.round(Number(text) * 60);
  }

  if (UNITS.test(text)) {
    let seconds = 0;
    for (const [, amount, unit] of text.matchAll(/(\d+(?:\.\d+)?)\s*([hms])/g)) {
      seconds += Number(amount) * UNIT_SECONDS[unit];
    }
    return Math.round(seconds);
  }

  return null;
}

/** Local date as YYYY-MM-DD. */
export function formatDate(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Local time as HH:MM:SS. */
export function formatClock(ms) {
  const d = new Date(ms);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/** Safe for file names: YYYY-MM-DD_HHMM. */
export function fileStamp(ms) {
  const d = new Date(ms);
  return `${formatDate(ms)}_${pad2(d.getHours())}${pad2(d.getMinutes())}`;
}

/** Local midnight of the day that contains `ms`. */
export function startOfDay(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * Local midnight of the first day of the week that contains `ms`.
 * `firstDay` counts like Intl: 1 is Monday, 7 is Sunday.
 */
export function startOfWeek(ms, firstDay = 1) {
  const d = new Date(startOfDay(ms));
  const weekday = d.getDay() || 7;
  d.setDate(d.getDate() - ((weekday - firstDay + 7) % 7));
  return d.getTime();
}

/** The first day of the week where `locale` is used (1 is Monday, 7 is Sunday); Monday if unknown. */
export function firstDayOfWeek(locale) {
  try {
    const intl = new Intl.Locale(locale);
    // getWeekInfo() since Chrome 130, the weekInfo property before.
    const firstDay = (intl.getWeekInfo?.() ?? intl.weekInfo)?.firstDay;
    return Number.isInteger(firstDay) && firstDay >= 1 && firstDay <= 7 ? firstDay : 1;
  } catch {
    return 1;
  }
}
