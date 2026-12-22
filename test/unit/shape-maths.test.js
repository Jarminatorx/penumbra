import { createRequire } from "node:module";
import { describe, expect, test } from "vitest";
import { spanCover } from "../../scripts/core/span-cover.js";
import { cutPolygon } from "../../scripts/light/shape/hard-cut.js";
import { inLineWith } from "../../scripts/effects/soft-shadows/walls.js";

describe("spanCover", () => {
  const c = (bottom, top, floor, z) => spanCover({ bottom, top }, floor, z);
  test("none: bottom at the bulb, to within 1e-6", () => {
    expect(c(10, 20, 0, 10)).toBe("none");
    expect(c(10 - 1e-7, 20, 0, 10)).toBe("none");
    expect(c(10 - 1e-5, 20, 0, 10)).toBe("partial");
  });
  test("none: top at the floor, to within 1e-6", () => {
    expect(c(-5, 0, 0, 10)).toBe("none");
    expect(c(-5, 1e-7, 0, 10)).toBe("none");
    expect(c(-5, 1e-5, 0, 10)).toBe("partial");
  });
  test("none: a wall wholly below the floor", () => {
    expect(c(-Infinity, -2, 0, 10)).toBe("none");
  });
  test("full: floor to bulb, to within 1e-6", () => {
    expect(c(0, 10, 0, 10)).toBe("full");
    expect(c(1e-7, 10 - 1e-7, 0, 10)).toBe("full");
    expect(c(-Infinity, Infinity, 0, 10)).toBe("full");
  });
  test("partial: raised or low by more than 1e-6", () => {
    expect(c(1e-5, 10, 0, 10)).toBe("partial");
    expect(c(0, 10 - 1e-5, 0, 10)).toBe("partial");
  });
  test("z Infinity: full only for a top of Infinity", () => {
    expect(c(0, 1e9, 0, Infinity)).toBe("partial");
    expect(c(0, Infinity, 0, Infinity)).toBe("full");
  });
});

test("inLineWith: on the wall's line beyond its end only", () => {
  const wall = { a: { x: 250, y: -300 }, b: { x: 250, y: 0 } };
  expect(inLineWith(wall, 250, 100)).toBe(true);
  expect(inLineWith(wall, 251, 100), "off the line").toBe(false);
  expect(inLineWith(wall, 250, -100), "on the wall").toBe(false);
});

describe("the hard cut", () => {
  const Clipper = createRequire(import.meta.url)("clipper-lib");
  test("the hard shape loses the wedge behind the panel", () => {
    // A square light 1000 px wide round (0, 0); a panel 100 px to its right, 200 px long: a wedge is cut out behind it.
    const sq = [-500, -500, 500, -500, 500, 500, -500, 500];
    const panel = { a: { x: 100, y: -100 }, b: { x: 100, y: 100 } };
    const cut = cutPolygon(sq, { x: 0, y: 0, far: 1000 }, [panel], Clipper);
    const area = p => { let a = 0; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) a += p[j] * p[i + 1] - p[i] * p[j + 1]; return Math.abs(a / 2); };
    const inside = (p, x, y) => { let c = false; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) { const [xi, yi, xj, yj] = [p[i], p[i + 1], p[j], p[j + 1]]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
    expect(Math.abs(area(cut) - (1e6 - (200 + 1000) / 2 * 400)), `area ${area(cut).toFixed(0)}`).toBeLessThan(2e3);
    expect(inside(cut, 300, 0), "behind it lit").toBe(false);
    expect(inside(cut, -300, 0)).toBe(true);
    expect(inside(cut, 50, 0)).toBe(true);
  });
  test("no panels: the shape is left as it is", () => {
    const sq = [-500, -500, 500, -500, 500, 500, -500, 500];
    expect(cutPolygon(sq, { x: 0, y: 0, far: 1000 }, [], Clipper)).toBe(sq);
  });
});
