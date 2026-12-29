// scripts/core/bounce/simple.js and bounce-mesh.js (Bounce's Simple method)
import { createRequire } from "node:module";
import { beforeAll, describe, expect, test } from "vitest";
import { simpleAreas, simpleLift, SIMPLE, simpleGrid, nearness, halving, nearAtlas, planByCells, litCells, areaCells, withinMap, tintLift, doorOpenness, doorGlows, areaAt, DOOR, strengthCurve, spreadCurve, DEFAULT_SPREAD, REACH } from "../../scripts/core/bounce/simple.js";
import { circle, polygonArea } from "../../scripts/core/polygon.js";
const circlePoly = (x, y, r) => circle(x, y, r, SIMPLE.circleSides);
import { simpleBuffers, aimLift, easeLifts, EASE_MS, SWITCH_MS, SEE_GAIN, grownPolys, SEE_GROW } from "../../scripts/core/bounce/mesh.js";
import * as geo from "../../scripts/core/bounce/geometry.js";
import { parallelLitPolygon } from "../../scripts/core/directional-geometry.js";

const require = createRequire(import.meta.url);
const Clipper = require("clipper-lib");
const earcut = require("earcut");
const triangulate = typeof earcut === "function" ? earcut : earcut.default;

const seg = (ax, ay, bx, by) => ({ ax, ay, bx, by });
const rect = { x: 0, y: 0, width: 2000, height: 1000 };

// A closed room (400–800 × 200–600), a room with a doorway gap on its left wall (1200–1600 × 200–600; the doorway
// itself, 1200,350–1200,450, is a wall segment like any door), and open ground round both.
const room = (x0, y0, x1, y1) => [seg(x0, y0, x1, y0), seg(x1, y0, x1, y1), seg(x1, y1, x0, y1), seg(x0, y1, x0, y0)];
const walls = [
  ...room(400, 200, 800, 600),
  seg(1200, 200, 1600, 200), seg(1600, 200, 1600, 600), seg(1600, 600, 1200, 600), seg(1200, 600, 1200, 450), seg(1200, 350, 1200, 200),
  seg(1200, 450, 1200, 350) // the doorway
];

let areas, outdoors, closed, doored, lit, plan, outP, roomP, lamp, lampLit;

function cellPlan(litPolys, circle = null) {
  const grid = simpleGrid({ rect, walls, g: 50 });
  return planByCells({ grid, ids: areaCells(grid, areas), areas, litC: litCells(grid, litPolys), circle });
}

beforeAll(() => {
  areas = simpleAreas({ rect, walls, Clipper });
  const at = (x, y) => areas.find(a => geo.pointInPolygons(a.polys, x, y));
  outdoors = at(100, 100); closed = at(600, 400); doored = at(1400, 400);
  // A directional light landing on the open ground's left half and, through the doorway, a strip of the doored room.
  // (A real light's lit area already stops at walls: none inside the closed room.)
  lit = [...geo.clip("difference", [[0, 0, 1000, 0, 1000, 1000, 0, 1000]], [[400, 200, 800, 200, 800, 600, 400, 600]], Clipper), [1200, 350, 1400, 350, 1400, 450, 1200, 450]];
  plan = cellPlan(lit);
  outP = plan.find(p => p.area === outdoors); roomP = plan.find(p => p.area === doored);
  lamp = { x: 1000, y: 800, r: 200 };
  lampLit = [circlePoly(lamp.x, lamp.y, 150)];
});

describe("areas", () => {
  test("three areas (outdoors, two rooms)", () => {
    expect(areas).toHaveLength(3);
  });
  test("each place in its own area", () => {
    expect(outdoors).toBeTruthy();
    expect(closed).toBeTruthy();
    expect(doored).toBeTruthy();
    expect(new Set([outdoors, closed, doored]).size).toBe(3);
  });
  test("outdoors has the rooms as holes", () => {
    expect(Math.abs(outdoors.area - (2000 * 1000 - 2 * 400 * 400))).toBeLessThan(15000);
  });
  test("a 2 px joint gap doesn't join two areas", () => {
    // A wall joint left a hair open (2 px): still closed.
    const gapped = [seg(400, 200, 800, 200), seg(800, 200, 800, 600), seg(800, 600, 400, 600), seg(400, 600, 400, 202)];
    expect(simpleAreas({ rect, walls: gapped, Clipper })).toHaveLength(2);
  });
});

