// Node checks for scripts/penumbra.js (the entry): settings are registered
// under feature-prefixed keys, master toggles gate each feature, the API is
// assembled per feature, and a warning names standalone modules still active.
// Run: node test/entry.test.mjs [off|libwrapper]
//   off: spot and directional switched off for the world
//   libwrapper: a strict libWrapper stand-in (one wrapper per package per method, like the real one)
const OFF = process.argv[2] === "off";
// "libwrapper": a strict stand-in for libWrapper, which refuses a second wrapper from the same package on the same method.
const LIBWRAPPER = process.argv[2] === "libwrapper";
// "broken": Directional throws while starting; the GM must hear about it.
const BROKEN = process.argv[2] === "broken";
let fails = 0;
const check = (ok, msg) => { if (!ok) { fails++; console.log("FAIL", msg); } else console.log("ok  ", msg); };

const hooks = {};
globalThis.Hooks = {
  on: (n, f) => { if (BROKEN && n === "penumbraDebug" && /refreshAllMarks/.test(String(f))) throw new Error("boom"); (hooks[n] ??= []).push(f); }, once: (n, f) => (hooks[n] ??= []).push(f),
  callAll: async (n, ...a) => { for (const f of hooks[n] ?? []) await f(...a); }
};
const registered = {}, keybindings = {}, warnings = [];
const stored = OFF ? { "penumbra.spot.enabled": false, "penumbra.directional.enabled": false, "penumbra.bounce.enabled": false } : {};
const mod = { id: "penumbra", active: true, version: "test" };
globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.game = {
  user: { isGM: true, id: "gm" }, time: { worldTime: 0 }, users: { activeGM: { isSelf: true } }, scenes: [], actors: [],
  settings: {
    register: (m, k, o) => { registered[`${m}.${k}`] = o; },
    get: (m, k) => { return (`${m}.${k}` in stored ? stored[`${m}.${k}`] : registered[`${m}.${k}`]?.default); },
    set: async (m, k, v) => { stored[`${m}.${k}`] = v; },
    storage: { get: () => ({ getSetting: () => null }) }
  },
  keybindings: { register: (m, k, o) => { keybindings[`${m}.${k}`] = o; } },
  i18n: { localize: k => k, format: (k, d) => `${k} ${JSON.stringify(d)}` },
  modules: { get: id => (id === "penumbra" ? mod : id === "penumbra-sun" ? { active: true } : undefined) }
};
const errorsShown = [];
globalThis.ui = { notifications: { warn: (m, o) => warnings.push([m, o]), info() {}, error: (m, o) => errorsShown.push([m, o]) } };
globalThis.CONST = { KEYBINDING_PRECEDENCE: { PRIORITY: 0 }, GRID_SNAPPING_MODES: { CENTER: 1, EDGE_MIDPOINT: 2, VERTEX: 65520 } };
class PointLightSource { _createShapes() {} _configureShaders() { return {}; } _updateGeometry() {} _drawMesh() {} _updateCommonUniforms() {} initialize() {} destroy() {} }
class AmbientLight { _onDragLeftMove(e) { this.dragged = canvas.grid.getSnappedPoint({ x: e.x, y: e.y }, { mode: 3 }); } _onDragLeftDrop() {} initializeLightSource() {} _getLightSourceData() { const d = this.document ?? {}; return { x: d.x, y: d.y, bright: 20, dim: 40 }; } _isLightSourceDisabled() { return false; } }
Math.clamp = (v, a, b) => Math.min(Math.max(v, a), b); Math.toRadians = d => d * Math.PI / 180;
globalThis.canvas = { scene: { lights: { get: () => null } }, level: null, dimensions: { size: 100, distance: 5, distancePixels: 20, sceneRect: { x: 0, y: 0, width: 1000, height: 1000, right: 1000, bottom: 1000 }, rect: { x: -500, y: -500, width: 2000, height: 2000, right: 1500, bottom: 1500 } } };
const original = { pls: PointLightSource.prototype.initialize, al: AmbientLight.prototype.initializeLightSource };
class LightingLayer { getSnappedPoint(p) { return { x: Math.round(p.x / 50) * 50, y: Math.round(p.y / 50) * 50, core: true }; } }
globalThis.foundry = { canvas: { sources: { PointLightSource }, placeables: { AmbientLight }, groups: {}, layers: { LightingLayer } }, utils: { hasProperty: () => false } };

