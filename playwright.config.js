import { defineConfig } from '@playwright/test';

// Loads dist/extension (run `npm run build` first; `npm run test:e2e` does).
// PW_CHANNEL picks the browser: "chromium" (default, used in CI) or e.g. "msedge".
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30_000,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    trace: 'retain-on-failure',
  },
});
