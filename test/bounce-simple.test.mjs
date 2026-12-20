// Node checks for scripts/bounce-simple.js (Bounce's Simple method). Run: node test/bounce-simple.test.mjs
import { createRequire } from "node:module";
import { simpleAreas, simplePlan, simpleLift, simpleBuffers, circlePoly, SIMPLE, simpleGrid, nearness, nearAtlas, planByCells, litCells, areaCells, withinMap, tintLift, doorOpenness, doorGlows, easeLifts, areaAt, DOOR, grownPolys, SEE_GROW, strengthCurve, spreadCurve, DEFAULT_SPREAD } from "../scripts/bounce-simple.js";
import * as geo from "../scripts/bounce-geometry.js";

const require = createRequire(import.meta.url);
const Clipper = require("clipper-lib");
const earcut = require("earcut");
const triangulate = typeof earcut === "function" ? earcut : earcut.default;

let fails = 0, passes = 0;
const check = (ok, msg) => { if (ok) passes++; else { fails++; console.log("FAIL", msg); } };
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
const areas = simpleAreas({ rect, walls, Clipper });
check(areas.length === 3, `three areas (outdoors, two rooms): ${areas.length}`);
const at = (x, y) => areas.find(a => geo.pointInPolygons(a.polys, x, y));
const outdoors = at(100, 100), closed = at(600, 400), doored = at(1400, 400);
check(outdoors && closed && doored && new Set([outdoors, closed, doored]).size === 3, "each place in its own area");
check(Math.abs(outdoors.area - (2000 * 1000 - 2 * 400 * 400)) < 15000, `outdoors has the rooms as holes: ${Math.round(outdoors.area)}`);

// A wall joint left a hair open (2 px): still closed.
const gapped = [seg(400, 200, 800, 200), seg(800, 200, 800, 600), seg(800, 600, 400, 600), seg(400, 600, 400, 202)];
check(simpleAreas({ rect, walls: gapped, Clipper }).length === 2, "a 2 px joint gap doesn't join two areas");

// A directional light landing on the open ground's left half and, through the doorway, a strip of the doored room.
// (A real light's lit area already stops at walls: none inside the closed room.)
const lit = [...geo.clip("difference", [[0, 0, 1000, 0, 1000, 1000, 0, 1000]], [[400, 200, 800, 200, 800, 600, 400, 600]], Clipper), [1200, 350, 1400, 350, 1400, 450, 1200, 450]];
const plan = simplePlan({ areas, lit, walls, Clipper });
const outP = plan.find(p => p.area === outdoors), roomP = plan.find(p => p.area === doored);
check(!plan.some(p => p.area === closed), "the closed room gets nothing");
check(outP && Math.abs(outP.share - (1000 * 1000 - 400 * 400) / outdoors.area) < 0.01, `outdoors: lit share ${outP?.share?.toFixed(3)}`);
check(roomP && Math.abs(roomP.share - (200 * 100) / (400 * 400)) < 0.01, `doored room: lit share ${roomP?.share?.toFixed(3)}`);
check(roomP && roomP.polys === doored.polys, "the doored room is lifted whole");
const lo = simpleLift(roomP.share, 1, 1), hi = simpleLift(outP.share, 1, 1);
check(lo > 0.1 && lo < hi && hi <= SIMPLE.cap, `a lit sliver lifts less, but some: ${lo.toFixed(3)} < ${hi.toFixed(3)}`);
check(simpleLift(1, 2, 2) === SIMPLE.cap && simpleLift(1, 0, 1) === 0, "capped; none at Strength 0");

// A lamp outdoors (200 range at 1000, 800): only its circle within the area, never into the closed room next door.
const lamp = { x: 1000, y: 800, r: 200 };
const lampLit = [circlePoly(lamp.x, lamp.y, 150)];
const lp = simplePlan({ areas, lit: lampLit, walls, Clipper, circle: lamp });
check(lp.length === 1 && lp[0].area === outdoors, "a lamp lifts the area it's in");
const lpArea = Math.PI * 200 * 200;
check(lp[0].polys === outdoors.polys, "the lamp's lift covers its whole area (it fades round walls by the reach map, never by a circle through them)");
check(Math.abs(lp[0].share - 0.5625) < 0.03, `share = lit over the area in its range: ${lp[0].share.toFixed(3)}`);
// A lamp by the closed room's wall: lit inside the room only (its shape stops at the wall), so the outside gets none.
const inLamp = { x: 780, y: 400, r: 300 };
const inLit = geo.clip("intersection", [circlePoly(inLamp.x, inLamp.y, 300)], [[400, 200, 800, 200, 800, 600, 400, 600]], Clipper);
const ip = simplePlan({ areas, lit: inLit, walls, Clipper, circle: inLamp });
check(ip.length === 1 && ip[0].area === closed, "a lamp inside a room lifts only that room");

