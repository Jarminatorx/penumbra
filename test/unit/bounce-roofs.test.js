// Where Bounce counts a directional light as landing with roofs over the floor. 20 px a foot; 45 degrees, so a roof's
// shadow falls as far from the light as the roof is high.
import ClipperLib from "clipper-lib";
import { describe, expect, test } from "vitest";
import { pointInPolygons } from "../../scripts/core/bounce/geometry.js";
import { coverage } from "../../scripts/core/bounce/coverage.js";
import { areaAt, areaCells, litCells, planByCells, simpleAreas, simpleGrid } from "../../scripts/core/bounce/simple.js";
import { directionalLanding } from "../../scripts/core/bounce/roof-landing.js";
import { parallelLitPolygon } from "../../scripts/core/directional-geometry.js";
import { litShare } from "../../scripts/core/soft-shadows/geometry.js";
import { castRoofs } from "../../scripts/core/soft-shadows/roofs.js";
import { buildWallGraph, locateLight } from "../../scripts/core/soft-shadows/wall-graph.js";

const box = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];
const rect = { x: 0, y: 0, width: 1400, height: 1200 };
const wall = (ax, ay, bx, by, top = Infinity, bottom = -Infinity) => ({ ax, ay, bx, by, top, bottom, limited: false });
const house = top => [wall(300, 300, 1100, 300, top), wall(1100, 300, 1100, 1000, top), wall(1100, 1000, 300, 1000, top), wall(300, 1000, 300, 300, top)];
const inner = wall(560, 620, 660, 620, 10);
const ROOF = { key: "roof", elevation: 10, rings: [box(300, 300, 1100, 1000), box(500, 340, 800, 560)] };
const CANOPY = { key: "canopy", elevation: 15, rings: [box(700, 260, 820, 360)] };
const LID = { key: "lid", elevation: 10, rings: [box(500, 340, 800, 560)] };
const land = (segments, surfaces, toLight = 270, altitude = 45) => directionalLanding({ surfaces, rect, toLight, altitude, floor: 0, pxPerUnit: 20, segments, parallelLit: parallelLitPolygon, Clipper: ClipperLib });

// The same light by the picture's own rule, with a point for a bulb.
function drawn(segments, surfaces, toLight, altitude) {
  const t = toLight * Math.PI / 180, D = 1e6;
  const light = { x: 700 + D * Math.cos(t), y: 600 + D * Math.sin(t), dir: [Math.cos(t), Math.sin(t), D], z: D * Math.tan(altitude * Math.PI / 180), floor: 0, r: 100, range: 2 * D };
  const own = segments.map(s => ({ ax: s.ax, ay: s.ay, bx: s.bx, by: s.by, weight: 1, oneWay: 0, topA: s.top * 20, topB: s.top * 20, botA: s.bottom * 20, botB: s.bottom * 20 }));
  const graph = buildWallGraph(own), part = { graph, loc: locateLight(graph, light.x, light.y) };
  const parts = { light, rooms: part, walls: [part], roofs: castRoofs(surfaces.map(s => ({ key: s.key, z: s.elevation * 20, rings: s.rings })), light, own, ClipperLib) };
  return (x, y) => litShare(parts, x, y);
}

describe("a directional light's landing under roofs", () => {
  test.each([
    ["low walls", 10, [ROOF], 270, 45], ["full height", Infinity, [ROOF], 270, 45], ["a canopy over part of the hole", Infinity, [ROOF, CANOPY], 270, 45],
    ["from a slant, low", 10, [ROOF, CANOPY], 300, 30], ["from a slant, high", Infinity, [ROOF], 235, 60]
  ])("%s: it lands where the picture is lit", (_, top, surfaces, toLight, altitude) => {
    const segments = [...house(top), inner], polys = land(segments, surfaces, toLight, altitude), share = drawn(segments, surfaces, toLight, altitude);
    let checked = 0, lit = 0;
    const off = [];
    for (let y = 7; y < 1200; y += 19) for (let x = 7; x < 1400; x += 19) {
      const v = share(x, y);
      // Near an edge the picture is soft.
      if ([[4, 0], [-4, 0], [0, 4], [0, -4]].some(([dx, dy]) => Math.abs(share(x + dx, y + dy) - v) > 0.01) || (v > 0.01 && v < 0.99)) continue;
      checked++;
      if (v > 0.5) lit++;
      if (pointInPolygons(polys, x, y) !== v > 0.5) off.push([x, y, v]);
    }
    expect(checked).toBeGreaterThan(3000);
    expect(lit).toBeGreaterThan(300);
    expect(off).toEqual([]);
  });
  test("a roof with its hole covered lets nothing in", () => {
    const polys = land(house(Infinity), [ROOF, LID]);
    for (let y = 310; y < 1000; y += 23) for (let x = 310; x < 1100; x += 23) expect(pointInPolygons(polys, x, y), `${x}, ${y}`).toBe(false);
  });
  test("the closed room bounces the light of its patch, and none with the hole covered", () => {
    const walls = house(Infinity), areas = simpleAreas({ rect, walls, Clipper: ClipperLib }), grid = simpleGrid({ rect, walls, g: 100 });
    const ids = areaCells(grid, areas), room = areaAt(areas, 1000, 900);
    const share = surfaces => { const polys = land(walls, surfaces); return planByCells({ grid, ids, areas, litC: coverage(grid, polys, litCells(grid, polys)) }).find(p => p.area === room)?.share ?? 0; };
    expect(share([ROOF])).toBeGreaterThan(0.05);
    expect(share([ROOF, LID])).toBe(0);
  });
  test("an upper floor's wall stops light on its way to the hole", () => {
    const polys = land([...house(Infinity), wall(400, 330, 900, 330, Infinity, 10)], [ROOF]);
    expect(pointInPolygons(polys, 650, 650)).toBe(false);
  });
});
