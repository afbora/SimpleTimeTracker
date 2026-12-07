import { createBackup, mergeBackup, parseBackup } from './lib/backup.js';
import { backupLabel, BEFORE_RESTORE, listBackups, restoreDailyBackup, takeDailyBackup } from './lib/daily-backup.js';
import { LANGUAGES, setupI18n } from './lib/i18n.js';
import { IDLE_MINUTES } from './lib/idle.js';
import { DEFAULT_SETTINGS, getSettings } from './lib/settings.js';
import { isTaskKey, logKey, TaskStore } from './lib/store.js';
import { projectColor, projectKey } from './lib/tasks.js';
import { fileStamp, formatHoursMinutes } from './lib/time.js';

const store = new TaskStore(chrome.storage);
const local = chrome.storage.local;
const $ = (selector) => document.querySelector(selector);
const form = $('#options');

// The color inputs show the theme's own color until one is picked.
const COLOR_VARIABLES = { running_color: '--running-default', hover_color: '--hover' };
const NOTIFICATIONS = { permissions: ['notifications'] };

let t = (key) => key;
let statusTimer;

init().catch((error) => showStatus(String(error?.message ?? error), true));

async function init() {
  const settings = await getSettings(local);
  t = await setupI18n(settings.language);

  $('#version').textContent = chrome.runtime.getManifest().version;
  $('#language').append(new Option(t('languageAuto'), 'auto'), ...Object.entries(LANGUAGES).map(([code, name]) => new Option(name, code)));
  $('#idle_minutes').append(...IDLE_MINUTES.map((minutes) => new Option(t('minutesOption', minutes), minutes)));

  // A setting saved as on is shown off when the permission was taken back since.
  settings.countdown_notify &&= await chrome.permissions.contains(NOTIFICATIONS);

  fill(settings);
  await Promise.all([showShortcuts(), renderProjectColors(settings.project_color_map)]);

  form.addEventListener('change', onChange);
  form.addEventListener('submit', (event) => event.preventDefault());
  form.addEventListener('click', onClick);
  $('#configure-shortcuts').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
  $('#backup-download').addEventListener('click', downloadBackup);
  $('#backup-restore').addEventListener('click', () => $('#backup-file').click());
  $('#backup-file').addEventListener('change', restoreBackup);
  $('#daily-backup-list').addEventListener('click', askRestoreDay);
  $('#restore-yes').addEventListener('click', restoreDay);
  $('#restore-no').addEventListener('click', () => {
    $('#restore-confirm').hidden = true;
  });
  await renderBackups();

  chrome.storage.onChanged.addListener((changes) => {
    if (Object.keys(changes).some(isTaskKey)) {
      getSettings(local).then((latest) => renderProjectColors(latest.project_color_map));
    }
  });
}

function fill(settings) {
  const { elements } = form;

  for (const name of ['dynamic_tasks', 'group_by_project', 'badge_time', 'project_colors', 'single_task', 'countdown_notify', 'idle_detection', 'sync_enabled', 'auto_backup']) {
    elements[name].checked = settings[name];
  }

  for (const name of ['language', 'sort_by', 'sort_direction', 'min_timer_seconds', 'idle_minutes']) {
    elements[name].value = settings[name];
  }

  for (const name of Object.keys(COLOR_VARIABLES)) {
    elements[name].value = settings[name] || defaultColor(name);
  }

  elements.idle_minutes.disabled = !settings.idle_detection;
}

function defaultColor(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(COLOR_VARIABLES[name]).trim();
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

  // The permission prompt needs the click that turned it on, so it is asked first.
  if (name === 'countdown_notify' && input.checked && !(await chrome.permissions.request(NOTIFICATIONS))) {
    input.checked = false;
    showStatus(t('countdownNotifyDenied'), true);
    return;
  }

  let value = input.type === 'checkbox' ? input.checked : input.value;

  if (name === 'min_timer_seconds') {
    value = Math.min(3600, Math.max(0, Math.floor(Number(value) || 0)));
    input.value = value;
  }

  if (name === 'idle_minutes') {
    value = Number(value);
  }

  if (name === 'idle_detection') {
    form.elements.idle_minutes.disabled = !value;
  }

  await save({ [name]: value }, name === 'language' ? () => location.reload() : undefined);

  // Turned on, the first backup is taken right away so it can be seen in the list.
  if (name === 'auto_backup') {
    if (value) {
      await takeDailyBackup(store).catch((error) => showStatus(t('errorSave', error.message), true));
    }
    await renderBackups();
  }
}

