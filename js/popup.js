import { toggleTask } from './lib/actions.js';
import { sessionsCsv, summaryCsv } from './lib/csv.js';
import { setupI18n } from './lib/i18n.js';
import { migrate } from './lib/migrate.js';
import { getSettings, isSettingKey } from './lib/settings.js';
import { isLogKey, isTaskKey, TaskStore } from './lib/store.js';
import {
  createTask, elapsed, groupByProject, projectColor, resetTask, secondsToday, sortTasks, totalSeconds, updateTask,
} from './lib/tasks.js';
import { fileStamp, formatDuration, parseDuration } from './lib/time.js';

const store = new TaskStore(chrome.storage);
const $ = (selector) => document.querySelector(selector);

const state = {
  t: (key) => key,
  settings: null,
  tasks: [],
  logs: {},
  /** id -> { task, timer } for the rendered rows, so the clock only touches running rows */
  rows: new Map(),
  groups: [],
  editing: null,
  editingTime: '',
  confirm: null,
};

const isWindow = new URLSearchParams(location.search).get('view') === 'window';

/** True once the page is set up; storage changes before that are read at the end of init. */
let ready = false;

// ---------------------------------------------------------------------------
// Startup

init().catch((error) => showError(error));

async function init() {
  document.body.classList.toggle('popup', !isWindow);
  document.body.classList.toggle('window', isWindow);
  $('#open-window').hidden = isWindow;
  $('#version').textContent = chrome.runtime.getManifest().version;

  // Listen first: changes made while the page starts (sync, options, service worker)
  // are picked up by the refresh at the end of init.
  chrome.storage.onChanged.addListener(onStorageChanged);

  await migrate({ local: chrome.storage.local });
  state.settings = await getSettings(chrome.storage.local);
  state.t = await setupI18n(state.settings.language);

  document.addEventListener('click', onClick);
  $('#task-form').addEventListener('submit', onSaveTask);
  $('#confirm-form').addEventListener('submit', onConfirm);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !$('#list').checkVisibility()) {
      event.preventDefault();
      showList();
    }
  });

  ready = true;
  await refreshSettings();
  await reload();
  startClock();
}

/** Re-reads the settings; a new language needs the page translated again, so it reloads. */
async function refreshSettings() {
  const settings = await getSettings(chrome.storage.local);

  if (settings.language !== state.settings.language) {
    location.reload();
    return;
  }

  state.settings = settings;
  applyAppearance();
}