describe("plan", () => {
  test("the closed room gets nothing", () => {
    expect(plan.some(p => p.area === closed)).toBe(false);
  });
  test("outdoors: lit share", () => {
    expect(outP).toBeTruthy();
    expect(Math.abs(outP.share - (1000 * 1000 - 400 * 400) / outdoors.area)).toBeLessThan(0.01);
  });
  test("doored room: lit share", () => {
    expect(roomP).toBeTruthy();
    expect(Math.abs(roomP.share - (200 * 100) / (400 * 400))).toBeLessThan(0.01);
  });
  test("the doored room is lifted whole", () => {
    expect(roomP).toBeTruthy();
    expect(roomP.polys).toBe(doored.polys);
  });
  test("a lit sliver lifts less, but some", () => {
    const lo = simpleLift(roomP.share, 1, 1), hi = simpleLift(outP.share, 1, 1);
    expect(lo).toBeGreaterThan(0.1);
    expect(lo).toBeLessThan(hi);
    expect(hi).toBeLessThanOrEqual(SIMPLE.cap);
  });
  test("capped; none at Strength 0", () => {
    expect(simpleLift(1, 2, 2)).toBe(SIMPLE.cap);
    expect(simpleLift(1, 0, 1)).toBe(0);
  });
});

describe("lamps", () => {
  // A lamp outdoors (200 range at 1000, 800): only its circle within the area, never into the closed room next door.
  let lp;
  beforeAll(() => { lp = cellPlan(lampLit, lamp); });
  test("a lamp lifts the area it's in", () => {
    expect(lp).toHaveLength(1);
    expect(lp[0].area).toBe(outdoors);
  });
  test("the lamp's lift covers its whole area (it fades round walls by the reach map, never by a circle through them)", () => {
    expect(lp[0].polys).toBe(outdoors.polys);
  });
  test("share = lit over the area in its range", () => {
    expect(Math.abs(lp[0].share - 0.5625)).toBeLessThan(0.03);
  });
  test("a lamp inside a room lifts only that room", () => {
    // A lamp by the closed room's wall: lit inside the room only (its shape stops at the wall), so the outside gets none.
    const inLamp = { x: 780, y: 400, r: 300 };
    const inLit = geo.clip("intersection", [circlePoly(inLamp.x, inLamp.y, 300)], [[400, 200, 800, 200, 800, 600, 400, 600]], Clipper);
    const ip = cellPlan(inLit, inLamp);
    expect(ip).toHaveLength(1);
    expect(ip[0].area).toBe(closed);
  });
});

