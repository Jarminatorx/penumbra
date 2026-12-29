// What falls into an area over walls the light shines over: by the wall's height, the light's, the area's width and roofs.
// test/render/soft-pixi.test.js has a lamp's whole plan and its picture.
import ClipperLib from "clipper-lib";
import { describe, expect, test } from "vitest";
import { pointInPolygons } from "../../scripts/core/bounce/geometry.js";
import { areaAt, areaCells, simpleAreas, simpleGrid } from "../../scripts/core/bounce/simple.js";
import { lowWalls, overDirectional, overLamp, spillOver } from "../../scripts/core/bounce/spill.js";

const rect = { x: 0, y: 0, width: 2000, height: 2000 };
const box = (x, y, size, top) => [[x, y, x + size, y], [x + size, y, x + size, y + size], [x + size, y + size, x, y + size], [x, y + size, x, y]].map(([ax, ay, bx, by]) => ({ ax, ay, bx, by, top }));

// The share of the lift outside that reaches the middle of a box, for a light whose lift is even outside.
function inside(walls, over, at, { roofAt } = {}) {
  const areas = simpleAreas({ rect, walls, Clipper: ClipperLib }), grid = simpleGrid({ rect, walls, g: 100 }), ids = areaCells(grid, areas);
  const open = areaAt(areas, 1900, 1900), areaId = areas.indexOf(open) + 1;
  const entry = { key: "l|1", light: "l", area: open, areaId, polys: open.polys, lift: 0.4, tint: [1, 1, 1], own: [0, 0, 0, 0], fade: [0, 0, 0, 0], cap: 0.6, near: 0 };
  const out = spillOver({ entries: [entry], walls: lowWalls({ grid, ids, walls, roofAt }), over, areas, g: 100 });
  return (out.find(e => e.area === areaAt(areas, ...at))?.lift ?? 0) / 0.4;
}
const AT = [550, 550];

describe("a lamp 8 ft up", () => {
  const lamp = overLamp({ z: 8, floor: 0 }), share = top => inside(box(500, 500, 100, top), lamp, AT);
  test("very low walls let in nearly all of the shade outside; walls as tall as the lamp, or with no Top, none", () => {
    expect(share(1)).toBeGreaterThan(0.95);
    expect(share(3)).toBeCloseTo(0.86, 1);
    expect(share(7)).toBeLessThan(0.3);
    expect([8, 12, Infinity].map(share)).toEqual([0, 0, 0]);
  });
  test("a box inside a box stays black", () => {
    expect(inside([...box(400, 400, 400, 3), ...box(550, 550, 100, 3)], lamp, [600, 600])).toBe(0);
  });
  test("a roof under the lamp keeps it out, one above the lamp doesn't", () => {
    const roof = elevation => ({ roofAt: (x, y) => (pointInPolygons([[500, 500, 600, 500, 600, 600, 500, 600]], x, y) ? elevation : Infinity) });
    expect(inside(box(500, 500, 100, 3), lamp, AT, roof(5))).toBe(0);
    expect(inside(box(500, 500, 100, 3), lamp, AT, roof(10))).toBeGreaterThan(0.8);
  });
  test("a lamp with no height shines over nothing", () => {
    expect(overLamp({ z: null, floor: 0 })).toBeNull();
  });
});

describe("a directional light", () => {
  const share = (altitude, top, size = 100) => inside(box(500, 500, size, top), overDirectional({ altitude, floor: 0, k: 20 }), AT);
  test("more falls in the higher the light, the lower the walls and the wider the box", () => {
    expect(share(20, 3)).toBeGreaterThan(share(10, 3));
    expect(share(20, 3)).toBeGreaterThan(share(20, 6));
    expect(share(20, 6, 400)).toBeGreaterThan(share(20, 6));
  });
  test("a deep box is close to black, and walls with no Top keep it so", () => {
    expect(share(10, 20)).toBeLessThan(0.15);
    expect(share(45, Infinity)).toBe(0);
  });
  test("walls whose shadow runs eight times the width or more let nothing in, however high their Top", () => {
    expect(share(40, 1000, 400)).toBe(0);
    expect(share(45, 36)).toBeGreaterThan(0);
    expect(share(45, 41)).toBe(0);
  });
  test("a roof of any height keeps it out", () => {
    expect(inside(box(500, 500, 100, 3), overDirectional({ altitude: 20, floor: 0, k: 20 }), AT, { roofAt: () => 30 })).toBe(0);
  });
});
