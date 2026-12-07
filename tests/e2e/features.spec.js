import { addTask, badgeText, expect, taskAction, test } from './fixtures.js';

const row = (popup, name) => popup.locator('.task', { hasText: name });

async function openOptions(context, extensionUrl) {
  const options = await context.newPage();
  await options.goto(extensionUrl('options.html'));
  await expect(options.locator('#shortcuts')).not.toBeEmpty();
  return options;
}

test('shows the version in the options, not in the popup', async ({ context, popup, extensionUrl }) => {
  const options = await openOptions(context, extensionUrl);
  await expect(options.locator('#version')).toHaveText(/^\d+\.\d+\.\d+$/);
  await expect(popup.locator('#version')).toHaveCount(0);
});

test('adds and subtracts five minutes', async ({ popup }) => {
  await addTask(popup, 'Forgot to start');
  const task = row(popup, 'Forgot to start');

  await task.hover();
  await task.getByRole('button', { name: 'Add 5 minutes' }).click();
  await task.getByRole('button', { name: 'Add 5 minutes' }).click();
  await expect(task.locator('.timer')).toHaveText('0:10:00');

  await task.getByRole('button', { name: 'Subtract 5 minutes' }).click();
  await expect(task.locator('.timer')).toHaveText('0:05:00');
});

test('archives a task and brings it back', async ({ popup }) => {
  await addTask(popup, 'Finished project');
  await addTask(popup, 'Still going');
  await row(popup, 'Finished project').locator('.play').click();
  await expect(row(popup, 'Finished project')).toHaveClass(/running/);

  await taskAction(popup, 'Finished project', 'Archive');
  await expect(popup.locator('#confirm-message')).toHaveText('Archive “Finished project”?');
  await expect(popup.locator('#confirm-button')).not.toHaveClass(/danger/);
  await popup.getByRole('button', { name: 'Cancel' }).click();
  await expect(row(popup, 'Finished project')).toHaveClass(/running/);

  await taskAction(popup, 'Finished project', 'Archive');
  await popup.locator('#confirm-button').click();
  await expect(row(popup, 'Finished project')).toHaveCount(0);
  await expect.poll(() => badgeText(popup)).toBe('');

  await popup.getByRole('button', { name: 'More' }).click();
  await popup.getByRole('button', { name: 'Show archived tasks' }).click();
  await expect(popup.locator('.group-name')).toHaveText('Archived (1)');
  const archived = row(popup, 'Finished project');
  await expect(archived).toHaveClass(/archived/);
  await expect(archived.locator('.play')).toHaveCount(0);

  await taskAction(popup, 'Finished project', 'Unarchive');
  await expect(popup.locator('.group-name')).toHaveCount(0);
  await expect(row(popup, 'Finished project')).not.toHaveClass(/archived/);
});

test('stops a countdown when it ends', async ({ popup }) => {
  await popup.getByRole('button', { name: 'New' }).click();
  await popup.getByLabel('Task name').fill('Pomodoro');
  await popup.getByLabel('Countdown').fill('soon');
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(popup.locator('#error')).toHaveText('Enter the countdown like 25m, 1h 30m or 0:25:00.');

  await popup.getByLabel('Countdown').fill('2s');
  await popup.getByRole('button', { name: 'Save' }).click();

  const task = row(popup, 'Pomodoro');
  await expect(task.locator('.task-meta')).toHaveText('⏳ 0:00:02');
  await task.locator('.play').click();
  await expect(task.locator('.timer')).toHaveClass(/counting-down/);

  await expect(task).not.toHaveClass(/running/, { timeout: 10_000 });
  await expect(task.locator('.timer')).toHaveText('0:00:02');
  await expect.poll(() => badgeText(popup), { timeout: 10_000 }).toBe('END');

  await popup.reload();
  await expect.poll(() => badgeText(popup)).toBe('');
});

