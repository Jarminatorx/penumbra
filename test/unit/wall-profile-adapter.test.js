import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const read = (url) => readFileSync(new URL(url, import.meta.url), 'utf8');
// Wall Profile's checkout beside this one; CI has none until the adapter comes from its tagged release.
const published = new URL('../../../wall-profile/client/wall-profile-adapter.js', import.meta.url);

test.skipIf(!existsSync(published))('the vendored Wall Profile adapter is the file Wall Profile publishes, unchanged', () => {
  expect(read('../../scripts/compat/wall-profile-adapter.js')).toBe(readFileSync(published, 'utf8'));
});

test('Wall Profile is required, with libWrapper, from 0.8.0', () => {
  const { requires } = JSON.parse(read('../../module.json')).relationships;
  expect(requires.map((r) => r.id)).toEqual(['lib-wrapper', 'wall-profile']);
  expect(requires[1].compatibility.minimum).toBe('0.8.0');
});
