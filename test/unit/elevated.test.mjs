// Elevated point lights (scripts/elevated.js): the floor gets only the part of a light's sphere that reaches it.
// Run: node test/unit/elevated.test.mjs
const noModules = { modules: { get: () => undefined } };
globalThis.game = noModules;
globalThis.canvas = { dimensions: { size: 100, distance: 5 }, level: null, scene: { levels: new Map([["up", { elevation: { bottom: 20 } }], ["down", { elevation: { bottom: 0 } }]]) } };
const { floorRadii, elevatedData, floorElevation } = await import("../../scripts/elevated.js");
let fails = 0, passes = 0;
const check = (ok, msg) => { if (ok) passes++; else { fails++; console.log("FAIL", msg); } };
const near = (a, b) => Math.abs(a - b) < 1e-6;

check(near(floorRadii({ dim: 50, bright: 25 }, 30).dim, 40) && floorRadii({ dim: 50, bright: 25 }, 30).bright === 0, "50 ft light 30 ft up: a 40 ft disc, no bright");
check(floorRadii({ dim: 50, bright: 25 }, 0).dim === 50, "on the floor: unchanged");
const doc = (elevation, extra = {}) => ({ elevation, config: {}, flags: {}, ...extra });
const data = { x: 0, y: 0, dim: 1000, bright: 500 };   // 50 / 25 ft at 20 px per ft
check(elevatedData(doc(150), data).disabled === true && elevatedData(doc(150), data).dim === 0, "50 ft light 150 ft up: lights nothing (the screenshot)");
const d30 = elevatedData(doc(30), data);
check(near(d30.dim, 800) && d30.bright === 0 && !d30.disabled, `30 ft up: 40 ft disc (${d30.dim})`);
const d15 = elevatedData(doc(15), data);
check(near(d15.dim, 20 * Math.sqrt(2500 - 225)) && near(d15.bright, 20 * Math.sqrt(625 - 225)), "15 ft up: both radii shrink");
check(elevatedData(doc(0), data) === data, "elevation 0: data untouched");
{
  const a = { ...data, attenuation: 0.5 };
  const low = elevatedData(doc(5), a).attenuation, high = elevatedData(doc(30), a).attenuation;
  check(low > 0.5 && high > low && high <= 1 && elevatedData(doc(0), a).attenuation === 0.5, `higher up, its edges dimmer: Attenuation raised with height (${low.toFixed(3)}, ${high.toFixed(3)})`);
}
check(elevatedData(doc(-150), data).disabled === true && near(elevatedData(doc(-30), data).dim, 800), "below the floor: the same as above (the screenshot at -100)");
check(elevatedData(doc(25, { levels: new Set(["up"]) }), data).dim > 990, "on an upper level (bottom 20): only 5 ft up");
check(floorElevation(doc(0, { levels: new Set(["up", "down"]) })) === 0, "several levels: the lowest bottom");
check(floorElevation(doc(5)) === 0, "on every level: the scene's lowest level, whatever is in view");
{
  // A level's floor by Wall Profile's rule (elevation.base before bottom), through its floorAt when it runs.
  const lv = canvas.scene.levels;
  lv.set("based", { elevation: { bottom: 18, base: 20 } });
  const own = floorElevation(doc(0, { levels: new Set(["based"]) }));
  const seen = [];
  globalThis.game = { modules: { get: id => (id === "wall-profile" ? { active: true, api: { floorAt: c => { seen.push(c.level); return 7; } } } : undefined) } };
  const viaWallProfile = floorElevation(doc(0, { levels: new Set(["based"]) }));
  globalThis.game = noModules;
  lv.delete("based");
  check(own === 20 && viaWallProfile === 7 && seen[0]?.elevation?.base === 20,
    `floor: a level's base elevation, from Wall Profile's floorAt({ level }) when it runs (${own}, ${viaWallProfile})`);
}
check(elevatedData(doc(30, { flags: { penumbra: { directional: {} } } }), data) === data, "directional lights untouched");
check(elevatedData(doc(30, { flags: { penumbra: { spot: { role: "source" } } } }), data) === data, "spotlights untouched");
check(elevatedData(doc(30, { config: { negative: true } }), data) === data, "darkness sources untouched");
console.log(fails ? `elevated: ${fails} FAILED` : `elevated: ${passes} passed`);
process.exit(fails ? 1 : 0);