test('runs one task at a time in single-task mode', async ({ context, popup, extensionUrl }) => {
  const options = await openOptions(context, extensionUrl);
  await options.getByLabel('Only one task can run at a time').check();
  await expect(options.locator('#status')).toHaveText('Saved.');

  await addTask(popup, 'First');
  await addTask(popup, 'Second');
  await row(popup, 'First').locator('.play').click();
  await expect(row(popup, 'First')).toHaveClass(/running/);

  await row(popup, 'Second').locator('.play').click();
  await expect(row(popup, 'Second')).toHaveClass(/running/);
  await expect(row(popup, 'First')).not.toHaveClass(/running/);
});

test('picks a color per project in the options', async ({ context, popup, extensionUrl }) => {
  await addTask(popup, 'Logo', 'Branding');

  const options = await openOptions(context, extensionUrl);
  await options.getByLabel('Color tasks by project').check();
  const picker = options.locator('.project-color', { hasText: 'Branding' }).locator('input[type=color]');
  await picker.fill('#123456');
  await expect(options.locator('#status')).toHaveText('Saved.');

  await expect.poll(() => row(popup, 'Logo').evaluate((element) => getComputedStyle(element).borderLeftColor)).toBe('rgb(18, 52, 86)');
});

test('offers to remove the time away from the computer', async ({ popup }) => {
  await addTask(popup, 'Deep work');
  await row(popup, 'Deep work').locator('.play').click();
  const id = await row(popup, 'Deep work').getAttribute('data-id');

  // What the service worker stores when chrome.idle reports the user back.
  await popup.evaluate((taskIds) => {
    const to = Date.now();
    return chrome.storage.local.set({ idle_pending: { from: to - 20 * 60_000, to, taskIds } });
  }, [id]);

  await expect(popup.locator('#idle-message')).toContainText('(0:20:00)');
  await expect.poll(() => badgeText(popup)).toBe('0m');

  await popup.getByRole('button', { name: 'Remove that time' }).click();
  await expect(popup.locator('#idle-banner')).toBeHidden();
  expect(await popup.evaluate(() => chrome.storage.local.get('idle_pending'))).toEqual({});
  await expect(row(popup, 'Deep work')).toHaveClass(/running/);
});

test('keeps idle detection off until it is turned on', async ({ context, extensionUrl }) => {
  const options = await openOptions(context, extensionUrl);
  const toggle = options.getByLabel('Offer to remove the time I was away from the computer');
  const minutes = options.getByLabel('Away after');

  await expect(toggle).not.toBeChecked();
  await expect(minutes).toBeDisabled();
  await expect(minutes).toHaveValue('10');

  await toggle.check();
  await expect(minutes).toBeEnabled();
  await minutes.selectOption('5');
  await expect(options.locator('#status')).toHaveText('Saved.');
  expect(await options.evaluate(() => chrome.storage.local.get(['idle_detection', 'idle_minutes']))).toEqual({ idle_detection: true, idle_minutes: 5 });
});

test('collapses a project group and keeps it collapsed', async ({ popup }) => {
  await popup.evaluate(() => chrome.storage.local.set({ group_by_project: true }));
  await addTask(popup, 'One', 'Alpha');
  await addTask(popup, 'Two', 'Beta');

  const alpha = popup.getByRole('button', { name: /^Alpha/ });
  await expect(alpha).toHaveAttribute('aria-expanded', 'true');

  await alpha.click();
  await expect(alpha).toHaveAttribute('aria-expanded', 'false');
  await expect(row(popup, 'One')).toHaveCount(0);
  await expect(row(popup, 'Two')).toBeVisible();
  await expect(alpha).toBeFocused();

  await popup.reload();
  await expect(popup.getByRole('button', { name: /^Alpha/ })).toHaveAttribute('aria-expanded', 'false');
  await expect(row(popup, 'One')).toHaveCount(0);

  await popup.getByRole('button', { name: /^Alpha/ }).press('Enter');
  await expect(row(popup, 'One')).toBeVisible();
  expect(await popup.evaluate(() => chrome.storage.local.get('collapsed_groups'))).toEqual({ collapsed_groups: [] });
});

