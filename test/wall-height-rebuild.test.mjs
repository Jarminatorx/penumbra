// Node checks for compat/wall-height.js rebuildOnlyWhatFollows (0.53.9): Wall Height's "rebuild every light" on a
// viewer height change rebuilds only lights that follow the viewer (no Advanced Lighting) and tokens that shine.
// Run: node test/wall-height-rebuild.test.mjs
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? "ok  " : "FAIL"} ${msg}`); if (!ok) failed++; };

const settings = { globalAdvancedLighting: true };
const built = [];
const light = (id, adv) => ({ id, document: { getFlag: (s, k) => (k === "advancedLighting" ? adv : undefined) }, initializeLightSource() { built.push(id); } });
const token = (id, dim) => ({ id, document: { light: { dim, bright: 0 } }, initializeLightSource() { built.push(id); } });
globalThis.game = { modules: { get: () => ({ active: true }) }, settings: { get: (m, k) => settings[k] } };
const updates = [];
globalThis.canvas = { ready: true, perception: { update: (f) => updates.push(f) }, lighting: { placeables: [light("L1", false), light("L2", true)] }, tokens: { placeables: [token("T1", 0), token("T2", 20)] } };
let regions = 0, originals = 0;
globalThis.WallHeight = { reinitializeLightSources() { originals++; }, processRegions() { regions++; }, schedulePerceptionUpdate() { throw new Error("Wall Height's own"); } };

const { rebuildOnlyWhatFollows } = await import("../scripts/compat/wall-height.js");
check(rebuildOnlyWhatFollows() === true && rebuildOnlyWhatFollows() === false, "installed once");
WallHeight.reinitializeLightSources();
check(built.join() === "T2" && regions === 1 && originals === 0, `world Advanced Lighting on: no ambient light rebuilt, only the shining token (${built.join()})`);
built.length = 0;
settings.globalAdvancedLighting = false;
WallHeight.reinitializeLightSources();
check(built.join() === "L1,L2,T1,T2", `the world switch changed: everything once (${built.join()})`);
built.length = 0;
WallHeight.reinitializeLightSources();
check(built.join() === "L1,T2", `world switch off: lights without their own Advanced Lighting follow the viewer (${built.join()})`);
built.length = 0;
canvas.lighting.placeables[0].initializeLightSource = () => { throw new Error("boom"); };
WallHeight.reinitializeLightSources();
check(originals === 1, "a failure falls back to Wall Height's own rebuild");

// 0.53.10: Wall Height's perception update no longer asks Foundry to rebuild every light.
WallHeight.reinitializeLightSources = () => {};
WallHeight.schedulePerceptionUpdate(true);
check(updates.length === 1 && !updates[0].initializeLightSources && !updates[0].initializeLighting && updates[0].initializeVision && updates[0].refreshLighting, `the perception update without a full light rebuild (${JSON.stringify(updates[0])})`);

console.log(failed ? `${failed} FAILED` : "wall-height rebuild checks passed");
process.exitCode = failed ? 1 : 0;
