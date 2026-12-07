// Settings live in chrome.storage.local under the same keys v2 used, so existing
// preferences carry over. New keys get defaults.

import { IDLE_MINUTES } from './idle.js';

export const DEFAULT_SETTINGS = Object.freeze({
  dynamic_tasks: false,
  sort_by: 'id',
  sort_direction: 'asc',
  language: 'auto',
  group_by_project: false,
  project_colors: false,
  project_color_map: {},
  running_color: '',
  hover_color: '',
  min_timer_seconds: 0,
  sync_enabled: false,
  badge_time: true,
  single_task: false,
  idle_detection: false,
  idle_minutes: 10,
  countdown_notify: false,
  // A copy of the tasks once a day, kept in this browser (see daily-backup.js).
  auto_backup: false,
  show_archived: false,
  // Projects whose group is collapsed in the popup, as shown in the group header.
  collapsed_groups: [],
});

export const SORT_FIELDS = ['id', 'name', 'project', 'start', 'time'];

export async function getSettings(local) {
  const settings = await local.get(structuredClone({ ...DEFAULT_SETTINGS }));

  if (!SORT_FIELDS.includes(settings.sort_by)) {
    settings.sort_by = DEFAULT_SETTINGS.sort_by;
  }

  if (!IDLE_MINUTES.includes(Number(settings.idle_minutes))) {
    settings.idle_minutes = DEFAULT_SETTINGS.idle_minutes;
  }

  if (!settings.project_color_map || typeof settings.project_color_map !== 'object') {
    settings.project_color_map = {};
  }

  settings.min_timer_seconds = Math.max(0, Math.floor(Number(settings.min_timer_seconds) || 0));
  settings.collapsed_groups = Array.isArray(settings.collapsed_groups)
    ? [...new Set(settings.collapsed_groups.filter((project) => typeof project === 'string'))]
    : [];

  return settings;
}

/** The collapsed groups after a click on a group header. */
export function toggleCollapsed(collapsed, project) {
  return collapsed.includes(project) ? collapsed.filter((item) => item !== project) : [...collapsed, project];
}

/** The collapsed groups with this project open, e.g. when a task is saved into it. */
export function expandGroup(collapsed, project) {
  return collapsed.filter((item) => item !== project);
}

export function isSettingKey(key) {
  return Object.hasOwn(DEFAULT_SETTINGS, key);
}
