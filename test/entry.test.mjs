// Node checks for scripts/penumbra.js (the entry): settings are registered
// under feature-prefixed keys, master toggles gate each feature, the API is
// assembled per feature, and a warning names standalone modules still active.
// Run: node test/entry.test.mjs [off]   ("off": spot and directional switched off for the world)
const OFF = process.argv[2] === "off";
let fails = 0;
const check = (ok, msg) => { if (!ok) { fails++; console.log("FAIL", msg); } else console.log("ok  ", msg); };

const hooks = {};
globalThis.Hooks = {
  on: (n, f) => (hooks[n] ??= []).push(f), once: (n, f) => (hooks[n] ??= []).push(f),
  callAll: async (n, ...a) => { for (const f of hooks[n] ?? []) await f(...a); }
};
const registered = {}, keybindings = {}, warnings = [];
const stored = OFF ? { "penumbra.spot.enabled": false, "penumbra.directional.enabled": false } : {};
const mod = { id: "penumbra", active: true };
globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.game = {
  user: { isGM: true, id: "gm" }, users: { activeGM: { isSelf: true } }, scenes: [], actors: [],
  settings: {
    register: (m, k, o) => { registered[`${m}.${k}`] = o; },
    get: (m, k) => (`${m}.${k}` in stored ? stored[`${m}.${k}`] : registered[`${m}.${k}`]?.default),
    set: async (m, k, v) => { stored[`${m}.${k}`] = v; },
    storage: { get: () => ({ getSetting: () => null }) }
  },
  keybindings: { register: (m, k, o) => { keybindings[`${m}.${k}`] = o; } },
  i18n: { localize: k => k, format: (k, d) => `${k} ${JSON.stringify(d)}` },
  modules: { get: id => (id === "penumbra" ? mod : id === "penumbra-sun" ? { active: true } : undefined) }
};
globalThis.ui = { notifications: { warn: (m, o) => warnings.push([m, o]), info() {}, error() {} } };
globalThis.CONST = { KEYBINDING_PRECEDENCE: { PRIORITY: 0 } };
class PointLightSource { _createShapes() {} _configureShaders() { return {}; } _updateGeometry() {} _drawMesh() {} _updateCommonUniforms() {} initialize() {} destroy() {} }
class AmbientLight { initializeLightSource() {} _getLightSourceData() { return {}; } _isLightSourceDisabled() { return false; } }
const original = { pls: PointLightSource.prototype.initialize, al: AmbientLight.prototype.initializeLightSource };
globalThis.foundry = { canvas: { sources: { PointLightSource }, placeables: { AmbientLight }, groups: {} }, utils: { hasProperty: () => false } };

await import("../scripts/penumbra.js");
await Hooks.callAll("init");

const keys = Object.keys(registered);
const expected = [
  "penumbra.lightConfig.compact", "penumbra.migration",
  "penumbra.softShadows.enabled", "penumbra.softShadows.thisClient", "penumbra.softShadows.defaultOn", "penumbra.softShadows.lightSize", "penumbra.softShadows.directionalSize", "penumbra.softShadows.shadowStrength", "penumbra.softShadows.debug",
  "penumbra.spot.enabled", "penumbra.spot.visualize", "penumbra.spot.debug",
  "penumbra.directional.enabled", "penumbra.directional.updateStep", "penumbra.directional.updateInterval", "penumbra.directional.debug"
];
check(JSON.stringify(keys) === JSON.stringify(expected), `settings registered, feature-prefixed, in display order (${keys.length})`);
check(["softShadows", "spot", "directional"].every(f => registered[`penumbra.${f}.enabled`].scope === "world" && registered[`penumbra.${f}.enabled`].requiresReload === true),
  "a world master toggle per feature, applied on reload");
check(PointLightSource.prototype.initialize !== original.pls, "Soft Shadows patched PointLightSource");
const { softHooks } = await import("../scripts/shared.js");
check(typeof softHooks.finishShapes === "function", "Soft Shadows registered its finishShapes hook for Spot and Directional");
if (OFF) {
  check(AmbientLight.prototype.initializeLightSource === original.al, "spot off: AmbientLight not patched");
  check(!keybindings["penumbra.spotRaise"] && !(hooks.getSceneControlButtons ?? []).length, "spot and directional off: no keys, no Lighting tools");
} else {
  check(AmbientLight.prototype.initializeLightSource !== original.al, "Spot patched AmbientLight");
  check(!!keybindings["penumbra.spotRaise"] && !!keybindings["penumbra.softShadowsToggle"], "keybindings under the merged module");
  check((hooks.getSceneControlButtons ?? []).length === 2, "Spot and Directional add their Lighting tools");
}
check((hooks.renderAmbientLightConfig ?? []).length === 1, "one light-sheet hook (the compact panel), not one per feature");

await Hooks.callAll("ready");
const api = mod.api ?? {};
check(typeof api.migrate === "function" && typeof api.softShadows?.diagnose === "function", "api: migrate and softShadows");
check(OFF ? !api.spot && !api.directional : typeof api.spot?.createSpotlight === "function" && typeof api.directional?.create === "function",
  OFF ? "api: no spot / directional when they're off" : "api: spot and directional");
check(warnings.some(([m, o]) => m.includes("StillActive") && m.includes("penumbra-sun") && o?.permanent), "GM warned that a standalone module is still active");
check(stored["penumbra.migration"] === (OFF ? "1" : "2"), `migration ran and recorded its version (${stored["penumbra.migration"]}; v2 waits for Directional)`);

console.log(fails ? `${fails} FAILED` : `entry checks passed${OFF ? " (features off)" : ""}`);
process.exit(fails ? 1 : 0);