// Mesh buffers: the outdoors' holes stay holes (earcut), several entries.
const circlePolys = [circlePoly(1000, 800, 200)];
const buf = simpleBuffers([{ polys: outdoors.polys, lift: 0.3, tint: [1, 0.5, 0.25] }, { polys: circlePolys, lift: 0.2, tint: [1, 1, 1], fade: [1000, 800, 200] }], triangulate);
let triArea = 0;
for (let i = 0; i < buf.index.length; i += 3) {
  const [a, b, c] = [buf.index[i], buf.index[i + 1], buf.index[i + 2]].map(k => [buf.position[2 * k], buf.position[2 * k + 1]]);
  triArea += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
}
check(Math.abs(triArea - (outdoors.area + lpArea)) < 2000, `triangles cover the areas, holes left out: ${Math.round(triArea)}`);
check(buf.tint.length / 3 === buf.position.length / 2 && buf.lift.length === buf.position.length / 2 && buf.fade.length / 4 === buf.lift.length && buf.flags.length / 4 === buf.lift.length, "one tint, lift, fade and flags per vertex");
check(buf.fade[buf.fade.length - 2] === 200 && buf.fade[buf.fade.length - 1] === SIMPLE.fadeFrom && buf.fade[2] === 0, "the lamp fades, the area doesn't");
check(buf.ranges.length === 2 && buf.ranges[0].start === 0 && buf.ranges[1].start === buf.ranges[0].count && buf.ranges[1].start + buf.ranges[1].count === buf.lift.length, "each entry's vertex range (for easing)");

// Reach (0.51.2): nearness to lit ground, around walls. A wall from (300,0) down to (300,800) with a gap below: light
// lands left of x 200 only. Just past the wall (x 350, y 100) is near in a straight line but far around the wall.
{
  const r2 = { x: 0, y: 0, width: 1000, height: 1000 };
  const grid = simpleGrid({ rect: r2, walls: [seg(300, 0, 300, 800)], g: 100 });
  const n = nearness(grid, [[0, 0, 200, 0, 200, 1000, 0, 1000]], 400);
  const lit = n.at(100, 100), beside = n.at(250, 100), round = n.at(350, 100), below = n.at(350, 900);
  check(lit > 0.97 && beside > 0.8, `lit ground and beside it: near (${lit.toFixed(2)}, ${beside.toFixed(2)})`);
  check(round < 0.25 && below > round * 2, `past the wall: far (around it, ${round.toFixed(2)}), nearer below where it ends (${below.toFixed(2)})`);
  check(Math.abs(n.at(700, 900) - Math.pow(0.5, 500 / 400)) < 0.12, `halves every 'half' (${n.at(700, 900).toFixed(2)})`);
}

// Each light's own map, cut off past maxDist; the atlas packs them as tiles.
{
  const r2 = { x: 0, y: 0, width: 1000, height: 1000 };
  const grid = simpleGrid({ rect: r2, walls: [], g: 100 });
  const a = nearness(grid, [[0, 0, 100, 0, 100, 100, 0, 100]], 200, null, 400), b2 = nearness(grid, [[900, 900, 1000, 900, 1000, 1000, 900, 1000]], 200);
  check(a.at(50, 50) > 0.9 && a.at(700, 700) === 0 && b2.at(950, 950) > 0.9 && b2.at(50, 50) > 0, `cut off past maxDist (${a.at(700, 700)}), not otherwise (${b2.at(50, 50).toFixed(3)})`);
  const at = nearAtlas([a.data, b2.data], grid, 25);
  check(at.cols === 1 && at.w === grid.w && at.h === 2 * grid.h && at.data[(grid.h * grid.w + 0) * 4] === b2.data[0] && at.data[0] === a.data[0], `two tiles, stacked when a row won't fit (${at.w}x${at.h}, ${at.cols} per row)`);
  const wide = nearAtlas([a.data, b2.data], grid);
  check(wide.cols === 2 && wide.w === 2 * grid.w && wide.data[grid.w * 4] === b2.data[0], "side by side when they fit");
}

