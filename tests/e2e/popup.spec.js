import fs from 'node:fs';
import { addTask, badgeText, expect, test } from './fixtures.js';

test('creates, starts and stops a task', async ({ popup }) => {
  await expect(popup.getByText('No tasks yet.')).toBeVisible();
  await addTask(popup, 'Write report', 'Acme');

  const task = popup.locator('.task', { hasText: 'Write report' });
  await expect(task.locator('.task-meta')).toHaveText('Acme');
  await expect(task.locator('.timer')).toHaveText('0:00:00');

  await task.getByRole('button', { name: 'Start: Write report' }).click();
  await expect(task).toHaveClass(/running/);
  await expect(task.locator('.timer')).not.toHaveText('0:00:00', { timeout: 3000 });
  await expect.poll(() => badgeText(popup)).toBe('0m');

  await task.getByRole('button', { name: 'Stop: Write report' }).click();
  await expect(task).not.toHaveClass(/running/);
  await expect.poll(() => badgeText(popup)).toBe('');
  // Under a minute, the footer has nothing to show yet.
  await expect(popup.locator('#footer')).toBeHidden();
});

test('shows today, this week and the total in hours and minutes', async ({ popup }) => {
  await addTask(popup, 'Report');
  const id = await popup.locator('.task').getAttribute('data-id');

  await popup.evaluate(async (id) => {
    const end = Math.floor(Date.now() / 1000);
    const { [`task:${id}`]: task } = await chrome.storage.local.get(`task:${id}`);
    await chrome.storage.local.set({ [`task:${id}`]: { ...task, time: 125 }, [`log:${id}`]: [[end - 125, end]] });
  }, id);

  await expect(popup.locator('#today')).toHaveText('Today 0:02');
  await expect(popup.locator('#week')).toHaveText('This week 0:02');
  await expect(popup.locator('#total')).toHaveText('Total 0:02');
});

test('keeps counting while the popup is closed', async ({ context, popup, extensionUrl }) => {
  await addTask(popup, 'Background task');
  await popup.locator('.task .play').click();
  await expect(popup.locator('.task')).toHaveClass(/running/);
  await popup.close();

  await new Promise((resolve) => setTimeout(resolve, 2100));

  const reopened = await context.newPage();
  await reopened.goto(extensionUrl('popup.html'));
  const seconds = await reopened.locator('.task .timer').textContent();
  expect(Number(seconds.split(':')[2])).toBeGreaterThanOrEqual(2);
});

test('edits a task and validates the time', async ({ popup }) => {
  await addTask(popup, 'Meeting');
  await popup.locator('.task').getByRole('button', { name: 'Edit' }).click();

  await popup.getByLabel('Time').fill('soon');
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(popup.locator('#error')).toHaveText('Enter the time like 1:30:00, 90m or 1h 30m.');

  await popup.getByLabel('Time').fill('1h 30m');
  await popup.getByLabel('Hourly rate').fill('40 EUR');
  await popup.getByLabel('Notes').fill('Weekly sync');
  await popup.getByRole('button', { name: 'Save' }).click();

  const task = popup.locator('.task', { hasText: 'Meeting' });
  await expect(task.locator('.timer')).toHaveText('1:30:00');
  await expect(task.locator('.task-meta')).toHaveText('40 EUR · 60.00 EUR');
  await expect(task.locator('.task-main')).toHaveAttribute('title', 'Weekly sync');
  await expect(popup.locator('#total')).toHaveText('Total 1:30');
  await expect(popup.locator('#today')).toBeHidden();
  await expect(popup.locator('#week')).toBeHidden();
  await expect(popup.locator('#earnings')).toHaveText('Earned 60.00 EUR');
});

test('shows names as text, never as HTML', async ({ popup }) => {
  await addTask(popup, '<b>bold</b> "quoted"');
  await expect(popup.locator('.task-name')).toHaveText('<b>bold</b> "quoted"');
  await expect(popup.locator('.task-name b')).toHaveCount(0);
});

test('asks before resetting and deleting', async ({ popup }) => {
  await addTask(popup, 'Disposable');
  const task = popup.locator('.task', { hasText: 'Disposable' });

  await task.getByRole('button', { name: 'Delete' }).click();
  await expect(popup.locator('#confirm-message')).toHaveText('Delete “Disposable”?');
  await popup.getByRole('button', { name: 'Cancel' }).click();
  await expect(task).toBeVisible();

  await task.getByRole('button', { name: 'Delete' }).click();
  await expect(popup.locator('#confirm-button')).toHaveClass(/danger/);
  await popup.locator('#confirm-button').click();
  await expect(popup.getByText('No tasks yet.')).toBeVisible();
});

test('exports tasks and sessions as CSV', async ({ popup }) => {
  await addTask(popup, 'Export me, please', 'Client');
  await popup.locator('.task .play').click();
  await popup.waitForTimeout(1100);
  await popup.locator('.task .play').click();

  await popup.getByRole('button', { name: 'More' }).click();
  const [summary] = await Promise.all([popup.waitForEvent('download'), popup.getByRole('button', { name: 'Export tasks (CSV)' }).click()]);
  expect(summary.suggestedFilename()).toMatch(/^SimpleTimeTracker_\d{4}-\d{2}-\d{2}_\d{4}\.csv$/);
  expect(fs.readFileSync(await summary.path(), 'utf8')).toMatch(/,Client,"Export me, please",0:00:0\d,/);

  await popup.getByRole('button', { name: 'More' }).click();
  const [sessions] = await Promise.all([popup.waitForEvent('download'), popup.getByRole('button', { name: 'Export sessions (CSV)' }).click()]);
  const text = fs.readFileSync(await sessions.path(), 'utf8');
  expect(text.startsWith('﻿')).toBe(true);
  const lines = text.slice(1).trimEnd().split('\r\n');
  expect(lines[0]).toBe('Project,Task,Date,Start,End,Duration,Seconds,Earnings');
  expect(lines[1]).toMatch(/^Client,"Export me, please",\d{4}-\d{2}-\d{2},\d{2}:\d{2}:\d{2},\d{2}:\d{2}:\d{2},0:00:0\d,\d,$/);
});

test('groups by project and switches language from the options', async ({ context, popup, extensionUrl }) => {
  await addTask(popup, 'One', 'Alpha');
  await addTask(popup, 'Two', '');

  const options = await context.newPage();
  await options.goto(extensionUrl('options.html'));
  await options.getByLabel('Group tasks by project').check();
  await expect(options.locator('#status')).toHaveText('Saved.');

  await expect(popup.locator('.group-name')).toHaveText(['Alpha', 'No project']);

  await options.getByRole('combobox', { name: 'Language' }).selectOption('tr');
  await expect(options.getByText('Görevleri projeye göre grupla')).toBeVisible();

  await popup.reload();
  await expect(popup.getByRole('button', { name: 'Yeni' })).toBeVisible();
  await expect(popup.locator('.group-name')).toHaveText(['Alpha', 'Projesiz']);
});

test('opens the tracker in its own window', async ({ context, popup }) => {
  const [window] = await Promise.all([
    context.waitForEvent('page'),
    popup.getByRole('button', { name: 'Open in a separate window' }).click(),
  ]);
  await window.waitForLoadState();
  expect(new URL(window.url()).searchParams.get('view')).toBe('window');
  await expect(window.locator('#open-window')).toBeHidden();
});