describe("mesh buffers", () => {
  // The outdoors' holes stay holes (earcut), several entries.
  const lpArea = Math.PI * 200 * 200;
  let buf;
  beforeAll(() => {
    const circlePolys = [circlePoly(1000, 800, 200)];
    buf = simpleBuffers([{ polys: outdoors.polys, lift: 0.3, tint: [1, 0.5, 0.25] }, { polys: circlePolys, lift: 0.2, tint: [1, 1, 1], fade: [1000, 800, 200] }], triangulate);
  });
  test("triangles cover the areas, holes left out", () => {
    let triArea = 0;
    for (let i = 0; i < buf.index.length; i += 3) {
      const [a, b, c] = [buf.index[i], buf.index[i + 1], buf.index[i + 2]].map(k => [buf.position[2 * k], buf.position[2 * k + 1]]);
      triArea += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
    }
    expect(Math.abs(triArea - (outdoors.area + lpArea))).toBeLessThan(2000);
  });
  test("a lamp's lift is drawn over the square round its own reach alone, with none of that left out", () => {
    // An area 2000 px square with a hole 100 px square in the lamp's reach: its own light ends 300 px out, or its fade 200 px out.
    const ring = (x, y, s) => [x, y, x + s, y, x + s, y + s, x, y + s];
    const polys = [ring(0, 0, 2000), ring(1000, 1000, 100).reverse().flatMap((v, i, all) => (i % 2 ? [] : [all[i + 1], v]))];
    const drawn = more => {
      const { index, position } = simpleBuffers([{ polys, lift: 0.3, tint: [1, 1, 1], ...more }], triangulate);
      const xs = [...position].filter((_, i) => i % 2 === 0), ys = [...position].filter((_, i) => i % 2);
      let area = 0;
      for (let i = 0; i < index.length; i += 3) {
        const [p, q, r] = [index[i], index[i + 1], index[i + 2]].map(k => [position[2 * k], position[2 * k + 1]]);
        area += Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1])) / 2;
      }
      return { area: Math.round(area), box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
    };
    expect(drawn({ cap: 0.5, own: [1000, 1000, 100, 300] })).toEqual({ area: 600 * 600 - 100 * 100, box: [700, 700, 1300, 1300] });
    expect(drawn({ fade: [1000, 1000, 200, 0.5] })).toEqual({ area: 400 * 400 - 100 * 100, box: [800, 800, 1200, 1200] });
    expect(drawn({ cap: 0.5, own: [1000, 1000, 100, 300], fade: [1100, 1000, 300, 0.5] }).box).toEqual([800, 700, 1300, 1300]);
    // A directional light's has no end.
    expect(drawn({ cap: 0.5, own: [0, 0, 0, 0] }).area).toBe(2000 * 2000 - 100 * 100);
  });
  test("one tint, lift, fade and flags per vertex", () => {
    expect(buf.tint.length / 3).toBe(buf.position.length / 2);
    expect(buf.lift.length).toBe(buf.position.length / 2);
    expect(buf.fade.length / 4).toBe(buf.lift.length);
    expect(buf.flags.length / 4).toBe(buf.lift.length);
  });
  test("the lamp fades, the area doesn't", () => {
    expect(buf.fade[buf.fade.length - 2]).toBe(200);
    expect(buf.fade[buf.fade.length - 1]).toBe(SIMPLE.fadeFrom);
    expect(buf.fade[2]).toBe(0);
  });
  test("each entry's vertex range (for easing)", () => {
    expect(buf.ranges).toHaveLength(2);
    expect(buf.ranges[0].start).toBe(0);
    expect(buf.ranges[1].start).toBe(buf.ranges[0].count);
    expect(buf.ranges[1].start + buf.ranges[1].count).toBe(buf.lift.length);
  });
});

describe("reach (0.51.2)", () => {
  // Nearness to lit ground, around walls. A wall from (300,0) down to (300,800) with a gap below: light lands left of
  // x 200 only. Just past the wall (x 350, y 100) is near in a straight line but far around the wall.
  const r2 = { x: 0, y: 0, width: 1000, height: 1000 };
  let n, nearLit, beside, round, below;
  beforeAll(() => {
    const grid = simpleGrid({ rect: r2, walls: [seg(300, 0, 300, 800)], g: 100 });
    n = nearness(grid, litCells(grid, [[0, 0, 200, 0, 200, 1000, 0, 1000]]), halving(grid, 400));
    nearLit = n.at(100, 100); beside = n.at(250, 100); round = n.at(350, 100); below = n.at(350, 900);
  });
  test("lit ground and beside it: near", () => {
    expect(nearLit).toBeGreaterThan(0.97);
    expect(beside).toBeGreaterThan(0.8);
  });
  test("past the wall: far (around it), nearer below where it ends", () => {
    expect(round).toBeLessThan(0.25);
    expect(below).toBeGreaterThan(round * 2);
  });
  test("halves every 'half'", () => {
    expect(Math.abs(n.at(700, 900) - Math.pow(0.5, 500 / 400))).toBeLessThan(0.12);
  });
});

