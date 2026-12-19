// Brightness 0 is no light (0.50.19, scripts/brightness-off.js): an Ambient Light at Brightness 0 is switched off.
// Run: node test/unit/brightness-off.test.mjs
class AmbientLight { _getLightSourceData() { return { luminosity: this.document.config.luminosity, dim: 100 }; } }
globalThis.foundry = { canvas: { placeables: { AmbientLight } } };
const { offAtZero, init } = await import("../../scripts/brightness-off.js");
let fails = 0, passes = 0;
const check = (ok, msg) => { if (ok) passes++; else { fails++; console.log("FAIL", msg); } };
const doc = (luminosity, config = {}) => ({ config: { luminosity, ...config } });
check(offAtZero(doc(0), { luminosity: 0 }) && offAtZero(doc(-0.2), {}), "Brightness 0 (or below): off");
check(!offAtZero(doc(0.01), {}) && !offAtZero(doc(0.5), {}), "any Brightness above 0: on");
check(!offAtZero(doc(0, { negative: true }), {}) && !offAtZero({ ...doc(-0.5), isDarknessSource: true }, {}), "a darkness source is never switched off for it");
check(!offAtZero({ config: {} }, {}), "no Brightness known: left alone");
init();
const light = Object.assign(new AmbientLight(), { document: doc(0) });
const off = light._getLightSourceData();
light.document.config.luminosity = 0.3;
const on = light._getLightSourceData();
check(off.disabled === true && off.dim === 100 && !on.disabled, `the light's source data: disabled at 0, as it was above (${JSON.stringify({ off, on })})`);
console.log(fails ? `${fails} FAILED` : `brightness off: ${passes} passed`);
process.exit(fails ? 1 : 0);
