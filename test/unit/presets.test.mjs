// Presets (scripts/presets.js): a built-in fills the light's Macro slot with its example macro (created once in
// the "Penumbra" folder); the disco ball turns a gobo instead of a Foundry animation.
// Run: node test/unit/presets.test.mjs
let fails = 0, passes = 0;
const check = (ok, msg) => { if (ok) passes++; else { fails++; console.log("FAIL", msg); } };

const macros = [], folders = [];
globalThis.game = {
  user: { isGM: true }, i18n: { localize: k => k, format: k => k },
  macros: { find: f => macros.find(f) }, folders: { find: f => folders.find(f) }
};
globalThis.Folder = { create: async d => { const f = { id: `f${folders.length}`, ...d }; folders.push(f); return f; } };
globalThis.Macro = { create: async d => { const m = { id: `m${macros.length}`, uuid: `Macro.m${macros.length}`, ...d }; macros.push(m); return m; } };
globalThis.canvas = { dimensions: { distance: 5 } };
globalThis.CONFIG = { Canvas: { lightAnimations: { torch: {}, flame: {} } } };

const { BUILTINS, applyPreset } = await import("../../scripts/presets.js");
const { EXAMPLES } = await import("../../scripts/macros.js");
const mkDoc = () => ({ flags: {}, updates: [], async update(u) { this.updates.push(u); }, async unsetFlag() {} });

const disco = BUILTINS.find(p => p.id === "disco");
const d1 = mkDoc();
await applyPreset(d1, disco);
const u1 = d1.updates.at(-1);
check(u1["flags.penumbra.macro"] === macros[0]?.uuid && macros.length === 1 && macros[0].name === "Penumbra: Gobo spin" && folders[0]?.name === "Penumbra",
  `disco: its example macro created in the Penumbra folder and put in the Macro slot (${u1["flags.penumbra.macro"]})`);
check(u1.config.animation.type === null && u1["flags.penumbra.gobo"]?.image === "dots" && u1["flags.penumbra.gobo"].spin > 0,
  "disco: a spinning mirror-ball gobo, no Foundry animation");
const d2 = mkDoc();
await applyPreset(d2, disco);
check(macros.length === 1 && d2.updates.at(-1)["flags.penumbra.macro"] === macros[0].uuid, "applied again: the same macro, not a copy");
const names = new Set(EXAMPLES.map(e => e.name));
check(BUILTINS.filter(p => p.macro).every(p => names.has(p.macro)) && ["siren", "magic", "disco", "lantern", "canopy"].every(id => BUILTINS.find(p => p.id === id)?.macro),
  "every built-in's macro is one of the examples (siren, magic glow, disco, lantern, canopy have one)");
check(!BUILTINS.some(p => ["rainbowswirl"].includes(p.config?.animation?.type)), "no built-in leans on a Foundry animation for its movement (fire keeps flame / torch)");

console.log(fails ? `presets: ${fails} FAILED` : `presets: ${passes} passed`);
process.exit(fails ? 1 : 0);
