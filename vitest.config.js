import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['test/unit/**/*.test.js'] } },
      { test: { name: 'render', include: ['test/render/**/*.test.js'] } },
    ],
  },
});
