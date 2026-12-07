import { adjust, discardIdle, setArchived, toggleTask } from './lib/actions.js';
import { sessionsCsv, summaryCsv } from './lib/csv.js';
import { formatEarnings, taskEarnings } from './lib/earnings.js';
import { setupI18n } from './lib/i18n.js';
import { migrate } from './lib/migrate.js';
import { expandGroup, getSettings, isSettingKey, toggleCollapsed } from './lib/settings.js';
import { isLogKey, isTaskKey, TaskStore } from './lib/store.js';
import {
  countdownEnd, createTask, elapsed, groupByProject, projectColor, remainingSeconds, resetTask, secondsThisWeek,
  secondsToday, sortTasks, totalSeconds, updateTask,
} from './lib/tasks.js';
import { fileStamp, firstDayOfWeek, formatClock, formatDuration, formatHoursMinutes, parseDuration } from './lib/time.js';

const store = new TaskStore(chrome.storage);
const local = chrome.storage.local;
const $ = (selector) => document.querySelector(selector);

const ADJUST_SECONDS = 5 * 60;
const UNDO_SECONDS = 10;
// The week starts on Monday or Sunday depending on where the browser is set up.
const FIRST_DAY_OF_WEEK = firstDayOfWeek(navigator.language);
const FLAG_KEYS = ['idle_pending'];

const state = {
  t: (key) => key,
  settings: null,
  tasks: [],
  logs: {},
  idlePending: null,
  /** id -> { task, timer, meta } for the rendered rows, so the clock only touches what changes */
  rows: new Map(),
  groups: [],
  editing: null,
  editingTime: '',
  editingCountdown: '',
  confirm: null,
  /** What is typed in the find box: the list shows only the tasks that match it. */
  query: '',
  /** The tasks and sessions as they were before the last delete, reset or archive. */
  undo: null,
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

  // Listen first: changes made while the page starts (sync, options, service worker)
  // are picked up by the refresh at the end of init.
  chrome.storage.onChanged.addListener(onStorageChanged);

  await migrate({ local });
  state.settings = await getSettings(local);
  state.t = await setupI18n(state.settings.language);

  // Opening the tracker acknowledges a finished countdown ("END" on the icon).
  await local.remove('countdown_done');

  document.addEventListener('click', onClick);
  $('#task-form').addEventListener('submit', onSaveTask);
  $('#confirm-form').addEventListener('submit', onConfirm);
  $('#find').addEventListener('input', onFind);
  $('#find').addEventListener('keydown', onFindKey);
  for (const menu of document.querySelectorAll('.menu')) {
    menu.addEventListener('toggle', onMenuToggle);
    menu.addEventListener('keydown', onMenuKey);
  }
  document.addEventListener('keydown', onKey);

  ready = true;
  await refreshSettings();
  await reload();
  startClock();
}

/** Re-reads the settings; a new language needs the page translated again, so it reloads. */
async function refreshSettings() {
  const settings = await getSettings(local);

  if (settings.language !== state.settings.language) {
    location.reload();
    return;
  }

  state.settings = settings;
  applyAppearance();
}