const lwRegistered = [];
if (LIBWRAPPER) {
  globalThis.libWrapper = {
    register(pkg, target, fn, type) {
      if (lwRegistered.some(r => r.pkg === pkg && r.target === target)) throw new Error(`libWrapper: '${pkg}' already has a wrapper for '${target}'`);
      lwRegistered.push({ pkg, target });
      const parts = target.split("."), method = parts.pop();
      const owner = parts.reduce((o, k) => o?.[k], globalThis);
      const original = owner[method];
      owner[method] = function (...args) { return fn.call(this, original.bind(this), ...args); };
    }
  };
}
const errors = [];
const origError = console.error, origInfo = console.info;
const infos = [];
console.info = (...a) => infos.push(a.join(" "));
console.error = (...a) => { errors.push(a.map(String).join(" ")); };
await import("../scripts/penumbra.js");
await Hooks.callAll("init");
console.error = origError; console.info = origInfo;
check(infos.some(l => /^penumbra test \| softShadows on \| spot (on|off)/.test(l)), `startup line in the console (${infos.find(l => l.startsWith("penumbra "))})`);
if (BROKEN) check(errors.some(e => /directional failed to start/.test(e)), "broken: the failure is logged");
else check(!errors.some(e => /failed to start/.test(e)), `no feature failed to start (${errors.filter(e => /failed to start/.test(e)).join("; ")})`);
if (LIBWRAPPER) {
  const targets = lwRegistered.map(r => r.target);
  check(targets.filter(t => t.endsWith("AmbientLight.prototype.initializeLightSource")).length === 1, "libWrapper: one wrapper for AmbientLight#initializeLightSource, shared by Spot and Directional");
  // Both features' handlers run through the one wrapper: a directional light's
  // data is moved into the scene padding, a spotlight without its target is disabled.
  const mk = flags => Object.assign(new AmbientLight(), { id: "x", document: { x: 100, y: 100, elevation: 0, rotation: 0, config: { bright: 1, dim: 2 }, flags } });
  const dirData = mk({ penumbra: { directional: { altitude: 45, orbit: "off" } } })._getLightSourceData();
  const spotData = mk({ penumbra: { spot: { role: "source", targetId: "missing" } } })._getLightSourceData();
  const plainData = mk({})._getLightSourceData();
  check(dirData.y < 0 && dirData.bright > 1000, `directional handler ran (source moved upstream: y ${Math.round(dirData.y)})`);
  check(spotData.disabled === true, "spot handler ran (no target: disabled)");
  check(plainData.x === 100 && !plainData.disabled, "an ordinary light passes through both untouched");
}

