import { defineConfig } from 'vitest/config';

// A test that imports `file.js?expose=a,b` gets `__exposed`, holding those module-private bindings of the file.
const exposePrivates = {
  name: 'penumbra-expose-privates',
  transform(code, id) {
    const names = /[?&]expose=([\w$,]+)/.exec(id)?.[1];
    return names ? `${code}\nexport const __exposed = { ${names} };\n` : null;
  },
};

export default defineConfig({
  test: {
    projects: [
      { plugins: [exposePrivates], test: { name: 'unit', include: ['test/unit/**/*.test.js'] } },
      // Each render file loads one headless Chromium page and renders in software GL, which is slow on a GitHub runner.
      { plugins: [exposePrivates], test: { name: 'render', include: ['test/render/**/*.test.js'], testTimeout: 400_000, hookTimeout: 400_000 } },
    ],
  },
});
