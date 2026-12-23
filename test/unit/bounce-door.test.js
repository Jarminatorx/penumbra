// Bounce while a door moves: how much of each cell is lit, how open the doorway is, and the reach maps' glide.
import { createRequire } from "node:module";
import { beforeAll, describe, expect, test } from "vitest";
import { coverage, edgeSeed } from "../../scripts/core/bounce/coverage.js";
import * as geo from "../../scripts/core/bounce/geometry.js";
import { EASE_MS } from "../../scripts/core/bounce/mesh.js";
import { aimReach, easeReach } from "../../scripts/core/bounce/reach-glide.js";
import { areaAt, areaCells, doorGap, litCells, planByCells, simpleAreas, simpleGrid } from "../../scripts/core/bounce/simple.js";
import { parallelLitPolygon } from "../../scripts/core/directional-geometry.js";

const Clipper = createRequire(import.meta.url)("clipper-lib");
const seg = (ax, ay, bx, by) => ({ ax, ay, bx, by });
const cover = (grid, polys) => coverage(grid, polys, litCells(grid, polys));

describe("the share of each cell covered", () => {
  const rect = { x: -130, y: 70, width: 1000, height: 800 };
  const grid = simpleGrid({ rect, walls: [], g: 100 });
  const sampled = (polys, i, j, n = 40) => {
    let hits = 0;
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
      if (geo.pointInPolygons(polys, rect.x + (i + (a + 0.5) / n) * grid.cell, rect.y + (j + (b + 0.5) / n) * grid.cell)) hits++;
    }
    return hits / (n * n);
  };
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  test("matches counted points, for shapes with holes", () => {
    const box = [-130, 70, 870, 70, 870, 870, -130, 870];
    for (let n = 0; n < 6; n++) {
      const cuts = Array.from({ length: 5 }, () => { const x = rnd() * 900 - 100, y = rnd() * 700 + 90, r = 40 + rnd() * 120; return [x, y - r, x + r, y + r * 0.7, x - r, y + r * 0.5]; });
      const polys = geo.cutAway([box], cuts, Clipper), out = cover(grid, polys);
      for (let j = 0; j < grid.h; j++) for (let i = 0; i < grid.w; i++) expect(Math.abs(out[j * grid.w + i] - sampled(polys, i, j)), `cell ${i}, ${j}`).toBeLessThan(0.05);
    }
  });
  test("a cell's middle is as far from the lit ground as the seed says", () => {
    const seeds = edgeSeed(new Float32Array([0, 0.2, 0.5, 1]));
    expect(seeds[1]).toBeCloseTo(0.3);
    expect([seeds[0], seeds[2], seeds[3]]).toEqual([0, 0, 0]);
  });
  test("light on one side of a wall lights no cell whose middle is on the other", () => {
    // Walls across cells: straight, slanted, and the corner of a room.
    const r = { x: 0, y: 0, width: 1000, height: 1000 };
    const room = [[330, 330], [640, 370], [610, 680], [320, 640]];
    const walls = room.map(([ax, ay], k) => seg(ax, ay, ...room[(k + 1) % 4]));
    const g = simpleGrid({ rect: r, walls, g: 100 }), ids = areaCells(g, simpleAreas({ rect: r, walls, Clipper }));
    const inside = ids[Math.floor(500 / 50) * g.w + 10], out = cover(g, [room.flat()]);
    out.forEach((v, c) => { if (ids[c] && ids[c] !== inside) expect(v, `cell ${c}`).toBe(0); });
  });
});

describe("a door closing on a room in daylight", () => {
  const rect = { x: 0, y: 0, width: 1400, height: 1100 };
  const walls = [seg(500, 400, 650, 400), seg(750, 400, 900, 400), seg(900, 400, 900, 800), seg(900, 800, 500, 800), seg(500, 800, 500, 400)];
  const door = seg(650, 400, 750, 400);
  const leaf = deg => seg(650, 400, 650 + 100 * Math.cos(deg * Math.PI / 180), 400 + 100 * Math.sin(deg * Math.PI / 180));
  const shares = [];
  beforeAll(() => {
    const areas = simpleAreas({ rect, walls: [...walls, door], Clipper }), grid = simpleGrid({ rect, walls: [...walls, door], g: 100 });
    const ids = areaCells(grid, areas), room = areaAt(areas, 700, 600);
    for (let deg = 90; deg >= 0; deg -= 5) {
      const polys = [parallelLitPolygon(rect, 270, [...walls, leaf(deg)])];
      shares.push(planByCells({ grid, ids, areas, litC: cover(grid, polys) }).find(p => p.area === room)?.share ?? 0);
    }
  });
  test("the room's lit share falls at each step, to nothing", () => {
    for (let k = 1; k < shares.length - 2; k++) expect(shares[k], `step ${k}`).toBeLessThan(shares[k - 1]);
    expect(shares.at(-1)).toBe(0);
  });
  test("no step takes more than a tenth of it", () => {
    for (let k = 1; k < shares.length; k++) expect(shares[k - 1] - shares[k], `step ${k}`).toBeLessThan(0.1 * shares[0]);
  });
  test("the doorway's gap closes with its leaf", () => {
    expect(doorGap(door, [...walls, leaf(90)])).toBe(1);
    expect(doorGap(door, [...walls, leaf(30)])).toBeCloseTo(2 * Math.sin(15 * Math.PI / 180));
    expect(doorGap(door, [...walls, leaf(0)])).toBe(0);
  });
  test("two leaves: the gap between them", () => {
    expect(doorGap(door, [seg(650, 400, 680, 440), seg(750, 400, 720, 440)])).toBeCloseTo(0.4);
  });
  test("a sliding leaf, and no leaf", () => {
    expect(doorGap(door, [seg(650, 400, 690, 400)])).toBeCloseTo(0.6);
    expect(doorGap(door, walls)).toBe(1);
  });
});

describe("a reach map's glide", () => {
  const tile = (...reach) => new Uint8Array(reach.flatMap(r => [r, 64, 1, 254]));
  const a = tile(200, 0), b = tile(0, 100);
  test("half way after half the time, then there and still", () => {
    const shown = new Map([["l", aimReach(aimReach(undefined, a, true), b, true)]]);
    expect([...shown.get("l").data]).toEqual([...a]);
    expect(easeReach(shown, EASE_MS / 2)).toEqual(["l"]);
    expect([...shown.get("l").data]).toEqual([...tile(100, 50)]);
    easeReach(shown, EASE_MS);
    expect(shown.get("l").data).toBe(b);
    expect(easeReach(shown, 16)).toEqual([]);
  });
  test("at once when nothing asks for a glide, and for a grid of another size", () => {
    expect(aimReach(aimReach(undefined, a, true), b, false).data).toBe(b);
    const longer = tile(1, 2, 3);
    expect(aimReach(aimReach(undefined, a, true), longer, true).data).toBe(longer);
  });
  test("goes on when another light's plan gives the same map again", () => {
    const s = aimReach(aimReach(undefined, a, true), b, true);
    easeReach(new Map([["l", s]]), EASE_MS / 2);
    expect([...aimReach(s, b.slice(), false).data]).toEqual([...tile(100, 50)]);
  });
});