// Shadow Tint (0.52.0): within a lamp's radius round walls (soft last 15%); a colour as lift and hue.
{
  const r2 = { x: 0, y: 0, width: 1000, height: 1000 };
  const wall = [seg(300, 0, 300, 800)];
  const ar = simpleAreas({ rect: r2, walls: wall, Clipper });
  const grid = simpleGrid({ rect: r2, walls: wall, g: 100 });
  const ids = areaCells(grid, ar);
  const m = withinMap(grid, 150, 150, 400, ids);
  check(m.at(150, 150) === 1 && m.at(150, 450) === 1 && m.at(150, 545) < 1 && m.at(150, 545) > 0 && m.at(150, 650) === 0, `within its radius, soft at the edge (${[m.at(150, 450), m.at(150, 545), m.at(150, 650)].map(v => v.toFixed(2))})`);
  check(m.at(350, 150) === 0, "not through a wall (just past it, 200 px away in a straight line, 1200 round it)");
  check(m.areas.size === 1, "the areas it reaches");
  const t = tintLift("#336699");
  check(Math.abs(t.lift - 0.6) < 1e-9 && Math.abs(t.tint[0] - 0.2 / 0.6) < 1e-9 && t.tint[2] === 1 && tintLift("#000000") === null && tintLift("") === null && tintLift("red") === null, "a tint colour: its brightest channel lifts, the rest is hue; black or junk none");
}

// Doors (0.51.2): how open, from the edges lying along the doorway.
{
  const door = { ax: 0, ay: 0, bx: 100, by: 0 };
  check(doorOpenness(door, []) === 1, "no edge along it: open");
  check(doorOpenness(door, [seg(0, 0, 100, 0)]) === 0, "its own edge blocks light: shut");
  check(Math.abs(doorOpenness(door, [seg(0, 0, 30, 0), seg(70, 1, 120, 1)]) - 0.4) < 1e-9, "two panels covering 60%: 40% open");
  check(doorOpenness(door, [seg(0, 0, 0, 100)]) === 1, "a panel swung out of the doorway: open");
}
// A door glow: the doored room (dark inside) gets a glow from its doorway when the outside is lifted.
{
  const doors = [{ id: "d", ax: 1200, ay: 450, bx: 1200, by: 350, open: 1 }];
  const liftAt = a => (a === outdoors ? { lift: 0.3, tint: [1, 0.9, 0.8] } : null);
  const gl = doorGlows({ areas, doors, liftAt, Clipper, g: 100 });
  check(gl.length === 1 && gl[0].area === doored && Math.abs(gl[0].lift - 0.3 * DOOR.pass) < 1e-9, `open door: the room behind glows (${gl.map(x => x.lift.toFixed(2))})`);
  check(gl[0].fade[2] === 300 && gl[0].fade[0] === 1200 && gl[0].fade[3] === 0, "from the doorway's middle, reaching 3 door widths, fading from the door");
  check(geo.polysArea(gl[0].polys) < doored.area && gl[0].polys.flat().every((v, i) => i % 2 ? true : v >= 1199), "only inside the room");
  check(doorGlows({ areas, doors: [{ ...doors[0], open: 0.5 }], liftAt, Clipper, g: 100 })[0].lift === 0.3 * DOOR.pass * 0.5, "half open: half as much");
  check(doorGlows({ areas, doors: [{ ...doors[0], open: 0 }], liftAt, Clipper, g: 100 }).length === 0, "shut: nothing");
}
// Easing: lifts glide to their targets in EASE_MS.
{
  const shown = new Map([["a", { cur: 0, target: 0.4, span: 0.4 }], ["b", { cur: 0.4, target: 0, span: -0.4 }]]);
  easeLifts(shown, 150);
  check(Math.abs(shown.get("a").cur - 0.2) < 1e-9 && Math.abs(shown.get("b").cur - 0.2) < 1e-9, "half way after half the time");
  easeLifts(shown, 200);
  check(shown.get("a").cur === 0.4 && shown.get("b").cur === 0 && !easeLifts(shown, 16), "there, then still");
}

