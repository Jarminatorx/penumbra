// Presets (scripts/ui/light-sheet/presets.js): a built-in fills the light's Macro slot with its example macro (created once in
// the "Penumbra" folder); the disco ball turns a gobo instead of a Foundry animation.
import { beforeAll, describe, expect, test } from 'vitest';

describe('presets', () => {
  const macros = [], folders = [];
  let BUILTINS, EXAMPLES, applyPreset, disco, u1, d2;
  const mkDoc = () => ({ flags: {}, updates: [], async update(u) { this.updates.push(u); }, async unsetFlag() {} });

  beforeAll(async () => {
    globalThis.game = {
      user: { isGM: true }, i18n: { localize: k => k, format: k => k },
      macros: { find: f => macros.find(f) }, folders: { find: f => folders.find(f) }
    };
    globalThis.Folder = { create: async d => { const f = { id: `f${folders.length}`, ...d }; folders.push(f); return f; } };
    globalThis.Macro = { create: async d => { const m = { id: `m${macros.length}`, uuid: `Macro.m${macros.length}`, ...d }; macros.push(m); return m; } };
    globalThis.canvas = { dimensions: { distance: 5 } };
    globalThis.CONFIG = { Canvas: { lightAnimations: { torch: {}, flame: {} } } };

    ({ BUILTINS, applyPreset } = await import('../../scripts/ui/light-sheet/presets.js'));
    ({ EXAMPLES } = await import('../../scripts/ui/light-sheet/macros.js'));
    disco = BUILTINS.find(p => p.id === 'disco');
    const d1 = mkDoc();
    await applyPreset(d1, disco);
    u1 = d1.updates.at(-1);
    d2 = mkDoc();
    await applyPreset(d2, disco);
  });

  test('disco: its example macro created in the Penumbra folder and put in the Macro slot', () => {
    expect(u1['flags.penumbra.macro']).toBe(macros[0].uuid);
    expect(macros).toHaveLength(1);
    expect(macros[0].name).toBe('Penumbra: Gobo spin');
    expect(folders[0].name).toBe('Penumbra');
  });
  test('disco: a spinning mirror-ball gobo, no Foundry animation', () => {
    expect(u1.config.animation.type).toBeNull();
    expect(u1['flags.penumbra.gobo'].image).toBe('dots');
    expect(u1['flags.penumbra.gobo'].spin).toBeGreaterThan(0);
  });
  test('applied again: the same macro, not a copy', () => {
    expect(macros).toHaveLength(1);
    expect(d2.updates.at(-1)['flags.penumbra.macro']).toBe(macros[0].uuid);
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