function onClick(event) {
  const button = event.target.closest('[data-reset-color]');

  if (button) {
    const name = button.dataset.resetColor;
    save({ [name]: '' }, () => {
      form.elements[name].value = defaultColor(name);
    });
  }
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

/** One color picker per project of the current tasks (issue #14). */
async function renderProjectColors(colors) {
  const projects = new Map();

  for (const task of await store.list()) {
    const key = projectKey(task.project);
    if (key !== '' && !projects.has(key)) {
      projects.set(key, task.project.trim());
    }
  }

  const rows = [...projects].sort(([, a], [, b]) => a.localeCompare(b)).map(([key, project]) => {
    const row = document.createElement('div');
    row.className = 'project-color';

    const input = Object.assign(document.createElement('input'), { type: 'color', value: projectColor(project, colors) });
    input.setAttribute('aria-label', project);
    input.addEventListener('change', () => setProjectColor(key, input.value));

    const name = document.createElement('span');
    name.textContent = project;

    const reset = Object.assign(document.createElement('button'), { type: 'button', className: 'link', textContent: t('defaultColor') });
    reset.addEventListener('click', async () => {
      await setProjectColor(key, null);
      input.value = projectColor(project);
    });

    row.append(input, name, reset);
    return row;
  });

  if (rows.length === 0) {
    const empty = Object.assign(document.createElement('p'), { className: 'hint', textContent: t('noProjects') });
    rows.push(empty);
  }

  $('#project-colors').replaceChildren(...rows);
}

async function setProjectColor(key, color) {
  const { project_color_map: colors } = await getSettings(local);

  if (color) {
    colors[key] = color;
  } else {
    delete colors[key];
  }

  await save({ project_color_map: colors });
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

/** The daily backups, newest first, each with a button to go back to it. */
async function renderBackups() {
  const backups = await listBackups();
  const on = form.elements.auto_backup.checked;
  const lang = document.documentElement.lang;

  const rows = backups.map((backup) => {
    const row = document.createElement('li');
    const label = backup.id === BEFORE_RESTORE ? `${t('beforeRestore')} (${backupLabel(backup.at, lang)})` : backupLabel(backup.at, lang);
    const button = Object.assign(document.createElement('button'), { type: 'button', className: 'link', textContent: t('restore') });
    button.dataset.id = backup.id;
    button.dataset.label = label;
    button.setAttribute('aria-label', `${t('restore')}: ${label}`);

    row.append(
      Object.assign(document.createElement('span'), { className: 'backup-day', textContent: label }),
      Object.assign(document.createElement('span'), { className: 'backup-summary', textContent: t('backupSummary', backup.count, formatHoursMinutes(backup.seconds)) }),
      button,
    );
    return row;
  });

  if (rows.length === 0 && on) {
    rows.push(Object.assign(document.createElement('li'), { className: 'hint', textContent: t('noDailyBackups') }));
  }

  $('#daily-backup-list').replaceChildren(...rows);
  $('#daily-backups').hidden = rows.length === 0;
  $('#restore-confirm').hidden = true;
}

function askRestoreDay(event) {
  const button = event.target.closest('button[data-id]');

  if (button) {
    const confirm = $('#restore-confirm');
    confirm.dataset.id = button.dataset.id;
    confirm.dataset.label = button.dataset.label;
    $('#restore-message').textContent = t('confirmRestoreDay', button.dataset.label);
    confirm.hidden = false;
    $('#restore-yes').focus();
  }
}

async function restoreDay() {
  const { id, label } = $('#restore-confirm').dataset;

  try {
    await restoreDailyBackup(store, id);
    showStatus(t('dayRestored', label));
  } catch (error) {
    showStatus(t('errorSave', error.message), true);
  }
  await renderBackups();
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
