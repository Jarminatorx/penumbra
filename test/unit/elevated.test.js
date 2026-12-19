// Elevated point lights (scripts/elevated.js): the floor gets only the part of a light's sphere that reaches it.
import { expect, test } from "vitest";

const noModules = { modules: { get: () => undefined } };
globalThis.game = noModules;
globalThis.canvas = { dimensions: { size: 100, distance: 5 }, level: null, scene: { levels: new Map([["up", { elevation: { bottom: 20 } }], ["down", { elevation: { bottom: 0 } }]]) } };
const { floorRadii, elevatedData, floorElevation } = await import("../../scripts/elevated.js");

const doc = (elevation, extra = {}) => ({ elevation, config: {}, flags: {}, ...extra });
const data = { x: 0, y: 0, dim: 1000, bright: 500 };   // 50 / 25 ft at 20 px per ft

test("50 ft light 30 ft up: a 40 ft disc, no bright", () => {
  const r = floorRadii({ dim: 50, bright: 25 }, 30);
  expect(Math.abs(r.dim - 40)).toBeLessThan(1e-6);
  expect(r.bright).toBe(0);
});

test("on the floor: unchanged", () => {
  expect(floorRadii({ dim: 50, bright: 25 }, 0).dim).toBe(50);
});

test("50 ft light 150 ft up: lights nothing (the screenshot)", () => {
  const r = elevatedData(doc(150), data);
  expect(r.disabled).toBe(true);
  expect(r.dim).toBe(0);
});

test("30 ft up: 40 ft disc", () => {
  const d30 = elevatedData(doc(30), data);
  expect(Math.abs(d30.dim - 800)).toBeLessThan(1e-6);
  expect(d30.bright).toBe(0);
  expect(d30.disabled).toBeFalsy();
});

test("15 ft up: both radii shrink", () => {
  const d15 = elevatedData(doc(15), data);
  expect(Math.abs(d15.dim - 20 * Math.sqrt(2500 - 225))).toBeLessThan(1e-6);
  expect(Math.abs(d15.bright - 20 * Math.sqrt(625 - 225))).toBeLessThan(1e-6);
});

test("elevation 0: data untouched", () => {
  expect(elevatedData(doc(0), data)).toBe(data);
});

test("higher up, its edges dimmer: Attenuation raised with height", () => {
  const a = { ...data, attenuation: 0.5 };
  const low = elevatedData(doc(5), a).attenuation, high = elevatedData(doc(30), a).attenuation;
  expect(low).toBeGreaterThan(0.5);
  expect(high).toBeGreaterThan(low);
  expect(high).toBeLessThanOrEqual(1);
  expect(elevatedData(doc(0), a).attenuation).toBe(0.5);
});

test("below the floor: the same as above (the screenshot at -100)", () => {
  expect(elevatedData(doc(-150), data).disabled).toBe(true);
  expect(Math.abs(elevatedData(doc(-30), data).dim - 800)).toBeLessThan(1e-6);
});

test("on an upper level (bottom 20): only 5 ft up", () => {
  expect(elevatedData(doc(25, { levels: new Set(["up"]) }), data).dim).toBeGreaterThan(990);
});

test("several levels: the lowest bottom", () => {
  expect(floorElevation(doc(0, { levels: new Set(["up", "down"]) }))).toBe(0);
});

test("on every level: the scene's lowest level, whatever is in view", () => {
  expect(floorElevation(doc(5))).toBe(0);
});

test("floor: a level's base elevation, from Wall Profile's floorAt({ level }) when it runs", () => {
  // A level's floor by Wall Profile's rule (elevation.base before bottom), through its floorAt when it runs.
  const lv = canvas.scene.levels;
  lv.set("based", { elevation: { bottom: 18, base: 20 } });
  const own = floorElevation(doc(0, { levels: new Set(["based"]) }));
  const seen = [];
  globalThis.game = { modules: { get: id => (id === "wall-profile" ? { active: true, api: { floorAt: c => { seen.push(c.level); return 7; } } } : undefined) } };
  const viaWallProfile = floorElevation(doc(0, { levels: new Set(["based"]) }));
  globalThis.game = noModules;
  lv.delete("based");
  expect(own).toBe(20);
  expect(viaWallProfile).toBe(7);
  expect(seen[0].elevation.base).toBe(20);
});

test("directional lights untouched", () => {
  expect(elevatedData(doc(30, { flags: { penumbra: { directional: {} } } }), data)).toBe(data);
});

test("spotlights untouched", () => {
  expect(elevatedData(doc(30, { flags: { penumbra: { spot: { role: "source" } } } }), data)).toBe(data);
});

test("darkness sources untouched", () => {
  expect(elevatedData(doc(30, { config: { negative: true } }), data)).toBe(data);
});
