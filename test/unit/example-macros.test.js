import { beforeAll, expect, test } from 'vitest';
import recorded from './example-macros.json' with { type: 'json' };

let EXAMPLES;

beforeAll(async () => {
  globalThis.game = { i18n: { localize: k => k, format: k => k } };
  ({ EXAMPLES } = await import('../../scripts/ui/light-sheet/macros.js'));
});

// A world keeps its own copy of each example, so the text built from the flag schema must not drift from what shipped.
test('each example macro has the text recorded in example-macros.json', () => {
  expect(Object.fromEntries(EXAMPLES.map(example => [example.name, example.command]))).toEqual(recorded);
});