function applyAppearance() {
  const { settings } = state;
  const color = (value) => (/^#[0-9a-f]{6}$/i.test(value) ? value : '');
  document.documentElement.style.setProperty('--running', color(settings.running_color));
  document.documentElement.style.setProperty('--hover-custom', color(settings.hover_color));
  document.body.classList.toggle('project-colors', settings.project_colors);
  $('#toggle-archived').textContent = state.t(settings.show_archived ? 'hideArchived' : 'showArchived');
}

async function reload() {
  const [tasks, logs, flags] = await Promise.all([store.list(), store.logs(), local.get(FLAG_KEYS)]);
  state.tasks = tasks;
  state.logs = logs;
  state.idlePending = flags.idle_pending ?? null;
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
  if (!reloadScheduled && keys.some((key) => isTaskKey(key) || isLogKey(key) || isSettingKey(key) || FLAG_KEYS.includes(key))) {
    reloadScheduled = true;
    setTimeout(() => {
      reloadScheduled = false;
      reload().catch(showError);
    }, 30);
  }
}

// ---------------------------------------------------------------------------
// Rendering

const activeTasks = () => state.tasks.filter((task) => !task.archived);

/** Whether a task's name or project contains the text typed in the find box. */
function matches(task, query) {
  const text = query.trim().toLocaleLowerCase();
  return text === '' || [task.name, task.project].some((value) => value.toLocaleLowerCase().includes(text));
}

function render() {
  const now = Date.now();
  const { t, settings, query } = state;
  const searching = query.trim() !== '';
  const shown = state.tasks.filter((task) => matches(task, query));
  const active = sortTasks(shown.filter((task) => !task.archived), settings, now);
  // A search looks in the archive too, so an archived task can be found again.
  const archived = sortTasks(shown.filter((task) => task.archived), settings, now);
  const showArchived = settings.show_archived || searching;
  const fragment = document.createDocumentFragment();
  // The list is drawn again, so the group header or task button that had the focus gets it back.
  const focused = document.activeElement?.closest?.('#list .group-toggle, #list .task [data-action]');
  const focusedGroup = focused?.dataset.project;
  const focusedTask = focused?.closest('.task') ? { id: focused.closest('.task').dataset.id, action: focused.dataset.action } : null;

  state.rows.clear();
  state.groups = [];

  if (active.length === 0 && (archived.length === 0 || !showArchived)) {
    fragment.append(searching ? emptyState(t('noMatches', query.trim()), t('noMatchesHint')) : emptyState(t('noTasks'), t('noTasksHint'), t('popupKeys')));
  } else if (settings.group_by_project) {
    for (const group of groupByProject(active)) {
      // While searching, every group shows what it found.
      const collapsed = !searching && settings.collapsed_groups.includes(group.project);
      fragment.append(renderGroup(group.project || t('noProject'), group.tasks, { project: group.project, collapsed }));
      if (!collapsed) {
        fragment.append(...group.tasks.map(renderTask));
      }
    }
  } else {
    fragment.append(...active.map(renderTask));
  }

  if (showArchived && archived.length > 0) {
    fragment.append(renderGroup(`${t('archived')} (${archived.length})`, null), ...archived.map(renderTask));
  }

  $('#list').replaceChildren(fragment);
  if (focusedGroup !== undefined) {
    [...$('#list').querySelectorAll('.group-toggle')].find((toggle) => toggle.dataset.project === focusedGroup)?.focus();
  }
  if (focusedTask) {
    const row = [...$('#list').querySelectorAll('.task')].find((item) => item.dataset.id === focusedTask.id);
    (row?.querySelector(`[data-action="${focusedTask.action}"]`) ?? row?.querySelector('.play'))?.focus();
  }
  renderIdleBanner();
  updateProjectsList();
  updateClock(now);
}

function emptyState(title, hint, keys = '') {
  const box = Object.assign(document.createElement('div'), { className: 'empty' });
  box.append(
    Object.assign(document.createElement('p'), { className: 'empty-title', textContent: title }),
    Object.assign(document.createElement('p'), { className: 'empty-hint', textContent: hint }),
  );
  if (keys) {
    box.append(Object.assign(document.createElement('p'), { className: 'empty-keys', textContent: keys }));
  }
  return box;
}

/**
 * A group header; `tasks` gets a live subtotal, null shows none. A project group
 * opens and closes with a click on its header; a closed group with a running task
 * looks like a running task.
 */
function renderGroup(title, tasks, { project = null, collapsed = false } = {}) {
  const header = $('#group-template').content.firstElementChild.cloneNode(true);
  const toggle = header.querySelector('.group-toggle');
  header.querySelector('.group-name').textContent = title;

  if (project === null) {
    toggle.replaceWith(...toggle.childNodes);
  } else {
    toggle.dataset.project = project;
    toggle.setAttribute('aria-expanded', String(!collapsed));
    header.classList.toggle('running', collapsed && tasks.some((task) => task.running));
  }

  if (tasks) {
    state.groups.push({ tasks, timer: header.querySelector('.group-time') });
  }
  return header;
}

function renderTask(task) {
  const { t, settings } = state;
  const row = $('#task-template').content.firstElementChild.cloneNode(true);
  const color = projectColor(task.project, settings.project_color_map);

  row.dataset.id = task.id;
  row.classList.toggle('running', task.running);
  row.classList.toggle('archived', task.archived);
  row.querySelector('.task-name').textContent = task.name;

  if (task.notes) {
    row.querySelector('.task-main').title = task.notes;
  }

  if (color) {
    row.style.setProperty('--project-color', color);
  }

  // Archived tasks are not timed: no ±5, no play button.
  if (task.archived) {
    row.querySelector('.adjust').remove();
    row.querySelector('.play').remove();
  }

  const menuButton = row.querySelector('.menu-button');
  menuButton.setAttribute('aria-label', `${t('taskActions')}: ${task.name}`);

  // The list was drawn again while this task's menu is open.
  const menu = $('#task-menu');
  if (menu.dataset.id === task.id && menu.matches(':popover-open')) {
    row.classList.add('menu-open');
    menu.anchor = menuButton;
  }

  const play = row.querySelector('.play');
  if (play) {
    const label = t(task.running ? 'stop' : 'start');
    play.title = label;
    play.setAttribute('aria-label', `${label}: ${task.name}`);
    play.setAttribute('aria-pressed', String(task.running));
  }

  state.rows.set(task.id, { task, timer: row.querySelector('.timer'), meta: row.querySelector('.task-meta') });
  return row;
}

function metaText(task, now) {
  const parts = [[task.project, task.rate].filter(Boolean).join(' / ')];
  const earned = taskEarnings(task, now);

  if (earned) {
    parts.push(earned.rate.format(earned.value, document.documentElement.lang));
  }
  if (task.countdown > 0) {
    parts.push(`⏳ ${formatDuration(task.countdown)}`);
  }

  return parts.filter(Boolean).join(' · ');
}

/** Sets the text, and hides the element while it is empty. */
function showText(element, text) {
  if (element.textContent !== text) {
    element.textContent = text;
  }
  element.hidden = text === '';
}

let countdownReported = 0;

/** Updates only the text that changes every second. */
function updateClock(now = Date.now()) {
  const { t } = state;

  for (const { task, timer, meta } of state.rows.values()) {
    const countingDown = task.running && task.countdown > 0;
    const text = formatDuration(countingDown ? remainingSeconds(task, now) : elapsed(task, now));
    const info = metaText(task, now);

    if (timer.textContent !== text) {
      timer.textContent = text;
    }
    timer.classList.toggle('counting-down', countingDown);
    if (meta.textContent !== info) {
      meta.textContent = info;
      meta.hidden = info === '';
    }
  }

  for (const group of state.groups) {
    group.timer.textContent = formatDuration(totalSeconds(group.tasks, now));
  }

  // The footer shows hours and minutes, and leaves out what is still zero.
  const active = activeTasks();
  const times = [
    ['#today', 'todayTime', secondsToday(state.tasks, state.logs, now)],
    ['#week', 'weekTime', secondsThisWeek(state.tasks, state.logs, now, FIRST_DAY_OF_WEEK)],
    ['#total', 'totalTime', totalSeconds(active, now)],
  ];

  for (const [selector, key, seconds] of times) {
    showText($(selector), seconds < 60 ? '' : t(key, formatHoursMinutes(seconds)));
  }

  const earnings = formatEarnings(active, now, document.documentElement.lang);
  showText($('#earnings'), earnings.length > 0 ? t('earnedTotal', earnings.join(' · ')) : '');
  $('#footer').hidden = times.every(([, , seconds]) => seconds < 60) && earnings.length === 0;

  // A countdown is over: the service worker stops it and notifies. Wake it once in
  // case its alarm is late.
  const ended = state.tasks.some((task) => countdownEnd(task) !== null && countdownEnd(task) <= now);
  if (ended && now - countdownReported > 5000) {
    countdownReported = now;
    chrome.runtime.sendMessage({ type: 'refresh' }).catch(() => {});
  }
}

function startClock() {
  const tick = () => {
    updateClock();
    setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
  };
  tick();
}

function renderIdleBanner() {
  const pending = state.idlePending;
  const banner = $('#idle-banner');

  if (!pending) {
    banner.hidden = true;
    return;
  }

  const seconds = Math.round((pending.to - pending.from) / 1000);
  $('#idle-message').textContent = state.t('idleMessage', formatClock(pending.from).slice(0, 5), formatClock(pending.to).slice(0, 5), formatDuration(seconds));
  banner.hidden = false;
}

function updateProjectsList() {
  const projects = [...new Set(state.tasks.map((task) => task.project).filter(Boolean))].sort();
  $('#projects').replaceChildren(...projects.map((project) => Object.assign(document.createElement('option'), { value: project })));
}

// ---------------------------------------------------------------------------
// Panels

function closeMenu() {
  for (const menu of document.querySelectorAll('.menu:popover-open')) {
    menu.hidePopover();
  }
}

/**
 * Opens the menu of one task under its ⋯ button. The menu is shared by all rows:
 * a click on another row's button moves it there, a second click closes it.
 */
function openTaskMenu(button, task) {
  const menu = $('#task-menu');
  const wasOpen = menu.matches(':popover-open') && menu.dataset.id === task.id;

  // Closing and opening in one go sends a single toggle event, so the previous row is cleaned up here.
  closeMenu();
  clearMenuState();
  if (wasOpen) {
    return;
  }

  menu.dataset.id = task.id;
  menu.anchor = button;
  menu.querySelector('[data-action="reset"]').hidden = task.archived;
  menu.querySelector('[data-action="archive"]').hidden = task.archived;
  menu.querySelector('[data-action="unarchive"]').hidden = !task.archived;

  menu.showPopover();
  placeMenu(menu, button);
  button.closest('.task').classList.add('menu-open');
  menu.querySelector('button:not([hidden])').focus();
}

/** Below the button, or above it when there is no room below. */
function placeMenu(menu, button) {
  const box = button.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = menu;
  let top = box.bottom + 2;

  if (top + height > innerHeight && box.top - height - 2 >= 0) {
    top = box.top - height - 2;
  }

  menu.style.left = `${Math.max(4, Math.min(box.right - width, innerWidth - width - 4))}px`;
  menu.style.top = `${top}px`;
  makeRoom(menu);
}

/** The popup is only as tall as its content; it grows so that an open menu is not cut off. */
function makeRoom(menu) {
  const bottom = menu.getBoundingClientRect().bottom + scrollY + 8;
  if (!isWindow && bottom > document.body.offsetHeight) {
    document.body.style.minHeight = `${bottom}px`;
  }
}

function clearMenuState() {
  document.body.style.minHeight = '';
  for (const row of document.querySelectorAll('.task.menu-open')) {
    row.classList.remove('menu-open');
  }
}

function onMenuToggle(event) {
  if (event.newState === 'open') {
    makeRoom(event.target);
  } else {
    clearMenuState();
  }
}

/** Arrow keys move through a menu; Escape closes it and goes back to its button. */
function onMenuKey(event) {
  const menu = event.currentTarget;
  const items = [...menu.querySelectorAll('button:not([hidden])')];
  const index = items.indexOf(document.activeElement);
  const next = {
    ArrowDown: items[(index + 1) % items.length],
    ArrowUp: items[(index - 1 + items.length) % items.length],
    Home: items[0],
    End: items.at(-1),
  }[event.key];

  if (next) {
    event.preventDefault();
    next.focus();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    menu.hidePopover();
    const anchor = menu.id === 'task-menu' ? menu.anchor : document.querySelector(`[popovertarget="${menu.id}"]`);
    if (anchor?.isConnected) {
      anchor.focus();
    }
  }
}

function showPanel(panel) {
  hideError();
  closeMenu();
  if (panel !== null) {
    hideUndo();
  }
  $('#list').hidden = panel !== null;
  $('#find').hidden = panel !== null;
  $('#idle-banner').hidden = panel !== null || !state.idlePending;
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
  state.editingCountdown = task?.countdown ? formatDuration(task.countdown) : '';
  form.elements.countdown.value = state.editingCountdown;
  // A new task starts with what was typed in the find box.
  form.elements.name.value = task ? '' : state.query.trim();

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

function askConfirm(message, buttonLabel, action, { danger = true } = {}) {
  state.confirm = action;
  $('#confirm-message').textContent = message;
  $('#confirm-message').classList.toggle('danger-text', danger);
  $('#confirm-button').textContent = buttonLabel;
  $('#confirm-button').classList.toggle('danger', danger);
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
// Keyboard

/**
 * Keys of the list: N adds a task, / goes to the find box, the arrows move between
 * tasks and group headers, and Space or Enter starts or stops the task in focus.
 */
function onKey(event) {
  if (event.key === 'Escape' && !$('#list').checkVisibility()) {
    event.preventDefault();
    showList();
    return;
  }

  const typing = event.target.closest?.('input, textarea, select');
  if (typing || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey
    || $('#list').hidden || document.querySelector('.menu:popover-open')) {
    return;
  }

  if (event.key.toLowerCase() === 'n' || event.code === 'KeyN') {
    event.preventDefault();
    openTaskForm();
  } else if (event.key === '/') {
    event.preventDefault();
    $('#find').focus();
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    moveFocus(event.key === 'ArrowDown' ? 1 : -1);
  }
}

/** Moves the focus to the next or previous task or group header; above the first is the find box. */
function moveFocus(step) {
  const stops = [$('#find'), ...$('#list').querySelectorAll('.group-toggle, .task')];
  const active = document.activeElement;
  const current = stops.findIndex((stop) => stop === active || (stop.classList.contains('task') && stop.contains(active)));
  const next = stops[current === -1 ? (step > 0 ? 1 : stops.length - 1) : current + step];

  if (next) {
    (next.classList.contains('task') ? next.querySelector('.play') ?? next.querySelector('.menu-button') : next).focus();
  }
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
  const { t, settings } = state;

  // An item of a menu was picked.
  if (button.closest('.menu')) {
    closeMenu();
  }

  try {
    switch (button.dataset.action) {
      case 'new':
        openTaskForm();
        break;
      case 'cancel':
        showList();
        break;
      case 'toggle-group':
        settings.collapsed_groups = toggleCollapsed(settings.collapsed_groups, button.dataset.project);
        render();
        await local.set({ collapsed_groups: settings.collapsed_groups });
        break;
      case 'task-menu':
        // The menu is opened here rather than by the browser, so it can move between rows.
        event.preventDefault();
        openTaskMenu(button, task);
        break;
      case 'toggle':
        await toggleTask(store, id, settings);
        break;
      case 'minus':
        await adjust(store, id, -ADJUST_SECONDS);
        break;
      case 'plus':
        await adjust(store, id, ADJUST_SECONDS);
        break;
      case 'edit':
        openTaskForm(task);
        break;
      case 'archive':
        // Archiving can be undone, so it is asked without the red of reset and delete.
        askConfirm(t('confirmArchive', task.name), t('archive'), () => undoable(t('taskArchived', task.name), [id], () => setArchived(store, id, true, settings)), { danger: false });
        break;
      case 'unarchive':
        await setArchived(store, id, false, settings);
        break;
      case 'reset':
        askConfirm(t('confirmReset', task.name), t('reset'), () => undoable(t('taskReset', task.name), [id], async () => {
          const latest = await store.get(id);
          if (latest) {
            await store.save([resetTask(latest, Date.now())]);
            await store.clearLogs([id]);
          }
        }));
        break;
      case 'delete':
        askConfirm(t('confirmDelete', task.name), t('delete'), () => undoable(t('taskDeleted', task.name), [id], () => store.remove([id])));
        break;
      case 'reset-all':
        askConfirm(t('confirmResetAll'), t('resetAll'), () => undoable(t('allReset'), null, async () => {
          const now = Date.now();
          const tasks = await store.list();
          await store.save(tasks.map((item) => resetTask(item, now)));
          await store.clearLogs(tasks.map((item) => item.id));
        }));
        break;
      case 'delete-all':
        askConfirm(t('confirmDeleteAll'), t('deleteAll'), () => undoable(t('allDeleted'), null, () => store.removeAll()));
        break;
      case 'undo':
        await undo();
        break;
      case 'toggle-archived':
        closeMenu();
        await local.set({ show_archived: !settings.show_archived });
        break;
      case 'idle-discard':
        await discardIdle(store, state.idlePending);
        await local.remove('idle_pending');
        break;
      case 'idle-keep':
        await local.remove('idle_pending');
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

function onFind() {
  state.query = $('#find').value;
  closeMenu();
  render();
}

function clearFind() {
  $('#find').value = '';
  state.query = '';
}

function onFindKey(event) {
  if (event.key === 'Enter') {
    event.preventDefault();
    quickAdd().catch(showError);
  } else if (event.key === 'ArrowDown') {
    event.preventDefault();
    moveFocus(1);
  } else if (event.key === 'Escape' && event.target.value !== '') {
    // The first Escape empties the box; the next one closes the popup as usual.
    event.preventDefault();
    clearFind();
    render();
  }
}

/**
 * Enter in the find box starts the task with that name, or adds it and starts it.
 * Its group opens, so the running task can be seen.
 */
async function quickAdd() {
  const name = $('#find').value.trim();
  const { settings } = state;

  if (name === '') {
    return;
  }

  const sameName = (task) => task.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase();
  let task = activeTasks().find(sameName) ?? state.tasks.find(sameName);

  if (!task) {
    task = createTask({ name }, Date.now());
    await store.save([task]);
  }
  if (!task.running) {
    await toggleTask(store, task.id, settings);
  }

  clearFind();
  render();

  const project = task.project.trim();
  if (settings.group_by_project && settings.collapsed_groups.includes(project)) {
    await local.set({ collapsed_groups: expandGroup(settings.collapsed_groups, project) });
  }
}

/**
 * Runs a change to the tasks with these ids (null: all of them) and offers to undo it
 * for a few seconds, by writing them back as they were with their sessions.
 */
async function undoable(message, ids, change) {
  const [tasks, logs] = await Promise.all([store.list(), store.logs()]);
  const touched = ids === null ? tasks : tasks.filter((task) => ids.includes(task.id));
  const before = { tasks: touched, logs: Object.fromEntries(touched.map((task) => [task.id, logs[task.id] ?? []])) };

  await change();

  state.undo = before;
  $('#toast-message').textContent = message;
  $('#toast').hidden = false;
  clearTimeout(undoTimer);
  undoTimer = setTimeout(hideUndo, UNDO_SECONDS * 1000);
}

let undoTimer;

function hideUndo() {
  clearTimeout(undoTimer);
  state.undo = null;
  $('#toast').hidden = true;
}

async function undo() {
  const before = state.undo;
  hideUndo();

  if (before) {
    // Newer than the change, so the restored copy wins wherever copies are merged.
    const now = Date.now();
    await store.restore(before.tasks.map((task) => ({ ...task, updatedAt: now })), before.logs);
  }
}

/** Reads the countdown field: "" for none, else seconds, or null when it is not a duration. */
function readCountdown(input) {
  const text = input.value.trim();
  return text === '' ? 0 : parseDuration(text);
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

  const countdown = readCountdown(elements.countdown);
  if (countdown === null) {
    showError(state.t('errorInvalidCountdown'));
    elements.countdown.focus();
    return;
  }

  try {
    const now = Date.now();

    if (state.editing === null) {
      await store.save([createTask({ name, project: elements.project.value, countdown }, now)]);
      clearFind();
    } else {
      const task = await store.get(state.editing);
      if (!task) {
        showList();
        return;
      }

      const fields = { name, project: elements.project.value, rate: elements.rate.value, notes: elements.notes.value };

      if (elements.countdown.value.trim() !== state.editingCountdown) {
        fields.countdown = countdown;
      }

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

    // A task saved into a collapsed group would seem to disappear, so that group opens.
    const project = elements.project.value.trim();
    if (state.settings.collapsed_groups.includes(project)) {
      await local.set({ collapsed_groups: expandGroup(state.settings.collapsed_groups, project) });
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
