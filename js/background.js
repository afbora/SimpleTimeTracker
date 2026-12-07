// Service worker: runs the v2 upgrade, keeps the toolbar badge up to date (running
// time, "END" after a countdown), stops countdowns on time, records idle time,
// takes the daily backup when it is on and handles keyboard shortcuts. It sleeps
// between alarms and storage changes.

import { finishDueCountdowns, toggleAll } from './lib/actions.js';
import { badgeState } from './lib/badge.js';
import { takeDailyBackup } from './lib/daily-backup.js';
import { loadTranslator } from './lib/i18n.js';
import { idleTransition } from './lib/idle.js';
import { migrate } from './lib/migrate.js';
import { getSettings, isSettingKey } from './lib/settings.js';
import { isTaskKey, TaskStore } from './lib/store.js';
import { countdownEnd } from './lib/tasks.js';

const store = new TaskStore(chrome.storage);
const local = chrome.storage.local;

const BADGE_ALARM = 'badge';
const COUNTDOWN_ALARM = 'countdown';
const BACKUP_ALARM = 'backup';
const FLAG_KEYS = ['idle_pending', 'countdown_done'];

/** Creates, moves or clears a one-off alarm. */
async function schedule(name, when) {
  if (when === null) {
    await chrome.alarms.clear(name);
    return;
  }

  const existing = await chrome.alarms.get(name);
  if (!existing || Math.abs(existing.scheduledTime - when) > 1000) {
    await chrome.alarms.create(name, { when });
  }
}

async function announce(finished) {
  await local.set({ countdown_done: { names: finished.map((task) => task.name), at: Date.now() } });

  const settings = await getSettings(local);
  if (!settings.countdown_notify || !(await chrome.permissions.contains({ permissions: ['notifications'] }))) {
    return;
  }

  const { t } = await loadTranslator(settings.language);
  for (const task of finished) {
    chrome.notifications.create(`countdown-${task.id}-${Date.now()}`, {
      type: 'basic',
      iconUrl: 'stt128x128.png',
      title: t('countdownDone'),
      message: task.name,
      priority: 2,
    });
  }
}

async function refresh() {
  const finished = await finishDueCountdowns(store);
  if (finished.length > 0) {
    await announce(finished);
  }

  const [tasks, settings, flags] = await Promise.all([store.list(), getSettings(local), local.get(FLAG_KEYS)]);

  // Starting a task clears "END".
  if (flags.countdown_done && tasks.some((task) => task.running)) {
    await local.remove('countdown_done');
    delete flags.countdown_done;
  }

  const now = Date.now();
  const badge = badgeState(tasks, {
    settings,
    idlePending: Boolean(flags.idle_pending),
    countdownDone: Boolean(flags.countdown_done),
  }, now);

  await chrome.action.setBadgeBackgroundColor({ color: badge.color });
  await chrome.action.setBadgeText({ text: badge.text });
  await schedule(BADGE_ALARM, badge.nextUpdate);

  const ends = tasks.map(countdownEnd).filter((end) => end !== null);
  await schedule(COUNTDOWN_ALARM, ends.length > 0 ? Math.min(...ends) : null);
}

let refreshTimer;

function refreshSoon() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => refresh().catch(console.error), 50);
}

async function configureIdle() {
  const settings = await getSettings(local);
  chrome.idle.setDetectionInterval(settings.idle_minutes * 60);
}

async function onIdleState(state) {
  const [tasks, settings, { idle_started: idleStarted }] = await Promise.all([store.list(), getSettings(local), local.get('idle_started')]);
  const change = idleTransition(state, { tasks, settings, idleStarted }, Date.now());

  if (change) {
    if (Object.keys(change.set).length > 0) {
      await local.set(change.set);
    }
    if (change.remove.length > 0) {
      await local.remove(change.remove);
    }
  }
}

/**
 * With daily backups on, an hourly alarm takes the day's backup soon after it starts;
 * the first one is taken right away. Off, the alarm goes.
 */
async function configureBackup() {
  const settings = await getSettings(local);

  if (!settings.auto_backup) {
    await chrome.alarms.clear(BACKUP_ALARM);
    return;
  }

  if (!(await chrome.alarms.get(BACKUP_ALARM))) {
    await chrome.alarms.create(BACKUP_ALARM, { periodInMinutes: 60 });
  }
  await takeDailyBackup(store);
}

async function init() {
  await migrate({ local });
  await configureIdle();
  await refresh();
  await configureBackup();
}

chrome.runtime.onInstalled.addListener(() => {
  init().catch(console.error);
});

chrome.runtime.onStartup.addListener(() => {
  init().catch(console.error);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === BACKUP_ALARM) {
    configureBackup().catch(console.error);
  } else {
    refresh().catch(console.error);
  }
});

chrome.idle.onStateChanged.addListener((state) => {
  onIdleState(state).catch(console.error);
});

chrome.storage.onChanged.addListener((changes) => {
  const keys = Object.keys(changes);

  if (keys.some((key) => isTaskKey(key) || isSettingKey(key) || FLAG_KEYS.includes(key))) {
    refreshSoon();
  }

  if (keys.includes('idle_minutes')) {
    configureIdle().catch(console.error);
  }

  if (keys.includes('auto_backup')) {
    configureBackup().catch(console.error);
  }
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'refresh') {
    refreshSoon();
  }
});

chrome.commands.onCommand.addListener((command) => {
  if (command === 'toggle-timer') {
    getSettings(local)
      .then((settings) => toggleAll(store, settings))
      .catch(console.error);
  }
});