describe("nearness maps and atlas", () => {
  // Each light's own map, cut off past maxDist; the atlas packs them as tiles.
  const r2 = { x: 0, y: 0, width: 1000, height: 1000 };
  let grid, a, b2;
  beforeAll(() => {
    grid = simpleGrid({ rect: r2, walls: [], g: 100 });
    a = nearness(grid, litCells(grid, [[0, 0, 100, 0, 100, 100, 0, 100]]), halving(grid, 200), { maxDist: 400 });
    b2 = nearness(grid, litCells(grid, [[900, 900, 1000, 900, 1000, 1000, 900, 1000]]), halving(grid, 200));
  });
  test("cut off past maxDist, not otherwise", () => {
    expect(a.at(50, 50)).toBeGreaterThan(0.9);
    expect(a.at(700, 700), "past maxDist").toBe(0);
    expect(b2.at(950, 950)).toBeGreaterThan(0.9);
    expect(b2.at(50, 50), "not cut off").toBeGreaterThan(0);
  });
  test("two tiles, stacked when a row won't fit", () => {
    const at = nearAtlas([a.data, b2.data], grid, 25);
    expect(at.cols).toBe(1);
    expect(at.w).toBe(grid.w);
    expect(at.h).toBe(2 * grid.h);
    expect(at.data[(grid.h * grid.w + 0) * 4]).toBe(b2.data[0]);
    expect(at.data[0]).toBe(a.data[0]);
  });
  test("side by side when they fit", () => {
    const wide = nearAtlas([a.data, b2.data], grid);
    expect(wide.cols).toBe(2);
    expect(wide.w).toBe(2 * grid.w);
    expect(wide.data[grid.w * 4]).toBe(b2.data[0]);
  });
});

describe("Shadow Tint (0.52.0)", () => {
  // Within a lamp's radius round walls (soft last 15%); a colour as lift and hue.
  let m;
  beforeAll(() => {
    const r2 = { x: 0, y: 0, width: 1000, height: 1000 };
    const wall = [seg(300, 0, 300, 800)];
    const ar = simpleAreas({ rect: r2, walls: wall, Clipper });
    const grid = simpleGrid({ rect: r2, walls: wall, g: 100 });
    const ids = areaCells(grid, ar);
    m = withinMap(grid, { x: 150, y: 150, r: 400 }, ids);
  });
  test("within its radius, soft at the edge", () => {
    expect(m.at(150, 150)).toBe(1);
    expect(m.at(150, 450)).toBe(1);
    expect(m.at(150, 545)).toBeLessThan(1);
    expect(m.at(150, 545)).toBeGreaterThan(0);
    expect(m.at(150, 650)).toBe(0);
  });
  test("not through a wall (just past it, 200 px away in a straight line, 1200 round it)", () => {
    expect(m.at(350, 150)).toBe(0);
  });
  test("the areas it reaches", () => {
    expect(m.areas.size).toBe(1);
  });
  test("a tint colour: its brightest channel lifts, the rest is hue; black or junk none", () => {
    const t = tintLift("#336699");
    expect(Math.abs(t.lift - 0.6)).toBeLessThan(1e-9);
    expect(Math.abs(t.tint[0] - 0.2 / 0.6)).toBeLessThan(1e-9);
    expect(t.tint[2]).toBe(1);
    expect(tintLift("#000000")).toBeNull();
    expect(tintLift("")).toBeNull();
    expect(tintLift("red")).toBeNull();
  });
});

describe("doors (0.51.2)", () => {
  // How open, from the edges lying along the doorway.
  const door = { ax: 0, ay: 0, bx: 100, by: 0 };
  test("no edge along it: open", () => {
    expect(doorOpenness(door, [])).toBe(1);
  });
  test("its own edge blocks light: shut", () => {
    expect(doorOpenness(door, [seg(0, 0, 100, 0)])).toBe(0);
  });
  test("two panels covering 60%: 40% open", () => {
    expect(Math.abs(doorOpenness(door, [seg(0, 0, 30, 0), seg(70, 1, 120, 1)]) - 0.4)).toBeLessThan(1e-9);
  });
  test("a panel swung out of the doorway: open", () => {
    expect(doorOpenness(door, [seg(0, 0, 0, 100)])).toBe(1);
  });
});

