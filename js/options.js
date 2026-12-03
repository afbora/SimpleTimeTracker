import { createBackup, mergeBackup, parseBackup } from './lib/backup.js';
import { LANGUAGES, setupI18n } from './lib/i18n.js';
import { DEFAULT_SETTINGS, getSettings } from './lib/settings.js';
import { logKey, TaskStore } from './lib/store.js';
import { fileStamp } from './lib/time.js';

const store = new TaskStore(chrome.storage);
const local = chrome.storage.local;
const $ = (selector) => document.querySelector(selector);
const form = $('#options');
const DEFAULT_RUNNING_COLOR = '#eaffd6';

let t = (key) => key;
let statusTimer;

init().catch((error) => showStatus(String(error?.message ?? error), true));

async function init() {
  const settings = await getSettings(local);
  t = await setupI18n(settings.language);

  const language = $('#language');
  language.append(new Option(t('languageAuto'), 'auto'), ...Object.entries(LANGUAGES).map(([code, name]) => new Option(name, code)));

  fill(settings);
  await showShortcuts();

  form.addEventListener('change', onChange);
  form.addEventListener('submit', (event) => event.preventDefault());
  $('#reset-color').addEventListener('click', () => save({ running_color: '' }, () => {
    form.elements.running_color.value = DEFAULT_RUNNING_COLOR;
  }));
  $('#configure-shortcuts').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
  $('#backup-download').addEventListener('click', downloadBackup);
  $('#backup-restore').addEventListener('click', () => $('#backup-file').click());
  $('#backup-file').addEventListener('change', restoreBackup);
}

function fill(settings) {
  const { elements } = form;
  elements.language.value = settings.language;
  elements.dynamic_tasks.checked = settings.dynamic_tasks;
  elements.sort_by.value = settings.sort_by;
  elements.sort_direction.value = settings.sort_direction;
  elements.group_by_project.checked = settings.group_by_project;
  elements.project_colors.checked = settings.project_colors;
  elements.running_color.value = settings.running_color || DEFAULT_RUNNING_COLOR;
  elements.min_timer_seconds.value = settings.min_timer_seconds;
  elements.sync_enabled.checked = settings.sync_enabled;
}

async function onChange(event) {
  const input = event.target;
  const name = input.name;

  if (!Object.hasOwn(DEFAULT_SETTINGS, name)) {
    return;
  }

  if (name === 'sync_enabled') {
    await changeSync(input);
    return;
  }

  let value = input.type === 'checkbox' ? input.checked : input.value;

  if (name === 'min_timer_seconds') {
    value = Math.min(3600, Math.max(0, Math.floor(Number(value) || 0)));
    input.value = value;
  }

  await save({ [name]: value }, name === 'language' ? () => location.reload() : undefined);
}

async function save(values, after) {
  try {
    await local.set(values);
    showStatus(t('saved'));
    after?.();
  } catch (error) {
    showStatus(t('errorSave', error.message), true);
  }
}

async function changeSync(input) {
  input.disabled = true;

  try {
    await store.setSyncEnabled(input.checked);
    showStatus(t('saved'));
  } catch (error) {
    input.checked = !input.checked;
    showStatus(t('syncFailed', error.message), true);
  } finally {
    input.disabled = false;
  }
}

async function showShortcuts() {
  const commands = await chrome.commands.getAll();
  const lines = commands.map((command) => {
    const line = document.createElement('div');
    const label = { _execute_action: t('cmdOpen'), 'toggle-timer': t('cmdToggle') }[command.name] ?? command.description;
    line.textContent = `${label}: ${command.shortcut || t('shortcutNotSet')}`;
    return line;
  });

  $('#shortcuts').replaceChildren(...lines);
}

async function downloadBackup() {
  const [tasks, logs] = await Promise.all([store.list(), store.logs()]);
  const url = URL.createObjectURL(new Blob([createBackup(tasks, logs)], { type: 'application/json' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: `SimpleTimeTracker_backup_${fileStamp(Date.now())}.json` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function restoreBackup(event) {
  const file = event.target.files[0];
  event.target.value = '';

  if (!file) {
    return;
  }

  try {
    const backup = parseBackup(await file.text());
    const [tasks, logs] = await Promise.all([store.list(), store.logs()]);
    const merged = mergeBackup({ tasks, logs }, backup);

    await store.save(merged.tasks);
    await local.set(Object.fromEntries(Object.entries(merged.logs).map(([id, sessions]) => [logKey(id), sessions])));
    showStatus(t('backupRestored', backup.tasks.length));
  } catch (error) {
    showStatus(error.message === 'invalid-backup' ? t('backupInvalid') : t('errorSave', error.message), true);
  }
}

function showStatus(message, isError = false) {
  const status = $('#status');
  status.textContent = message;
  status.classList.toggle('error-text', isError);
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => {
    status.textContent = '';
  }, isError ? 8000 : 2000);
}
