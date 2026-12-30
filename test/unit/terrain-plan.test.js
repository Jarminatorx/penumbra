import { describe, expect, test } from "vitest";
import { discSlices, shadowArea } from "../../scripts/core/terrain/plan.js";

const field = { x0: 0, y0: 0, cell: 10, cols: 100, rows: 50 };
const SCENE = [0, 0, 4000, 3000];
const area = (more = {}) => {
  const { rise = 200, altitude = 45, size = 0.02, toLight = [-1, 0], scene = SCENE, cells = 1e9, side = 4096 } = more;
  return shadowArea(field, rise, toLight, discSlices(altitude, size, 8), scene, cells, side);
};

describe("the light's disc in slices", () => {
  test("an even number that share the whole light, more for a wider disc", () => {
    for (const [size, n] of [[0.02, 2], [1, 4], [2, 6], [20, 8]]) {
      const slices = discSlices(40, size, 8);
      expect(slices).toHaveLength(n);
      expect(slices.reduce((t, s) => t + s.weight, 0)).toBeCloseTo(1);
      for (const s of slices) expect(s.low).toBeLessThanOrEqual(s.high);
    }
  });
  test("a disc that dips under the horizon or passes the zenith keeps slopes that can be used", () => {
    for (const altitude of [1, 89]) for (const s of discSlices(altitude, 20, 8)) {
      expect(s.low).toBeGreaterThan(0);
      expect(Number.isFinite(s.high)).toBe(true);
    }
  });
});

describe("the area the ground can shade", () => {
  test("reaches away from the light as far as the longest shadow", () => {
    const a = area();
    expect([a.x0, a.y0]).toEqual([0, 0]);
    expect(a.cols * a.cell).toBeGreaterThanOrEqual(1200);
    expect(a.cols * a.cell).toBeLessThan(1230);
  });
  test("ends with the scene", () => {
    const a = area({ altitude: 1 });
    expect(a.cols * a.cell).toBe(4000);
  });
  test("holds ground that lies outside the scene", () => {
    const a = area({ scene: [300, 100, 500, 300] });
    expect([a.x0, a.y0, a.cols * a.cell, a.rows * a.cell]).toEqual([0, 0, 1000, 500]);
  });
  test("keeps to its number of cells and to the side a texture may have", () => {
    const few = area({ altitude: 1, cells: 1e4 }), short = area({ altitude: 1, side: 128 });
    expect(few.cols * few.rows).toBeLessThan(1.05e4);
    expect(short.cols).toBeLessThanOrEqual(128);
  });
  test("has passes enough for its longest shadow", () => {
    const a = area({ altitude: 1 });
    expect(2 ** a.passes * a.cell).toBeGreaterThanOrEqual(4000);
  });
});