describe("door glow", () => {
  // The doored room (dark inside) gets a glow from its doorway when the outside is lifted.
  const doors = [{ id: "d", ax: 1200, ay: 450, bx: 1200, by: 350, open: 1 }];
  const liftAt = a => (a === outdoors ? { lift: 0.3, tint: [1, 0.9, 0.8] } : null);
  let gl;
  beforeAll(() => { gl = doorGlows({ areas, doors, liftAt, Clipper, g: 100 }); });
  test("open door: the room behind glows", () => {
    expect(gl).toHaveLength(1);
    expect(gl[0].area).toBe(doored);
    expect(Math.abs(gl[0].lift - 0.3 * DOOR.pass)).toBeLessThan(1e-9);
  });
  test("from the doorway's middle, reaching 3 door widths, fading from the door", () => {
    expect(gl[0].fade[2]).toBe(300);
    expect(gl[0].fade[0]).toBe(1200);
    expect(gl[0].fade[3]).toBe(0);
  });
  test("only inside the room", () => {
    expect(geo.polysArea(gl[0].polys)).toBeLessThan(doored.area);
    gl[0].polys.flat().forEach((v, i) => { if (i % 2 === 0) expect(v, `x at ${i}`).toBeGreaterThanOrEqual(1199); });
  });
  test("half open: half as much", () => {
    expect(doorGlows({ areas, doors: [{ ...doors[0], open: 0.5 }], liftAt, Clipper, g: 100 })[0].lift).toBe(0.3 * DOOR.pass * 0.5);
  });
  test("shut: nothing", () => {
    expect(doorGlows({ areas, doors: [{ ...doors[0], open: 0 }], liftAt, Clipper, g: 100 })).toHaveLength(0);
  });
});

describe("easing", () => {
  // Lifts glide to their targets in EASE_MS.
  const shown = new Map([["a", { cur: 0, target: 0.4, span: 0.4 }], ["b", { cur: 0.4, target: 0, span: -0.4 }]]);
  test("half way after half the time", () => {
    easeLifts(shown, 150);
    expect(Math.abs(shown.get("a").cur - 0.2)).toBeLessThan(1e-9);
    expect(Math.abs(shown.get("b").cur - 0.2)).toBeLessThan(1e-9);
  });
  test("there, then still", () => {
    easeLifts(shown, 200);
    expect(shown.get("a").cur).toBe(0.4);
    expect(shown.get("b").cur).toBe(0);
    expect(easeLifts(shown, 16)).toBeFalsy();
  });

  // What a viewer sees of a lift, as SIMPLE_SEE_FRAG works it out with nothing else fading it.
  const seenOf = s => Math.min(1, s.cur * SEE_GAIN) * s.seen;
  const FRAME = 1000 / 60;
  const play = s => {
    const steps = [seenOf(s)];
    while (easeLifts(new Map([["a", s]]), FRAME)) steps.push(seenOf(s));
    return steps;
  };
  const biggestStep = steps => Math.max(...steps.slice(1).map((v, i) => Math.abs(v - steps[i])));

  test.each([0.05, 0.2, 0.667])("a lift of %s leaves sight evenly, with no pop on its last frames", lift => {
    const s = { cur: lift, seen: 1 };
    aimLift(s, 0);
    const steps = play(s);
    expect(steps.at(-1)).toBe(0);
    expect(biggestStep(steps)).toBeLessThan(2 * FRAME / EASE_MS);
  });
  test("a new lift comes into sight evenly and ends fully seen", () => {
    const s = { cur: 0, seen: 0 };
    aimLift(s, 0.2);
    const steps = play(s);
    expect(steps.at(-1)).toBe(1);
    expect(biggestStep(steps)).toBeLessThan(2 * FRAME / EASE_MS);
  });
  test("a lift that only changes stays fully seen", () => {
    const s = { cur: 0.4, seen: 1 };
    aimLift(s, 0.1);
    expect(Math.min(...play(s))).toBe(1);
  });
  test("a lift brought back half way out is fully seen again", () => {
    const s = { cur: 0.2, seen: 1 };
    aimLift(s, 0);
    easeLifts(new Map([["a", s]]), EASE_MS / 2);
    aimLift(s, 0.2);
    expect(play(s).at(-1)).toBe(1);
  });
  test("switched on or off: there in SWITCH_MS, and a mere change still takes EASE_MS", () => {
    const on = { cur: 0, seen: 0 }, off = { cur: 0.2, seen: 1 }, change = { cur: 0.4, seen: 1 };
    aimLift(on, 0.2, false, true); aimLift(off, 0, false, true); aimLift(change, 0.2, false, true);
    easeLifts(new Map([["on", on], ["off", off], ["change", change]]), SWITCH_MS);
    expect([on.cur, on.seen, off.cur, off.seen]).toEqual([0.2, 1, 0, 0]);
    expect(change.cur).toBeCloseTo(0.4 - 0.2 * SWITCH_MS / EASE_MS);
  });
  test("planning again with the same target doesn't draw the change out", () => {
    const s = { cur: 0, seen: 0 }, shown = new Map([["a", s]]);
    for (let i = 0; i < 3; i++) { aimLift(s, 0.3); easeLifts(shown, EASE_MS / 3 + 1); }
    expect([s.cur, s.seen]).toEqual([0.3, 1]);
  });
  test("at once: no glide", () => {
    const s = { cur: 0.2, seen: 1 };
    aimLift(s, 0, true);
    expect([s.cur, s.seen]).toEqual([0, 0]);
    expect(easeLifts(new Map([["a", s]]), 16)).toBe(false);
  });
});