// Speed: a big scene (3000 walls in a grid of small rooms with doorways).
const big = [], N = 25, S = 100;
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const x0 = 100 + i * S, y0 = 100 + j * S;
  big.push(seg(x0, y0, x0 + S, y0), seg(x0, y0, x0, y0 + 40), seg(x0, y0 + 60, x0, y0 + S), seg(x0, y0 + 40, x0, y0 + 60));
  if (big.length >= 3000) break;
}
const bigRect = { x: 0, y: 0, width: 2800, height: 2800 };
let t0 = performance.now();
const bigAreas = simpleAreas({ rect: bigRect, walls: big, Clipper });
const areaMs = performance.now() - t0;
t0 = performance.now();
const bigPlan = simplePlan({ areas: bigAreas, lit: [[0, 0, 2800, 0, 2800, 1400, 0, 1400]], walls: big, Clipper });
const planMs = performance.now() - t0;
t0 = performance.now();
const bigGrid = simpleGrid({ rect: bigRect, walls: big, g: 100 });
const bigNear = nearness(bigGrid, [[0, 0, 2800, 0, 2800, 1400, 0, 1400]], 400);
const nearMs = performance.now() - t0;
console.log(`big reach: ${bigGrid.w}x${bigGrid.h} cells in ${nearMs.toFixed(0)} ms (${bigNear.at(1400, 2700).toFixed(2)} at the far side)`);
check(nearMs < 1500, "big scene: reach worked out quickly");
// 0.51.9: planning by grid cells. The same shares as the exact plan (within a cell's worth), and a whole update for
// three lights over the big scene (areas once, then per light: lit cells, reach map, plan; triangles once) quickly.
{
  const grid = simpleGrid({ rect, walls, g: 50 });
  const ids = areaCells(grid, areas);
  const byCells = planByCells({ grid, ids, areas, litC: litCells(grid, lit) });
  const exact = simplePlan({ areas, lit, walls, Clipper });
  const same = exact.every(p => { const q = byCells.find(x => x.area === p.area); return q && Math.abs(q.share - p.share) < 0.05; }) && byCells.length === exact.length;
  check(same, `cell plan matches the exact one (${exact.map(p => p.share.toFixed(3))} vs ${byCells.map(p => p.share.toFixed(3))})`);
  const lampC = planByCells({ grid, ids, areas, litC: litCells(grid, lampLit), circle: lamp });
  check(lampC.length === 1 && lampC[0].area === outdoors && Math.abs(lampC[0].share - 0.5625) < 0.06, `a lamp's share by cells, within its range (${lampC[0]?.share.toFixed(3)})`);
}
{
  const t = {}; let t1 = performance.now();
  const bigGridC = simpleGrid({ rect: bigRect, walls: big, g: 100 });
  const bigIds = areaCells(bigGridC, bigAreas);
  t.grid = performance.now() - t1;
  const lights = [[[0, 0, 2800, 0, 2800, 1400, 0, 1400]], [circlePoly(700, 700, 500)], [circlePoly(2100, 2100, 600)]];
  const entries = [];
  t1 = performance.now();
  for (const [k, l] of lights.entries()) {
    const litC = litCells(bigGridC, l);
    nearness(bigGridC, null, 400, bigIds, 3200, litC);
    for (const p of planByCells({ grid: bigGridC, ids: bigIds, areas: bigAreas, litC })) entries.push({ polys: p.polys, lift: 0.2, tint: [1, 1, 1], near: 1, tile: k });
  }
  t.lights = performance.now() - t1;
  t1 = performance.now(); simpleBuffers(entries, triangulate); t.firstBuild = performance.now() - t1;
  t1 = performance.now(); simpleBuffers(entries, triangulate); t.nextBuild = performance.now() - t1;
  console.log(`big update: ${JSON.stringify(Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Math.round(v)])))} ms, ${entries.length} lifts`);
  check(t.lights < 300 && t.nextBuild < 200, "big scene: three lights planned and built well under a second (triangles kept)");
}
console.log(`big: ${big.length} walls, ${bigAreas.length} areas in ${areaMs.toFixed(0)} ms; a light over half of them in ${planMs.toFixed(0)} ms (${bigPlan.length} lifted)`);
check(bigAreas.length > 500, `big scene: rooms found (${bigAreas.length})`);
check(areaMs < 3000 && planMs < 3000, "big scene: worked out in seconds at most");

