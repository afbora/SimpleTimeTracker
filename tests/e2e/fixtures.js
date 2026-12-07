import { test as base, chromium, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EXTENSION = path.resolve(import.meta.dirname, '../../dist/extension');

export const test = base.extend({
  // A fresh browser profile with the built extension loaded.
  context: async ({}, use) => {
    if (!fs.existsSync(path.join(EXTENSION, 'manifest.json'))) {
      throw new Error('dist/extension is missing: run `npm run build` first');
    }

    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stt-e2e-'));
    const context = await chromium.launchPersistentContext(userDataDir, {
      channel: process.env.PW_CHANNEL || 'chromium',
      headless: !process.env.HEADED,
      args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
    });

    await use(context);
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  },

  extensionId: async ({ context }, use) => {
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    await use(new URL(worker.url()).host);
  },

  extensionUrl: async ({ extensionId }, use) => {
    await use((file) => `chrome-extension://${extensionId}/${file}`);
  },

  popup: async ({ context, extensionUrl }, use) => {
    const page = await context.newPage();
    await page.goto(extensionUrl('popup.html'));
    await expect(page.locator('#list')).not.toBeEmpty();
    await use(page);
  },
});

export { expect };

/** Creates a task through the popup UI. */
export async function addTask(popup, name, project = '') {
  await popup.getByRole('button', { name: 'New' }).click();
  await popup.getByLabel('Task name').fill(name);
  await popup.getByLabel('Project name').fill(project);
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(popup.locator('.task', { hasText: name })).toBeVisible();
}

/** Picks an item from a task's ⋯ menu. */
export async function taskAction(popup, name, action) {
  await popup.getByRole('button', { name: `Actions: ${name}`, exact: true }).click();
  await popup.locator('#task-menu').getByRole('button', { name: action, exact: true }).click();
}

export const badgeText = (page) => page.evaluate(() => chrome.action.getBadgeText({}));
