// Node checks for scripts/bounce-simple.js (Bounce's Simple method). Run: node test/bounce-simple.test.mjs
import { createRequire } from "node:module";
import { simpleAreas, simplePlan, simpleLift, simpleBuffers, circlePoly, SIMPLE } from "../scripts/bounce-simple.js";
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
check(Math.abs(outdoors.area - (2000 * 1000 - 2 * 400 * 400)) < 3000, `outdoors has the rooms as holes: ${Math.round(outdoors.area)}`);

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
const lpArea = geo.polysArea(lp[0].polys);
check(Math.abs(lpArea - Math.PI * 200 * 200) / (Math.PI * 200 * 200) < 0.02, `within its range only: ${Math.round(lpArea)}`);
check(Math.abs(lp[0].share - 0.5625) < 0.03, `share = lit over its range: ${lp[0].share.toFixed(3)}`);
// A lamp by the closed room's wall: lit inside the room only (its shape stops at the wall), so the outside gets none.
const inLamp = { x: 780, y: 400, r: 300 };
const inLit = geo.clip("intersection", [circlePoly(inLamp.x, inLamp.y, 300)], [[400, 200, 800, 200, 800, 600, 400, 600]], Clipper);
const ip = simplePlan({ areas, lit: inLit, walls, Clipper, circle: inLamp });
check(ip.length === 1 && ip[0].area === closed, "a lamp inside a room lifts only that room");

// Mesh buffers: the outdoors' holes stay holes (earcut), several entries.
const buf = simpleBuffers([{ polys: outdoors.polys, lift: 0.3, tint: [1, 0.5, 0.25] }, { polys: lp[0].polys, lift: 0.2, tint: [1, 1, 1], fade: [1000, 800, 200] }], triangulate);
let triArea = 0;
for (let i = 0; i < buf.index.length; i += 3) {
  const [a, b, c] = [buf.index[i], buf.index[i + 1], buf.index[i + 2]].map(k => [buf.position[2 * k], buf.position[2 * k + 1]]);
  triArea += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
}
check(Math.abs(triArea - (outdoors.area + lpArea)) < 2000, `triangles cover the areas, holes left out: ${Math.round(triArea)}`);
check(buf.tint.length / 3 === buf.position.length / 2 && buf.lift.length === buf.position.length / 2 && buf.fade.length / 3 === buf.lift.length, "one tint, lift and fade per vertex");
check(buf.fade[buf.fade.length - 1] === 200 && buf.fade[2] === 0, "the lamp fades, the area doesn't");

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
console.log(`big: ${big.length} walls, ${bigAreas.length} areas in ${areaMs.toFixed(0)} ms; a light over half of them in ${planMs.toFixed(0)} ms (${bigPlan.length} lifted)`);
check(bigAreas.length > 500, `big scene: rooms found (${bigAreas.length})`);
check(areaMs < 3000 && planMs < 3000, "big scene: worked out in seconds at most");

console.log(fails ? `${fails} FAILED, ${passes} passed` : `ALL ${passes} PASSED`);
process.exit(fails ? 1 : 0);