// 0.52.1: a lamp's Shadow Tint is round where the lamp sees (straight-line distance), not an octagon.
{
  const rect = { x: 0, y: 0, width: 4000, height: 4000 };
  const grid = simpleGrid({ rect, walls: [], g: 100 });
  const ids = new Uint16Array(grid.w * grid.h).fill(1);
  const m = withinMap(grid, 2000, 2000, 1000, ids, litCells(grid, [[0, 0, 4000, 0, 4000, 4000, 0, 4000]]));
  const at = (dx, dy) => m.data[(Math.floor((2000 + dy) / grid.cell) * grid.w + Math.floor((2000 + dx) / grid.cell)) * 4];
  const edge = a => { for (let d = 0; d < 1500; d += 10) if (at(Math.cos(a) * d, Math.sin(a) * d) < 128) return d; };
  const es = [0, 0.39, 0.785, 1.18].map(edge);
  check(Math.max(...es) - Math.min(...es) <= 60, `shadow tint round where the lamp sees (edge ${es.join(", ")})`);
}

// 0.52.2: a spotlight's tint only in its pool (mask); the edge fades over at least 2 cells.
{
  const rect = { x: 0, y: 0, width: 4000, height: 4000 };
  const grid = simpleGrid({ rect, walls: [], g: 100 });
  const ids = new Uint16Array(grid.w * grid.h).fill(1);
  const mask = new Float32Array(grid.w * grid.h);
  for (let q = 0; q < mask.length; q++) mask[q] = (q % grid.w) * grid.cell > 2000 ? 1 : 0;
  const m = withinMap(grid, 2000, 2000, 1000, ids, null, mask);
  const at = (x, y) => m.data[(Math.floor(y / grid.cell) * grid.w + Math.floor(x / grid.cell)) * 4];
  check(at(1500, 2000) === 0 && at(2500, 2000) === 255, `spotlight tint: only in the pool (${at(1500, 2000)}, ${at(2500, 2000)})`);
  const small = withinMap(grid, 2000, 2000, 200, ids);
  const vals = [0, 50, 100, 150, 200].map(d => small.data[(Math.floor(2000 / grid.cell) * grid.w + Math.floor((2000 + d) / grid.cell)) * 4]);
  check(vals.filter(v => v > 0 && v < 255).length >= 1 && vals[0] === 255, `a small lamp's tint fades over cells, not one step (${vals})`);
}

