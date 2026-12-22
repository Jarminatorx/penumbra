import { beforeAll, describe, expect, test } from 'vitest';

describe('the built-in presets', () => {
  let BUILTINS, EXAMPLES;

  beforeAll(async () => {
    ({ BUILTINS } = await import('../../scripts/ui/light-sheet/presets.js'));
    ({ EXAMPLES } = await import('../../scripts/ui/light-sheet/macros.js'));
  });

  test("every built-in's macro is one of the examples (siren, magic glow, disco, lantern, canopy have one)", () => {
    const names = new Set(EXAMPLES.map(e => e.name));
    for (const p of BUILTINS.filter(p => p.macro)) expect(names.has(p.macro), p.id).toBe(true);
    for (const id of ['siren', 'magic', 'disco', 'lantern', 'canopy']) expect(BUILTINS.find(p => p.id === id).macro, id).toBeTruthy();
  });

  test('no built-in leans on a Foundry animation for its movement (fire keeps flame / torch)', () => {
    for (const p of BUILTINS) expect(['rainbowswirl'], p.id).not.toContain(p.config?.animation?.type);
  });
});