// Dragging lights snaps finer than core (default "fine": resolution 2), or as core, or not at all.
{
  const snapCalls = [];
  canvas.grid = { isGridless: false, getSnappedPoint: (p, o) => { snapCalls.push(o); return { x: p.x, y: p.y, fine: o.resolution }; } };
  const layer = new LightingLayer();
  const fine = layer.getSnappedPoint({ x: 123.4, y: 77.7 });
  stored["penumbra.lightConfig.dragSnap"] = "core";
  const core = layer.getSnappedPoint({ x: 123.4, y: 77.7 });
  stored["penumbra.lightConfig.dragSnap"] = "free";
  const free = layer.getSnappedPoint({ x: 123.4, y: 77.7 });
  stored["penumbra.lightConfig.dragSnap"] = "finer";
  const finer = layer.getSnappedPoint({ x: 123.4, y: 77.7 });
  delete stored["penumbra.lightConfig.dragSnap"];
  check(fine.fine === 4 && snapCalls[0].mode === 65520 && core.core && free.x === 123 && free.y === 78 && finer.fine === 8,
    `light drag snapping: fine (a quarter square) by default, finer (an eighth), as core, or free (${JSON.stringify([fine, core, free, finer])})`);
}
// 0.50.27: on a square grid, fine / finer snap onto the grid's lines and centres (steps from the square's middle).
{
  const grid = { isGridless: false, isSquare: true, size: 100, getSnappedPoint(p, o) { return { x: Math.floor(p.x / 100) * 100 + 50 + 7, y: Math.floor(p.y / 100) * 100 + 50 + 7, mode: o.mode }; } };
  canvas.grid = grid;
  const layer = new LightingLayer();
  const a = layer.getSnappedPoint({ x: 207.9, y: 340 });
  stored["penumbra.lightConfig.dragSnap"] = "finer";
  const b = layer.getSnappedPoint({ x: 207.9, y: 340 });
  delete stored["penumbra.lightConfig.dragSnap"];
  // (The mock's centres are 7 px off a real grid's, so the steps land 7 px off too: they're counted from core's centre.)
  check(a.x === 207 && a.y === 332 && b.x === 207 && b.y === 344.5, `fine / finer snap in steps from the square's middle (core's CENTER) (${JSON.stringify([a, b])})`);
}
// 0.48: core's drag snaps on the grid itself (never asks the layer): the grid's snapping is ours while a light is dragged.
{
  const calls = [];
  const grid = { isGridless: false, getSnappedPoint(p, o) { calls.push(o); return { x: Math.round(p.x / 50) * 50, y: Math.round(p.y / 50) * 50, res: o.resolution ?? 1 }; } };
  canvas.grid = grid;
  const light = new AmbientLight();
  light._onDragLeftMove({ x: 123.4, y: 77.7 });
  const fine = light.dragged;
  stored["penumbra.lightConfig.dragSnap"] = "free";
  light._onDragLeftMove({ x: 123.4, y: 77.7 });
  const free = light.dragged;
  stored["penumbra.lightConfig.dragSnap"] = "core";
  light._onDragLeftMove({ x: 123.4, y: 77.7 });
  const core = light.dragged;
  delete stored["penumbra.lightConfig.dragSnap"];
  const after = grid.getSnappedPoint({ x: 123.4, y: 77.7 }, { mode: 3 });
  check(fine.res === 4 && calls[0].mode === 65520 && free.x === 123 && free.y === 78 && core.res === 1 && calls.at(-1).mode === 3 && after.res === 1 && !Object.hasOwn(grid, "_penumbraSnapping"),
    `a dragged light snaps by the setting through the grid, put back after (${JSON.stringify([fine, free, core, after])})`);
}

const keys = Object.keys(registered);
const expected = [
  "penumbra.general.quality", "penumbra.general.lightBlend", "penumbra.general.brightnessAt", "penumbra.general.liveColors", "penumbra.general.fogThrottle", "penumbra.general.debug",
  "penumbra.lightConfig.compact", "penumbra.lightConfig.dragSnap", "penumbra.migration", "penumbra.migrationVolumes",
  "penumbra.softShadows.enabled", "penumbra.softShadows.thisClient", "penumbra.softShadows.bulbSize", "penumbra.softShadows.lightSize", "penumbra.softShadows.bulbMigrated", "penumbra.softShadows.directionalSize", "penumbra.softShadows.wallHeight", "penumbra.softShadows.shadowStrength",
  "penumbra.spot.enabled", "penumbra.spot.visualize",
  "penumbra.directional.enabled",
  "penumbra.volumes.enabled", "penumbra.volumes.thisClient", "penumbra.volumes.daylight", "penumbra.volumes.defaultOn", "penumbra.volumes.look",
  "penumbra.bounce.enabled", "penumbra.bounce.directional", "penumbra.bounce.spot", "penumbra.bounce.point", "penumbra.bounce.tokens", "penumbra.bounce.method", "penumbra.bounce.fieldFill", "penumbra.bounce.roomFill", "penumbra.bounce.fieldReach", "penumbra.bounce.fieldCap", "penumbra.bounce.fieldHue", "penumbra.bounce.litWalls", "penumbra.bounce.wallGlowHeight", "penumbra.bounce.wallGlowColour", "penumbra.bounce.fieldRoomReach", "penumbra.bounce.outdoor", "penumbra.bounce.strength", "penumbra.bounce.toe", "penumbra.bounce.floorBlend", "penumbra.bounce.spread", "penumbra.bounce.sliders"
];
check(JSON.stringify(keys) === JSON.stringify(expected), `settings registered, feature-prefixed, in display order (${keys.length})`);
check(registered["penumbra.bounce.enabled"].default === true && registered["penumbra.bounce.enabled"].requiresReload === true, "Bounce: world toggle, on by default (out of experimental)");
check(["softShadows", "spot", "directional", "volumes"].every(f => registered[`penumbra.${f}.enabled`].scope === "world" && registered[`penumbra.${f}.enabled`].requiresReload === true),
  "a world master toggle per feature, applied on reload");
