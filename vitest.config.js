import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.js'],
    // Date formatting is checked against fixed timestamps.
    env: { TZ: 'UTC' },
  },
});
