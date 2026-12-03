// Settings live in chrome.storage.local under the same keys v2 used, so existing
// preferences carry over. New keys get defaults.

export const DEFAULT_SETTINGS = Object.freeze({
  dynamic_tasks: false,
  sort_by: 'id',
  sort_direction: 'asc',
  language: 'auto',
  group_by_project: false,
  project_colors: false,
  running_color: '',
  min_timer_seconds: 0,
  sync_enabled: false,
});

export const SORT_FIELDS = ['id', 'name', 'project', 'start', 'time'];

export async function getSettings(local) {
  const settings = await local.get({ ...DEFAULT_SETTINGS });

  if (!SORT_FIELDS.includes(settings.sort_by)) {
    settings.sort_by = DEFAULT_SETTINGS.sort_by;
  }

  settings.min_timer_seconds = Math.max(0, Math.floor(Number(settings.min_timer_seconds) || 0));

  return settings;
}

export function isSettingKey(key) {
  return Object.hasOwn(DEFAULT_SETTINGS, key);
}