// 0.52.5: what tokens see reaches back out to the walls. A room cut at a wall along x = 500 (areas stop cutWidth / 2
// short of it), with a pillar: grown by SEE_GROW, its edge passes the wall line by half a pixel; the pillar's hole shrinks.
{
  const C = Clipper;
  const rect = { x: 0, y: 0, width: 1000, height: 600 };
  const pillar = [[300, 250, 340, 250], [340, 250, 340, 290], [340, 290, 300, 290], [300, 290, 300, 250]].map(([ax, ay, bx, by]) => ({ ax, ay, bx, by }));
  const areas = simpleAreas({ rect, walls: [{ ax: 500, ay: 0, bx: 500, by: 600 }, ...pillar], Clipper: C });
  const left = areas.reduce((m, a) => (a.area > m.area && a.outer.every((v, i) => i % 2 || v < 600) ? a : m), { area: 0 });
  const xs = polys => { let mx = -Infinity; for (const p of polys) for (let i = 0; i < p.length; i += 2) if (p[i] < 900) mx = Math.max(mx, p[i]); return mx; };
  const grown = grownPolys(left.polys, SEE_GROW, C);
  const holeArea = polys => geo.pieces(polys).reduce((a, p) => a + p.holes.reduce((b, h) => b + Math.abs(geo.polygonArea(h)), 0), 0);
  check(xs(left.polys) < 499.5 && Math.abs(xs(grown) - 500.5) < 0.05 && holeArea(grown) < holeArea(left.polys) && holeArea(grown) > 0 && grownPolys(left.polys, SEE_GROW, C) === grown,
    `seeing reaches the wall: cut edge ${xs(left.polys)} → ${xs(grown)}, the pillar still a hole (${holeArea(left.polys).toFixed(0)} → ${holeArea(grown).toFixed(0)}), cached`);
}
// 0.53.5: Strength and Spread 0–1 on a curve (s²), so the subtle end gets most of the slider.
{
  const sc = [0, 0.1, 0.3, 0.5, 1, 2].map(strengthCurve), pc = [0, 0.3, DEFAULT_SPREAD, 1].map(spreadCurve);
  check(sc[0] === 0 && Math.abs(sc[4] - SIMPLE.strengthMax) < 1e-9 && sc[5] === sc[4] && Math.abs(sc[2] / sc[4] - 0.09) < 1e-9 && sc[1] < sc[2] && sc[2] < sc[3]
    && Math.abs(pc[0] - SIMPLE.spreadMin) < 1e-9 && Math.abs(pc[3] - SIMPLE.spreadMax) < 1e-9 && Math.abs(pc[2] - (SIMPLE.spreadMin + 0.25 * (SIMPLE.spreadMax - SIMPLE.spreadMin))) < 1e-9,
    `Strength and Spread on their curves: 0–1, s² (0.3 is 9% of 1), past 1 the same, Spread from a little over a reach cell (no blobs) (${sc.map(v => v.toFixed(3))} / ${pc.map(v => v.toFixed(3))})`);
}
// 0.53.5: a lamp's short-wall shadows aren't lit ground for its bounce (bounce.js unlitShadows).
{
  const { unlitShadows } = await import("../scripts/bounce.js").catch(() => ({}));
  if (unlitShadows) {
    const grid = { rect: { x: 0, y: 0 }, cell: 50, w: 4, h: 4 }, litC = new Uint8Array(16).fill(1);
    const n = unlitShadows(grid, litC, (x, y) => y > 100 && x < 100);
    check(n === 4 && litC[8] === 0 && litC[9] === 0 && litC[12] === 0 && litC[13] === 0 && litC[10] === 1 && litC[0] === 1 && unlitShadows(grid, litC, null) === 0,
      "a lamp's short-wall shadows taken out of the ground its bounce lands on (none without a test)");
  } else check(true, "bounce.js not importable here (needs Foundry globals): unlitShadows checked in Foundry");
}
// 0.53.13: litCells files each edge under the rows it crosses: the same cells as testing every edge on every row.
{
  const brute = (grid, polys) => { const { rect, cell, w, h } = grid, out = new Uint8Array(w * h); const edges = []; for (const p of polys) for (let i = 0; i < p.length; i += 2) { const j = (i + 2) % p.length; edges.push([p[i], p[i + 1], p[j], p[j + 1]]); } for (let r = 0; r < h; r++) { const y = rect.y + (r + 0.5) * cell, xs = []; for (const [ax, ay, bx, by] of edges) if ((ay > y) !== (by > y)) xs.push(ax + (y - ay) / (by - ay) * (bx - ax)); xs.sort((a, b) => a - b); for (let k = 0; k + 1 < xs.length; k += 2) { const i0 = Math.max(0, Math.ceil((xs[k] - rect.x) / cell - 0.5)), i1 = Math.min(w - 1, Math.floor((xs[k + 1] - rect.x) / cell - 0.5)); for (let i = i0; i <= i1; i++) out[r * w + i] = 1; } } return out; };
  let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const polys = [[0, 0, 2000, 0, 2000, 2000, 0, 2000], [125, 75, 125, 425, 625, 425], [300, 300, 300, 300, 400, 300]];
  for (let i = 0; i < 150; i++) { const cx = rnd() * 2000, cy = rnd() * 2000, n = 3 + Math.floor(rnd() * 12), p = []; for (let k = 0; k < n; k++) { const a = -k / n * 2 * Math.PI, r = 10 + rnd() * 90; p.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r); } polys.push(p); }
  const grid = { rect: { x: 0, y: 0, width: 2000, height: 2000 }, cell: 50, w: 40, h: 40 };
  const a = brute(grid, polys), b = litCells(grid, polys);
  let diff = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++;
  check(diff === 0, `litCells by rows: the same lit cells as every edge on every row (${diff} differ)`);
}
console.log(fails ? `${fails} FAILED, ${passes} passed` : `ALL ${passes} PASSED`);
process.exit(fails ? 1 : 0);
