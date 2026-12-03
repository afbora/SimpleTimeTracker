// Service worker: runs the v2 upgrade, keeps the "RUN" badge right even when the
// popup is closed or a task changes on another device, and handles keyboard shortcuts.

import { toggleAll } from './lib/actions.js';
import { migrate } from './lib/migrate.js';
import { getSettings } from './lib/settings.js';
import { isTaskKey, TaskStore } from './lib/store.js';

const store = new TaskStore(chrome.storage);

async function updateBadge() {
  const running = (await store.list()).some((task) => task.running);
  await chrome.action.setBadgeBackgroundColor({ color: '#2e7d32' });
  await chrome.action.setBadgeText({ text: running ? 'RUN' : '' });
}

async function init() {
  await migrate({ local: chrome.storage.local });
  await updateBadge();
}

chrome.runtime.onInstalled.addListener(() => {
  init().catch(console.error);
});

chrome.runtime.onStartup.addListener(() => {
  init().catch(console.error);
});

chrome.storage.onChanged.addListener((changes) => {
  if (Object.keys(changes).some((key) => isTaskKey(key) || key === 'sync_enabled')) {
    updateBadge().catch(console.error);
  }
});

chrome.commands.onCommand.addListener((command) => {
  if (command === 'toggle-timer') {
    getSettings(chrome.storage.local)
      .then((settings) => toggleAll(store, settings))
      .catch(console.error);
  }
});