describe("big scene", () => {
  // 3000 walls in a grid of small rooms with doorways.
  const bigRect = { x: 0, y: 0, width: 2800, height: 2800 };
  const N = 25, S = 100;
  const big = [];
  let bigAreas, areaMs, nearMs, t;
  beforeAll(() => {
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x0 = 100 + i * S, y0 = 100 + j * S;
      big.push(seg(x0, y0, x0 + S, y0), seg(x0, y0, x0, y0 + 40), seg(x0, y0 + 60, x0, y0 + S), seg(x0, y0 + 40, x0, y0 + 60));
      if (big.length >= 3000) break;
    }
    let t0 = performance.now();
    bigAreas = simpleAreas({ rect: bigRect, walls: big, Clipper });
    areaMs = performance.now() - t0;
    t0 = performance.now();
    const bigGrid = simpleGrid({ rect: bigRect, walls: big, g: 100 });
    nearness(bigGrid, litCells(bigGrid, [[0, 0, 2800, 0, 2800, 1400, 0, 1400]]), halving(bigGrid, 400));
    nearMs = performance.now() - t0;

    t = {}; let t1 = performance.now();
    const bigGridC = simpleGrid({ rect: bigRect, walls: big, g: 100 });
    const bigIds = areaCells(bigGridC, bigAreas);
    t.grid = performance.now() - t1;
    const lights = [[[0, 0, 2800, 0, 2800, 1400, 0, 1400]], [circlePoly(700, 700, 500)], [circlePoly(2100, 2100, 600)]];
    const entries = [];
    t1 = performance.now();
    for (const [k, l] of lights.entries()) {
      const litC = litCells(bigGridC, l);
      nearness(bigGridC, litC, halving(bigGridC, 400), { areas: bigIds, maxDist: 3200 });
      for (const p of planByCells({ grid: bigGridC, ids: bigIds, areas: bigAreas, litC })) entries.push({ polys: p.polys, lift: 0.2, tint: [1, 1, 1], near: 1, tile: k });
    }
    t.lights = performance.now() - t1;
    t1 = performance.now(); simpleBuffers(entries, triangulate); t.firstBuild = performance.now() - t1;
    t1 = performance.now(); simpleBuffers(entries, triangulate); t.nextBuild = performance.now() - t1;
  });
  test("big scene: reach worked out quickly", () => {
    expect(nearMs).toBeLessThan(1500);
  });
  // 0.51.9: planning by grid cells. A whole update for
  // three lights over the big scene (areas once, then per light: lit cells, reach map, plan; triangles once) quickly.
  test("big scene: three lights planned and built well under a second (triangles kept)", () => {
    expect(t.lights).toBeLessThan(300);
    expect(t.nextBuild).toBeLessThan(200);
  });
  test("big scene: rooms found", () => {
    expect(bigAreas.length).toBeGreaterThan(500);
  });
  test("big scene: worked out in seconds at most", () => {
    expect(areaMs).toBeLessThan(3000);
  });
});

describe("0.52.1: a lamp's Shadow Tint is round", () => {
  // Round where the lamp sees (straight-line distance), not an octagon.
  test("shadow tint round where the lamp sees", () => {
    const rect = { x: 0, y: 0, width: 4000, height: 4000 };
    const grid = simpleGrid({ rect, walls: [], g: 100 });
    const ids = new Uint16Array(grid.w * grid.h).fill(1);
    const m = withinMap(grid, { x: 2000, y: 2000, r: 1000 }, ids, { litC: litCells(grid, [[0, 0, 4000, 0, 4000, 4000, 0, 4000]]) });
    const at = (dx, dy) => m.data[(Math.floor((2000 + dy) / grid.cell) * grid.w + Math.floor((2000 + dx) / grid.cell)) * 4];
    const edge = a => { for (let d = 0; d < 1500; d += 10) if (at(Math.cos(a) * d, Math.sin(a) * d) < 128) return d; };
    const es = [0, 0.39, 0.785, 1.18].map(edge);
    expect(Math.max(...es) - Math.min(...es)).toBeLessThanOrEqual(60);
  });
});