check(PointLightSource.prototype.initialize !== original.pls, "Soft Shadows patched PointLightSource");
const { softHooks } = await import("../scripts/shared.js");
check(typeof softHooks.finishShapes === "function", "Soft Shadows registered its finishShapes hook for Spot and Directional");
if (OFF) {
  check(AmbientLight.prototype.initializeLightSource === original.al, "spot off: AmbientLight not patched");
  check(!(hooks.getSceneControlButtons ?? []).length, "spot and directional off: no Lighting tools");
  check(keybindings["penumbra.softShadowsToggle"] && keybindings["penumbra.lightRaise"]?.onDown() === false, "features off: keys registered (init only); Q/E pass on with nothing selected");
} else {
  check(AmbientLight.prototype.initializeLightSource !== original.al, "Spot patched AmbientLight");
  check(!!keybindings["penumbra.lightRaise"] && !!keybindings["penumbra.softShadowsToggle"], "keybindings under the merged module");
  check((hooks.getSceneControlButtons ?? []).length === (BROKEN ? 1 : 2), BROKEN ? "broken: only Spot adds its tools" : "Spot and Directional add their Lighting tools");
}
{ const k = keybindings["penumbra.lightUp"];
  check(k && ["lightDown", "lightLeft", "lightRight"].every(n => keybindings[`penumbra.${n}`]) && k.repeat && k.editable.some(b => b.key === "KeyW" && !b.modifiers) && k.editable.some(b => b.key === "ArrowUp" && b.modifiers?.[0] === "Alt") && !k.editable.some(b => b.modifiers?.includes("Shift")) && k.onDown({}) === false,
    "WASD / arrows (and with Alt) registered to move lights; Shift left to core; nothing selected: the key passes on"); }
check((hooks.renderAmbientLightConfig ?? []).length === 2, "light-sheet hooks: the panel and the Volumetrics tab");
check((hooks.renderSceneConfig ?? []).length === 1, "scene-config hook: Penumbra's per-scene overrides");
check(!!keybindings["penumbra.volumesToggle"], "Volumetrics' Shift+Alt+V under the merged module");

await Hooks.callAll("ready");
const api = mod.api ?? {};
const st = api.status?.();
if (BROKEN) {
  check(st?.features.directional.active === false && st.features.directional.error === "boom" && st.features.spot.active, "broken: api.status() names the failed feature and why");
  check(errorsShown.some(([m, o]) => m.includes("FeatureFailed") && m.includes("directional (boom)") && o?.permanent), "broken: the GM gets a lasting error notification");
  console.log(fails ? `${fails} FAILED` : "entry checks passed (broken feature)");
  process.exit(fails ? 1 : 0);
}
check(st && st.version === "test" && ["softShadows", "spot", "directional", "volumes"].every(f => st.features[f]?.active === !(OFF && (f === "spot" || f === "directional"))),
  `api.status(): each feature's state (${JSON.stringify(st?.features)})`);
check(!errorsShown.length, "no failure notification when everything that's on started");
check(typeof api.migrate === "function" && typeof api.softShadows?.diagnose === "function" && typeof api.volumes?.getVolume === "function", "api: migrate, softShadows, volumes");
check(OFF ? !api.spot && !api.directional : typeof api.spot?.createSpotlight === "function" && typeof api.directional?.create === "function",
  OFF ? "api: no spot / directional when they're off" : "api: spot and directional");
check(warnings.some(([m, o]) => m.includes("StillActive") && m.includes("penumbra-sun") && o?.permanent), "GM warned that a standalone module is still active");
check(stored["penumbra.migration"] === (OFF ? "1" : "2"), `migration ran and recorded its version (${stored["penumbra.migration"]}; v2 waits for Directional)`);

console.log(fails ? `${fails} FAILED` : `entry checks passed${OFF ? " (features off)" : ""}`);
process.exit(fails ? 1 : 0);
