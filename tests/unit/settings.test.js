import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, getSettings, isSettingKey } from '../../js/lib/settings.js';
import { createChromeStorage } from '../helpers/chrome-storage.js';

describe('getSettings', () => {
  it('fills in defaults, with the new features off', async () => {
    const settings = await getSettings(createChromeStorage().local);
    expect(settings).toEqual(DEFAULT_SETTINGS);
    expect(settings).toMatchObject({ single_task: false, idle_detection: false, countdown_notify: false, badge_time: true });
  });

  it('keeps v2 settings and repairs broken values', async () => {
    const { local } = createChromeStorage();
    await local.set({ sort_by: 'nope', dynamic_tasks: true, idle_minutes: 7, project_color_map: 'x', min_timer_seconds: '12.7' });

    expect(await getSettings(local)).toMatchObject({
      sort_by: 'id', dynamic_tasks: true, idle_minutes: 10, project_color_map: {}, min_timer_seconds: 12,
    });
  });

  it('does not share the default color map between calls', async () => {
    const { local } = createChromeStorage();
    (await getSettings(local)).project_color_map.acme = '#000000';
    expect((await getSettings(local)).project_color_map).toEqual({});
  });

  it('knows its keys', () => {
    expect(isSettingKey('idle_minutes')).toBe(true);
    expect(isSettingKey('task:abc')).toBe(false);
  });
});