describe("0.52.2: a spotlight's tint only in its pool", () => {
  // Mask: the edge fades over at least 2 cells.
  const rect = { x: 0, y: 0, width: 4000, height: 4000 };
  let grid, ids;
  beforeAll(() => {
    grid = simpleGrid({ rect, walls: [], g: 100 });
    ids = new Uint16Array(grid.w * grid.h).fill(1);
  });
  test("spotlight tint: only in the pool", () => {
    const mask = new Float32Array(grid.w * grid.h);
    for (let q = 0; q < mask.length; q++) mask[q] = (q % grid.w) * grid.cell > 2000 ? 1 : 0;
    const m = withinMap(grid, { x: 2000, y: 2000, r: 1000 }, ids, { mask });
    const at = (x, y) => m.data[(Math.floor(y / grid.cell) * grid.w + Math.floor(x / grid.cell)) * 4];
    expect(at(1500, 2000), "outside the pool").toBe(0);
    expect(at(2500, 2000), "in the pool").toBe(255);
  });
  test("a small lamp's tint fades over cells, not one step", () => {
    const small = withinMap(grid, { x: 2000, y: 2000, r: 200 }, ids);
    const vals = [0, 50, 100, 150, 200].map(d => small.data[(Math.floor(2000 / grid.cell) * grid.w + Math.floor((2000 + d) / grid.cell)) * 4]);
    expect(vals.filter(v => v > 0 && v < 255).length).toBeGreaterThanOrEqual(1);
    expect(vals[0]).toBe(255);
  });
});

describe("0.52.5: what tokens see reaches back out to the walls", () => {
  // A room cut at a wall along x = 500 (areas stop cutWidth / 2 short of it), with a pillar: grown by SEE_GROW, its
  // edge passes the wall line by half a pixel; the pillar's hole shrinks.
  test("seeing reaches the wall, the pillar still a hole, cached", () => {
    const C = Clipper;
    const rect = { x: 0, y: 0, width: 1000, height: 600 };
    const pillar = [[300, 250, 340, 250], [340, 250, 340, 290], [340, 290, 300, 290], [300, 290, 300, 250]].map(([ax, ay, bx, by]) => ({ ax, ay, bx, by }));
    const areas = simpleAreas({ rect, walls: [{ ax: 500, ay: 0, bx: 500, by: 600 }, ...pillar], Clipper: C });
    const left = areas.reduce((m, a) => (a.area > m.area && a.outer.every((v, i) => i % 2 || v < 600) ? a : m), { area: 0 });
    const xs = polys => { let mx = -Infinity; for (const p of polys) for (let i = 0; i < p.length; i += 2) if (p[i] < 900) mx = Math.max(mx, p[i]); return mx; };
    const grown = grownPolys(left.polys, SEE_GROW, C);
    const holeArea = polys => geo.pieces(polys).reduce((a, p) => a + p.holes.reduce((b, h) => b + Math.abs(polygonArea(h)), 0), 0);
    expect(xs(left.polys), "cut edge").toBeLessThan(499.5);
    expect(Math.abs(xs(grown) - 500.5), "grown edge").toBeLessThan(0.05);
    expect(holeArea(grown)).toBeLessThan(holeArea(left.polys));
    expect(holeArea(grown)).toBeGreaterThan(0);
    expect(grownPolys(left.polys, SEE_GROW, C), "cached").toBe(grown);
  });
});

