import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['test/unit/**/*.test.js'] } },
      // Each render file loads one headless Chromium page and renders in software GL; bounce-field takes about 150 s on a GitHub runner.
      { test: { name: 'render', include: ['test/render/**/*.test.js'], testTimeout: 400_000, hookTimeout: 400_000 } },
    ],
  },
});