test('shows a running task in a collapsed group and opens the group for a new task', async ({ popup }) => {
  await popup.evaluate(() => chrome.storage.local.set({ group_by_project: true }));
  await addTask(popup, 'One', 'Alpha');
  await row(popup, 'One').getByRole('button', { name: 'Start: One' }).click();

  const alpha = popup.getByRole('button', { name: /^Alpha/ });
  await alpha.click();
  await expect(popup.locator('.group', { has: alpha })).toHaveClass(/running/);

  await addTask(popup, 'Three', 'Alpha');
  await expect(alpha).toHaveAttribute('aria-expanded', 'true');
  await expect(row(popup, 'One')).toBeVisible();
  await expect(popup.locator('.group', { has: alpha })).not.toHaveClass(/running/);
});

test('keeps the archived header a plain heading', async ({ popup }) => {
  await popup.evaluate(() => chrome.storage.local.set({ group_by_project: true, show_archived: true }));
  await addTask(popup, 'Old', 'Alpha');
  await taskAction(popup, 'Old', 'Archive');
  await popup.locator('#confirm-button').click();

  await expect(popup.locator('.group-name')).toHaveText(['Archived (1)']);
  await expect(popup.locator('.group-toggle')).toHaveCount(0);
});

test('keeps the row actions in a menu that shows what fits the task', async ({ popup }) => {
  await addTask(popup, 'First');
  await addTask(popup, 'Second');
  const first = popup.getByRole('button', { name: 'Actions: First', exact: true });
  const menu = popup.locator('#task-menu');

  // The row shows no action links, and ±5 and ⋯ only while the row is hovered.
  await expect(row(popup, 'First').getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await popup.mouse.move(0, 0);
  await expect(first).toHaveCSS('opacity', '0');

  await first.click();
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Edit' })).toBeFocused();
  await expect(menu.getByRole('button', { name: 'Unarchive' })).toBeHidden();
  await expect(row(popup, 'First')).toHaveClass(/menu-open/);

  // Arrow keys move through the menu; Escape goes back to the button.
  await popup.keyboard.press('ArrowDown');
  await expect(menu.getByRole('button', { name: 'Reset' })).toBeFocused();
  await popup.keyboard.press('ArrowUp');
  await popup.keyboard.press('ArrowUp');
  await expect(menu.getByRole('button', { name: 'Delete' })).toBeFocused();
  await popup.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(first).toBeFocused();

  // Another row's button moves the menu there; the same button closes it.
  await popup.getByRole('button', { name: 'Actions: Second', exact: true }).click();
  await first.click();
  await expect(menu).toBeVisible();
  await expect(row(popup, 'First')).toHaveClass(/menu-open/);
  await expect(row(popup, 'Second')).not.toHaveClass(/menu-open/);
  await first.click();
  await expect(menu).toBeHidden();

  await taskAction(popup, 'Second', 'Edit');
  await expect(popup.getByLabel('Task name')).toHaveValue('Second');
});

test('finds tasks and adds one with Enter', async ({ popup }) => {
  const find = popup.getByRole('searchbox', { name: 'Find or add a task' });
  await expect(popup.getByText('Type a task name in the box above and press Enter to start tracking.')).toBeVisible();

  // Enter adds the task and starts it.
  await find.fill('Write report');
  await expect(popup.getByText('No tasks match “Write report”.')).toBeVisible();
  await find.press('Enter');
  await expect(row(popup, 'Write report')).toHaveClass(/running/);
  await expect(find).toHaveValue('');
  await expect(find).toBeFocused();

  await addTask(popup, 'Call the bank', 'Personal');
  await row(popup, 'Write report').locator('.play').click();
  await expect(row(popup, 'Write report')).not.toHaveClass(/running/);

  // Typing filters by name and project; Escape empties the box.
  await find.fill('perso');
  await expect(popup.locator('.task-name')).toHaveText(['Call the bank']);
  await find.press('Escape');
  await expect(find).toHaveValue('');
  await expect(popup.locator('.task')).toHaveCount(2);

  // Enter on an existing name starts that task instead of adding another.
  await find.fill('write REPORT');
  await find.press('Enter');
  await expect(row(popup, 'Write report')).toHaveClass(/running/);
  await expect(popup.locator('.task')).toHaveCount(2);

  // What is typed becomes the name of a new task.
  await find.fill('Plan the week');
  await popup.getByRole('button', { name: 'New' }).click();
  await expect(popup.getByLabel('Task name')).toHaveValue('Plan the week');
  await expect(find).toBeHidden();
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(find).toHaveValue('');
  await expect(popup.locator('.task')).toHaveCount(3);
});

test('finds archived tasks too', async ({ popup }) => {
  await addTask(popup, 'Old invoice');
  await taskAction(popup, 'Old invoice', 'Archive');
  await popup.locator('#confirm-button').click();
  await expect(row(popup, 'Old invoice')).toHaveCount(0);

  await popup.getByRole('searchbox').fill('invoice');
  await expect(popup.locator('.group-name')).toHaveText('Archived (1)');
  await expect(row(popup, 'Old invoice')).toHaveClass(/archived/);

  // Starting it with Enter brings it back from the archive.
  await popup.getByRole('searchbox').fill('Old invoice');
  await popup.getByRole('searchbox').press('Enter');
  await expect(row(popup, 'Old invoice')).toHaveClass(/running/);
  await expect(row(popup, 'Old invoice')).not.toHaveClass(/archived/);
});

test('shows every match while searching, even in a collapsed group', async ({ popup }) => {
  await popup.evaluate(() => chrome.storage.local.set({ group_by_project: true }));
  await addTask(popup, 'Hidden one', 'Alpha');
  await popup.getByRole('button', { name: /^Alpha/ }).click();
  await expect(row(popup, 'Hidden one')).toHaveCount(0);

  await popup.getByRole('searchbox').fill('hidden');
  await expect(row(popup, 'Hidden one')).toBeVisible();
  await popup.getByRole('searchbox').fill('');
  await expect(row(popup, 'Hidden one')).toHaveCount(0);
});

test('undoes a delete, a reset and a delete all', async ({ popup }) => {
  await addTask(popup, 'Keep me');
  await addTask(popup, 'Other');
  const id = await row(popup, 'Keep me').getAttribute('data-id');
  await popup.evaluate(async (id) => {
    const end = Math.floor(Date.now() / 1000);
    const { [`task:${id}`]: task } = await chrome.storage.local.get(`task:${id}`);
    await chrome.storage.local.set({ [`task:${id}`]: { ...task, time: 600 }, [`log:${id}`]: [[end - 600, end]] });
  }, id);
  await expect(row(popup, 'Keep me').locator('.timer')).toHaveText('0:10:00');

  const toast = popup.getByRole('status').filter({ has: popup.getByRole('button', { name: 'Undo' }) });

  await taskAction(popup, 'Keep me', 'Delete');
  await popup.locator('#confirm-button').click();
  await expect(row(popup, 'Keep me')).toHaveCount(0);
  await expect(toast).toContainText('“Keep me” deleted.');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(toast).toBeHidden();
  await expect(row(popup, 'Keep me').locator('.timer')).toHaveText('0:10:00');
  expect(await popup.evaluate((id) => chrome.storage.local.get(`log:${id}`), id)).toHaveProperty(`log:${id}`);

  await taskAction(popup, 'Keep me', 'Reset');
  await popup.locator('#confirm-button').click();
  await expect(row(popup, 'Keep me').locator('.timer')).toHaveText('0:00:00');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(row(popup, 'Keep me').locator('.timer')).toHaveText('0:10:00');
  await expect(popup.locator('#today')).toHaveText('Today 0:10');

  await popup.getByRole('button', { name: 'More' }).click();
  await popup.getByRole('button', { name: 'Delete all' }).click();
  await popup.locator('#confirm-button').click();
  await expect(popup.locator('.task')).toHaveCount(0);
  await expect(toast).toContainText('All tasks deleted.');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(popup.locator('.task')).toHaveCount(2);
});

test('lets the undo offer go after a few seconds', async ({ popup }) => {
  await popup.clock.install();
  await addTask(popup, 'Gone for good');
  await taskAction(popup, 'Gone for good', 'Delete');
  await popup.locator('#confirm-button').click();
  await expect(popup.locator('#toast')).toBeVisible();

  await popup.clock.runFor(11_000);
  await expect(popup.locator('#toast')).toBeHidden();
  await expect(row(popup, 'Gone for good')).toHaveCount(0);
});

test('works from the keyboard', async ({ popup }) => {
  await popup.evaluate(() => chrome.storage.local.set({ group_by_project: true }));
  await addTask(popup, 'One', 'Alpha');
  await addTask(popup, 'Two', 'Alpha');
  await popup.evaluate(() => document.activeElement.blur());

  // Arrows go through the group header and the tasks; Space starts the task in focus.
  await popup.keyboard.press('ArrowDown');
  await expect(popup.getByRole('button', { name: /^Alpha/ })).toBeFocused();
  await popup.keyboard.press('ArrowDown');
  await expect(popup.getByRole('button', { name: 'Start: One' })).toBeFocused();
  await popup.keyboard.press('ArrowDown');
  await popup.keyboard.press('Space');
  await expect(row(popup, 'Two')).toHaveClass(/running/);
  await popup.keyboard.press('Space');
  await expect(row(popup, 'Two')).not.toHaveClass(/running/);

  // Up from the first stop reaches the find box; down from there comes back.
  await popup.keyboard.press('ArrowUp');
  await popup.keyboard.press('ArrowUp');
  await popup.keyboard.press('ArrowUp');
  await expect(popup.getByRole('searchbox')).toBeFocused();
  await popup.keyboard.press('ArrowDown');
  await expect(popup.getByRole('button', { name: /^Alpha/ })).toBeFocused();

  // "/" goes to the find box, N opens the form for a new task.
  await popup.keyboard.press('/');
  await expect(popup.getByRole('searchbox')).toBeFocused();
  await expect(popup.getByRole('searchbox')).toHaveValue('');
  await popup.getByRole('searchbox').blur();
  await popup.keyboard.press('n');
  await expect(popup.getByLabel('Task name')).toBeFocused();
  await expect(popup.getByLabel('Task name')).toHaveValue('');
  await popup.keyboard.press('Escape');
  await expect(popup.locator('#task-form')).toBeHidden();
});

test('keeps daily backups only when turned on, and goes back to one', async ({ context, popup, extensionUrl }) => {
  await addTask(popup, 'Monday report', 'Acme');
  const options = await openOptions(context, extensionUrl);
  const toggle = options.getByLabel('Keep a backup of every day on this computer');
  const list = options.getByRole('list', { name: 'Daily backups' });

  await expect(toggle).not.toBeChecked();
  await expect(list).toBeHidden();
  expect(await options.evaluate(() => chrome.alarms.get('backup'))).toBeUndefined();

  await toggle.check();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list.getByRole('listitem')).toContainText(/^Today, .*Tasks: 1 · Total 0:00Restore$/);
  await expect.poll(() => options.evaluate(() => chrome.alarms.get('backup').then((alarm) => alarm?.periodInMinutes))).toBe(60);

  // Later the task is deleted; going back to today's backup brings it back.
  await taskAction(popup, 'Monday report', 'Delete');
  await popup.locator('#confirm-button').click();
  await expect(row(popup, 'Monday report')).toHaveCount(0);

  await list.getByRole('button', { name: /^Restore: Today/ }).click();
  await expect(options.locator('#restore-message')).toContainText('Replace your tasks with this backup (Today, ');
  await options.locator('#restore-yes').click();
  await expect(options.locator('#status')).toContainText('Backup restored: Today, ');
  await expect(row(popup, 'Monday report')).toBeVisible();

  // What was there before the restore is kept, so the restore can be undone.
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await expect(list.getByRole('listitem').first()).toContainText('Before the last restore');
  await expect(list.getByRole('listitem').first()).toContainText('Tasks: 0');

  await toggle.uncheck();
  await expect.poll(() => options.evaluate(() => chrome.alarms.get('backup'))).toBeUndefined();
  await expect(list.getByRole('listitem')).toHaveCount(2);
});
