// Spot / Directional swapping a light's source class (0.53.5, scripts/shared.js dropLightSource): the old source is
// destroyed AND taken out of Foundry's active collections (a darkness source switched off left a circle of darkness).
// Run: node test/drop-source.test.mjs
const { dropLightSource } = await import("../scripts/shared.js");
let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? "ok  " : "FAIL"} ${msg}`); if (!ok) fails++; };
const dark = { sourceId: "AmbientLight.a", destroyed: false, destroy() { this.destroyed = true; } };
const other = { sourceId: "AmbientLight.b", destroy() {} };
globalThis.canvas = { effects: { lightSources: new Map([["AmbientLight.b", other]]), darknessSources: new Map([["AmbientLight.a", dark]]) } };
const light = { sourceId: "AmbientLight.a", lightSource: dark };
dropLightSource(light);
check(dark.destroyed && !canvas.effects.darknessSources.has("AmbientLight.a") && canvas.effects.lightSources.has("AmbientLight.b") && light.lightSource === undefined,
  "a darkness source switched back to a light: destroyed, out of darknessSources, other lights untouched, the light's source cleared");
// A collection entry that's another source under the same id (already replaced) is left alone.
const newer = { sourceId: "AmbientLight.c", destroy() {} }, old = { sourceId: "AmbientLight.c", destroy() {} };
canvas.effects.lightSources.set("AmbientLight.c", newer);
dropLightSource({ sourceId: "AmbientLight.c", lightSource: old });
check(canvas.effects.lightSources.get("AmbientLight.c") === newer, "a newer source under the same id is kept");
console.log(fails ? `${fails} FAILED` : "drop source passed");
process.exit(fails ? 1 : 0);