describe("Strength and Spread curves (0.53.5)", () => {
  test("Strength: 0 to 1 on s squared, flat past 1", () => {
    const [zero, tenth, third, half, one, two] = [0, 0.1, 0.3, 0.5, 1, 2].map(strengthCurve);
    expect(zero).toBe(0);
    expect(one).toBeCloseTo(SIMPLE.strengthMax, 9);
    expect(two).toBe(one);
    expect(third / one).toBeCloseTo(0.09, 9);
    expect(tenth).toBeLessThan(third);
    expect(third).toBeLessThan(half);
  });
  test("Spread: from its minimum to its maximum, the default a quarter of the way", () => {
    expect(spreadCurve(0)).toBeCloseTo(SIMPLE.spreadMin, 9);
    expect(spreadCurve(1)).toBeCloseTo(SIMPLE.spreadMax, 9);
    expect(spreadCurve(DEFAULT_SPREAD)).toBeCloseTo(SIMPLE.spreadMin + 0.25 * (SIMPLE.spreadMax - SIMPLE.spreadMin), 9);
  });
});

// Open ground is one area, so a directional light lifts the shade of a free-standing wall from the lit ground
// round it. The Rooms method needed its own Outdoor bounce setting for this.
describe("outdoors", () => {
  const open = { x: 0, y: 0, width: 2000, height: 1000 };
  const wall = { ...seg(900, 300, 1100, 300), bottom: 0, top: 10 };
  let ground, lit, lifts, near;
  beforeAll(() => {
    ground = simpleAreas({ rect: open, walls: [wall], Clipper });
    lit = geo.directionalLitArea({ rect: open, toLight: -90, altitude: 45, floor: 0, pxPerUnit: 20, segments: [wall], parallelLit: parallelLitPolygon, Clipper });
    const grid = simpleGrid({ rect: open, walls: [wall], g: 100 });
    const ids = areaCells(grid, ground), litC = litCells(grid, lit);
    lifts = planByCells({ grid, ids, areas: ground, litC }).map(p => simpleLift(p.share, strengthCurve(0.5), 1));
    near = nearness(grid, litC, halving(grid, REACH.half * 100 * spreadCurve(DEFAULT_SPREAD)), { areas: ids });
  });
  test("the wall's shadow lies in the same area as the lit ground", () => {
    expect(ground).toHaveLength(1);
    expect(geo.pointInPolygons(lit, 1000, 400)).toBe(false);
    expect(geo.pointInPolygons(lit, 1000, 700)).toBe(true);
  });
  test("that area is lifted", () => {
    expect(lifts).toHaveLength(1);
    expect(lifts[0]).toBeGreaterThan(0.05);
  });
  test("the lift reaches into the shadow from its edges", () => {
    expect(near.at(1000, 475)).toBeGreaterThan(near.at(1000, 375));
    expect(near.at(1000, 375)).toBeGreaterThan(0);
  });
});

describe("cells inside polygons", () => {
  // Every edge tried on every row: what eachCellInside must agree with.
  const everyRow = (grid, polys) => {
    const { rect: r, cell, w, h } = grid, out = new Uint8Array(w * h);
    const edges = polys.flatMap(p => p.flatMap((_, i) => (i % 2 ? [] : [[p[i], p[i + 1], p[(i + 2) % p.length], p[(i + 3) % p.length]]])));
    for (let j = 0; j < h; j++) {
      const y = r.y + (j + 0.5) * cell;
      const xs = edges.filter(([, ay, , by]) => (ay > y) !== (by > y)).map(([ax, ay, bx, by]) => ax + (y - ay) / (by - ay) * (bx - ax)).sort((a, b) => a - b);
      for (let i = 0; i < w; i++) {
        const x = r.x + (i + 0.5) * cell;
        for (let k = 0; k + 1 < xs.length; k += 2) if (x >= xs[k] && x <= xs[k + 1]) out[j * w + i] = 1;
      }
    }
    return out;
  };
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  test("filing edges by row lights the same cells as trying every edge on every row", () => {
    const grid = simpleGrid({ rect: { x: -130, y: 70, width: 2000, height: 1000 }, walls: [], g: 100 });
    for (let n = 0; n < 40; n++) {
      const polys = Array.from({ length: 6 }, () => Array.from({ length: 14 }, (_, i) => (i % 2 ? rnd() * 1300 - 50 : rnd() * 2400 - 300)));
      // Corners on a row's own line, and edges along it.
      polys.push([0, 95, 400, 95, 400, 295, 0, 295]);
      expect(litCells(grid, polys)).toEqual(everyRow(grid, polys));
    }
  });
});
