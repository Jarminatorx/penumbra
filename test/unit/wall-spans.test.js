import { describe, expect, test } from "vitest";
import { heightOnGround, spanOnGround } from "../../scripts/core/terrain/wall-spans.js";

const how = { beside: 25, slack: 0.5 };
// A wall 10 tall across the light's way, 100 px from it, and how far behind it a top's shadow ends over the light's floor.
const wall = (bottom, top) => ({ ax: 100, ay: -50, bx: 100, by: 50, bottom, top });
const reach = (top, { z, floor }) => 100 * (z - floor) / (z - top);
const WHOLE = { topA: Infinity, topB: Infinity, botA: -Infinity, botB: -Infinity };

describe("a wall on uneven ground", () => {
  test("on the light's own level its top stays", () => {
    const span = spanOnGround(wall(0, 10), { x: 0, y: 0, z: 30, floor: 0 }, () => 0.2, how);
    expect(span).toEqual({ topA: 10, topB: 10, botA: -Infinity, botB: -Infinity });
  });
  test("its shadow ends where the ray over it meets the ground behind", () => {
    const light = { x: 0, y: 0, z: 30, floor: 0 };
    for (const ground of [-20, 5, 8]) {
      const { topA } = spanOnGround(wall(ground, 10), light, () => ground, how);
      expect(reach(topA, light)).toBeCloseTo(100 * (30 - ground) / (30 - 10), 6);
    }
  });
  test("under the sun, a wall on a plateau is as tall as it stands over the plateau", () => {
    const sun = { x: 1e6, y: 0, z: 1e5, floor: 0 };
    expect(spanOnGround(wall(40, 50), sun, () => 40, how).topA).toBeCloseTo(10, 1);
  });
  test("over a slope along it, each end has its own", () => {
    const light = { x: 0, y: 0, z: 40, floor: 0 }, { topA, topB } = spanOnGround(wall(0, 20), light, (x, y) => (y < 0 ? 0 : 10), how);
    expect(topA).toBe(20);
    expect(topB).toBeLessThan(topA);
  });
  test("one as tall as the bulb is whole, one the light passes over or under is none", () => {
    const light = { x: 0, y: 0, z: 50, floor: 40 };
    expect(spanOnGround(wall(40, 50), light, () => 40, how)).toEqual(WHOLE);
    expect(spanOnGround(wall(0, 10), light, () => 12, how)).toBe(null);
    expect(spanOnGround(wall(60, 70), light, () => 40, how)).toBe(null);
  });
  test("a wall in a valley casts its shadow there for a lamp on the hill", () => {
    const light = { x: 0, y: 0, z: 50, floor: 40 };
    expect(reach(spanOnGround(wall(0, 10), light, () => 0, how).topA, light)).toBeCloseTo(100 * 50 / 40, 6);
  });
  test("at a cliff's edge no light passes under it; a raised one lets light under", () => {
    const light = { x: 0, y: 0, z: 60, floor: 40 };
    expect(spanOnGround(wall(40, 50), light, x => (x < 100 ? 40 : 0), how).botA).toBe(-Infinity);
    expect(spanOnGround(wall(45, 70), light, () => 40, how).botA).toBeCloseTo(45);
  });
});

test("an eye over any ground keeps its place against the ray over a wall there", () => {
  const light = { x: 0, y: 0, z: 30, floor: 0 }, top = spanOnGround(wall(10, 18), light, () => 10, how).topA;
  // Just behind the wall the ray over it passes at 18.
  expect(heightOnGround(18.1, 10, light)).toBeGreaterThan(top);
  expect(heightOnGround(17.9, 10, light)).toBeLessThan(top);
});