function applyAppearance() {
  const color = state.settings.running_color;
  document.documentElement.style.setProperty('--running', /^#[0-9a-f]{6}$/i.test(color) ? color : '');
  document.body.classList.toggle('project-colors', state.settings.project_colors);
}

async function reload() {
  [state.tasks, state.logs] = await Promise.all([store.list(), store.logs()]);
  render();
}

let reloadScheduled = false;

async function onStorageChanged(changes) {
  if (!ready) {
    return;
  }

  const keys = Object.keys(changes);

  if (keys.some(isSettingKey)) {
    await refreshSettings();
  }

  // Changes come from this page, the service worker, the options page or another
  // device; reload once for a burst of them.
  if (!reloadScheduled && keys.some((key) => isTaskKey(key) || isLogKey(key) || isSettingKey(key))) {
    reloadScheduled = true;
    setTimeout(() => {
      reloadScheduled = false;
      reload().catch(showError);
    }, 30);
  }
}

// ---------------------------------------------------------------------------
// Rendering

function render() {
  const now = Date.now();
  const { t, settings } = state;
  const sorted = sortTasks(state.tasks, settings, now);
  const fragment = document.createDocumentFragment();

  state.rows.clear();
  state.groups = [];

  if (sorted.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = t('noTasks');
    fragment.append(empty);
  } else if (settings.group_by_project) {
    for (const group of groupByProject(sorted)) {
      const header = $('#group-template').content.firstElementChild.cloneNode(true);
      header.querySelector('.group-name').textContent = group.project || t('noProject');
      fragment.append(header);
      state.groups.push({ tasks: group.tasks, timer: header.querySelector('.group-time') });
      fragment.append(...group.tasks.map(renderTask));
    }
  } else {
    fragment.append(...sorted.map(renderTask));
  }

  $('#list').replaceChildren(fragment);
  updateProjectsList();
  updateClock(now);
}

function renderTask(task) {
  const { t } = state;
  const row = $('#task-template').content.firstElementChild.cloneNode(true);
  const meta = [task.project, task.rate].filter(Boolean).join(' / ');
  const color = projectColor(task.project);

  row.dataset.id = task.id;
  row.classList.toggle('running', task.running);
  row.querySelector('.task-name').textContent = task.name;
  row.querySelector('.task-meta').textContent = meta;
  row.querySelector('.task-meta').hidden = meta === '';

  if (task.notes) {
    row.querySelector('.task-main').title = task.notes;
  }

  if (color) {
    row.style.setProperty('--project-color', color);
  }

  const play = row.querySelector('.play');
  const label = t(task.running ? 'stop' : 'start');
  play.title = label;
  play.setAttribute('aria-label', `${label}: ${task.name}`);
  play.setAttribute('aria-pressed', String(task.running));

  state.rows.set(task.id, { task, timer: row.querySelector('.timer') });
  return row;
}

/** Updates only the text that changes every second. */
function updateClock(now = Date.now()) {
  for (const { task, timer } of state.rows.values()) {
    const text = formatDuration(elapsed(task, now));
    if (timer.textContent !== text) {
      timer.textContent = text;
    }
  }

  for (const group of state.groups) {
    group.timer.textContent = formatDuration(totalSeconds(group.tasks, now));
  }

  $('#today').textContent = state.t('todayTime', formatDuration(secondsToday(state.tasks, state.logs, now)));
  $('#total').textContent = state.t('totalTime', formatDuration(totalSeconds(state.tasks, now)));
}

function startClock() {
  const tick = () => {
    updateClock();
    setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
  };
  tick();
}

function updateProjectsList() {
  const projects = [...new Set(state.tasks.map((task) => task.project).filter(Boolean))].sort();
  $('#projects').replaceChildren(...projects.map((project) => Object.assign(document.createElement('option'), { value: project })));
}

// ---------------------------------------------------------------------------
// Panels

function closeMenu() {
  const menu = $('#menu');
  if (menu.matches(':popover-open')) {
    menu.hidePopover();
  }
}

function showPanel(panel) {
  hideError();
  closeMenu();
  $('#list').hidden = panel !== null;
  $('#task-form').hidden = panel !== 'task';
  $('#confirm-form').hidden = panel !== 'confirm';
}

function showList() {
  state.editing = null;
  state.confirm = null;
  $('#task-form').reset();
  showPanel(null);
}

function openTaskForm(task = null) {
  const form = $('#task-form');
  form.reset();
  form.classList.toggle('editing', task !== null);
  state.editing = task?.id ?? null;

  if (task) {
    state.editingTime = formatDuration(elapsed(task));
    form.elements.name.value = task.name;
    form.elements.project.value = task.project;
    form.elements.time.value = state.editingTime;
    form.elements.rate.value = task.rate;
    form.elements.notes.value = task.notes;
  }

  showPanel('task');
  form.elements.name.focus();
}

function askConfirm(message, buttonLabel, action) {
  state.confirm = action;
  $('#confirm-message').textContent = message;
  $('#confirm-button').textContent = buttonLabel;
  showPanel('confirm');
  $('#confirm-button').focus();
}

let errorTimer;

function showError(error) {
  const message = typeof error === 'string' ? error : describeError(error);
  const element = $('#error');
  element.textContent = message;
  element.hidden = false;
  clearTimeout(errorTimer);
  errorTimer = setTimeout(hideError, 5000);
}

function hideError() {
  $('#error').hidden = true;
}

function describeError(error) {
  const message = String(error?.message ?? error);
  return /QUOTA|MAX_ITEMS/i.test(message) ? state.t('errorSyncQuota') : state.t('errorSave', message);
}

// ---------------------------------------------------------------------------
// Actions

async function onClick(event) {
  const button = event.target.closest('[data-action]');

  if (!button) {
    return;
  }

  const id = button.closest('[data-id]')?.dataset.id;
  const task = id ? state.tasks.find((item) => item.id === id) : null;
  const { t } = state;

  try {
    switch (button.dataset.action) {
      case 'new':
        openTaskForm();
        break;
      case 'cancel':
        showList();
        break;
      case 'toggle':
        await toggleTask(store, id, state.settings);
        break;
      case 'edit':
        openTaskForm(task);
        break;
      case 'reset':
        askConfirm(t('confirmReset', task.name), t('reset'), async () => {
          const latest = await store.get(task.id);
          if (latest) {
            await store.save([resetTask(latest, Date.now())]);
            await store.clearLogs([latest.id]);
          }
        });
        break;
      case 'delete':
        askConfirm(t('confirmDelete', task.name), t('delete'), () => store.remove([task.id]));
        break;
      case 'reset-all':
        askConfirm(t('confirmResetAll'), t('resetAll'), async () => {
          const now = Date.now();
          await store.save(state.tasks.map((item) => resetTask(item, now)));
          await store.clearLogs(state.tasks.map((item) => item.id));
        });
        break;
      case 'delete-all':
        askConfirm(t('confirmDeleteAll'), t('deleteAll'), () => store.removeAll());
        break;
      case 'export-summary':
        closeMenu();
        download(`SimpleTimeTracker_${fileStamp(Date.now())}.csv`, summaryCsv(state.tasks));
        break;
      case 'export-sessions':
        closeMenu();
        download(`SimpleTimeTracker_sessions_${fileStamp(Date.now())}.csv`, sessionsCsv(state.tasks, state.logs));
        break;
      case 'open-window':
        await openWindow();
        break;
      case 'options':
        await chrome.runtime.openOptionsPage();
        break;
    }
  } catch (error) {
    showError(error);
  }
}

async function onSaveTask(event) {
  event.preventDefault();
  const { elements } = event.target;
  const name = elements.name.value.trim();

  if (name === '') {
    showError(state.t('errorNameRequired'));
    elements.name.focus();
    return;
  }

  try {
    const now = Date.now();

    if (state.editing === null) {
      await store.save([createTask({ name, project: elements.project.value }, now)]);
    } else {
      const task = await store.get(state.editing);
      if (!task) {
        showList();
        return;
      }

      const fields = { name, project: elements.project.value, rate: elements.rate.value, notes: elements.notes.value };

      if (elements.time.value.trim() !== state.editingTime) {
        const seconds = parseDuration(elements.time.value);
        if (seconds === null) {
          showError(state.t('errorInvalidTime'));
          elements.time.focus();
          return;
        }
        fields.time = seconds;
      }

      await store.save([updateTask(task, fields, now)]);
    }

    showList();
  } catch (error) {
    showError(error);
  }
}

async function onConfirm(event) {
  event.preventDefault();
  const action = state.confirm;
  showList();

  try {
    await action?.();
  } catch (error) {
    showError(error);
  }
}

function download(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: filename });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Opens the tracker in its own small window that can stay open, e.g. on another screen (issues #7, #18). */
async function openWindow() {
  const url = chrome.runtime.getURL('popup.html?view=window');
  const [existing] = await chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [url] });

  if (existing) {
    await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.windows.create({ url, type: 'popup', width: 440, height: 560 });
  }

  window.close();
}
