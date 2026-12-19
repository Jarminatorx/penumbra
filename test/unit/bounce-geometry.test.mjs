// Node checks for scripts/bounce-geometry.js, on the Bounce test scene
// (test/scenes/bounce-test.json). Run: node test/unit/bounce-geometry.test.mjs
// The light's lit area comes from Directional's own parallelLitPolygon; the
// rooms from a simple ray-cast stand-in for Foundry's movement sweep.
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import * as geo from "../../scripts/bounce-geometry.js";
import { parallelLitPolygon } from "../../scripts/directional-geometry.js";

const require = createRequire(import.meta.url);
const Clipper = require("clipper-lib");
const here = fileURLToPath(new URL(".", import.meta.url));
export const L = JSON.parse(fs.readFileSync(here + "../scenes/bounce-test.json", "utf8"));

let fails = 0, passes = 0;
const check = (ok, msg) => { if (ok) passes++; else { fails++; console.log("FAIL", msg); } };

/** The scene's walls as segments with senses (as the macro builds them). */
export function sceneWalls(layout = L, { doorOpen = true } = {}) {
  const g = layout.grid.size, walls = [];
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const span = (a, b, p, q) => {
    const cross = (u, v, w) => (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]);
    if (Math.abs(cross(a, b, p)) > 1e-6 || Math.abs(cross(a, b, q)) > 1e-6) return null;
    const len2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
    const t = r => ((r[0] - a[0]) * (b[0] - a[0]) + (r[1] - a[1]) * (b[1] - a[1])) / len2;
    const t0 = Math.min(t(p), t(q)), t1 = Math.max(t(p), t(q));
    return t1 > 1e-6 && t0 < 1 - 1e-6 ? [Math.max(0, t0), Math.min(1, t1)] : null;
  };
  let top = Infinity;
  const add = (a, b, kind, id) => walls.push({ ax: a[0] * g, ay: a[1] * g, bx: b[0] * g, by: b[1] * g, kind, id, bottom: 0, top });
  for (const r of layout.rooms) {
    top = r.court ? layout.courtTop : layout.roomTop;
    const openings = [...(r.windows ?? []).map(w => [w[0], w[1], "window"]), ...(r.doors ?? []).map(d => [d[0], d[1], doorOpen && d[2] === "open" ? "open" : "door"])];
    for (let i = 0; i < r.outline.length; i++) {
      const a = r.outline[i], b = r.outline[(i + 1) % r.outline.length];
      const cuts = openings.map(o => ({ s: span(a, b, o[0], o[1]), kind: o[2] })).filter(c => c.s).sort((x, y) => x.s[0] - y.s[0]);
      let t = 0;
      for (const c of cuts) {
        if (c.s[0] > t) add(lerp(a, b, t), lerp(a, b, c.s[0]), "wall", `${r.id}${i}`);
        add(lerp(a, b, c.s[0]), lerp(a, b, c.s[1]), c.kind, `${r.id}${i}${c.kind}`);
        t = c.s[1];
      }
      if (t < 1) add(lerp(a, b, t), b, "wall", `${r.id}${i}`);
    }
    for (const [a, b] of r.corridor?.walls ?? []) add(a, b, "wall", `${r.id}c`);
  }
  return walls;
}

/** Visibility polygon from a point by ray casting (stand-in for Foundry's sweep). */
export function raySweep(o, segs, radius, rays = 1440) {
  const pts = [];
  for (let k = 0; k < rays; k++) {
    const t = (2 * Math.PI * k) / rays, dx = Math.cos(t), dy = Math.sin(t);
    let best = radius;
    for (const s of segs) {
      const ex = s.bx - s.ax, ey = s.by - s.ay, den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const ax = s.ax - o.x, ay = s.ay - o.y;
      const d = (ax * ey - ay * ex) / den, u = (ax * dy - ay * dx) / den;
      if (d > 1e-6 && u >= 0 && u <= 1 && d < best) best = d;
    }
    pts.push(o.x + best * dx, o.y + best * dy);
  }
  return pts;
}

/** Plan the bounce for the test scene's light (as bounce.js does, with stand-ins for Foundry). */
export function planScene({ layout = L, doorOpen = true, cfg = {}, floorAt = null, regions = [] } = {}) {
  const g = layout.grid.size, W = layout.squares[0] * g, H = layout.squares[1] * g;
  const rect = { x: 0, y: 0, width: W, height: H };
  const walls = sceneWalls(layout, { doorOpen });
  // Light: rotation = travel direction (0 = south); toLight angle (0 = east, 90 = south) is the opposite way.
  const rot = layout.directional.rotation * Math.PI / 180;
  const travel = { x: -Math.sin(rot), y: Math.cos(rot) };
  const toLight = (Math.atan2(-travel.y, -travel.x) * 180) / Math.PI;
  const blocksLight = walls.filter(w => w.kind === "wall" || w.kind === "door");
  const blocksMove = walls.filter(w => w.kind !== "open");
  const lit = geo.directionalLitArea({ rect, toLight, altitude: layout.directional.altitude, floor: 0, pxPerUnit: g / layout.grid.distance, segments: blocksLight, parallelLit: parallelLitPolygon, Clipper });
  const radius = 40 * g;
  const rooms = geo.litRooms({ lit, walls: blocksMove, regions, roomFrom: p => raySweep(p, blocksMove, radius), radius, sceneRect: rect, minArea: g * g / 8, Clipper });
  const litWalled = [parallelLitPolygon(rect, toLight, blocksLight)];
  const plan = geo.planBounce({ lit, litWalled, rooms, floorAt, Clipper, cfg: { ...geo.DEFAULTS, on: true, ...cfg }, minPiece: g * g / 2 });
  return { plan, lit, rooms, walls, travel, W, H, regions };
}

/** The room (by layout id) a planned bounce lights. */
const roomOf = (b, layout = L) => {
  const g = layout.grid.size;
  return layout.rooms.find(r => geo.pointInPolygon(r.outline.flatMap(([x, y]) => [x * g, y * g]), b.origin.x, b.origin.y))?.id ?? "?";
};

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  // Basics.
  check(geo.polygonArea([0, 0, 10, 0, 10, 10, 0, 10]) === 100, "area");
  const c = geo.polygonCentroid([0, 0, 10, 0, 10, 10, 0, 10]);
  check(c.x === 5 && c.y === 5, "centroid");
  const sq = [0, 0, 100, 0, 100, 100, 0, 100];
  check(geo.isEnclosed(raySweep({ x: 50, y: 50 }, [], 500), { x: 50, y: 50 }, 500) === false, "open ground isn't enclosed");
  const box = [{ ax: 0, ay: 0, bx: 100, by: 0 }, { ax: 100, ay: 0, bx: 100, by: 100 }, { ax: 100, ay: 100, bx: 0, by: 100 }, { ax: 0, ay: 100, bx: 0, by: 0 }];
  check(geo.isEnclosed(raySweep({ x: 50, y: 50 }, box, 500), { x: 50, y: 50 }, 500) === true, "a closed box is enclosed");
  check(geo.isEnclosed(raySweep({ x: 50, y: 50 }, box, 500), { x: 50, y: 50 }, 500, { x: 0, y: 0, width: 100, height: 100 }) === false, "…unless it's the scene's own edge");
  // Foundry's sweep bounded by the canvas's outer edge (the padding), not the scene's: still open ground.
  const outer = [[-60, -60, 160, -60], [160, -60, 160, 160], [160, 160, -60, 160], [-60, 160, -60, -60]].map(([ax, ay, bx, by]) => ({ ax, ay, bx, by }));
  check(geo.isEnclosed(raySweep({ x: 50, y: 50 }, outer, 500), { x: 50, y: 50 }, 500, { x: 0, y: 0, width: 100, height: 100 }) === false, "…or the padding beyond it (a sweep stopped by the canvas's outer edge)");
  {
    // A closed hall 900 long, reach 500: a sweep from its middle closes, from one end it doesn't. The answer must
    // not depend on where the sweep started (Bounce flipped a whole cave on and off as a spotlight moved a little).
    const hall = [[0, 0, 900, 0], [900, 0, 900, 100], [900, 100, 0, 100], [0, 100, 0, 0]].map(([ax, ay, bx, by]) => ({ ax, ay, bx, by }));
    const weight = x => {
      const lit = [[x - 20, 30, x + 20, 30, x + 20, 70, x - 20, 70]];
      return geo.litRooms({ lit, walls: [], regions: [], roomFrom: p => raySweep(p, hall, 500), radius: 500, sceneRect: null, Clipper })[0]?.weight ?? 0;
    };
    check(weight(450) > 0.9 && weight(50) > 0.8 && Math.abs(weight(450) - weight(50)) < 0.2,
      `a long closed hall bounces from anywhere, about equally: no on / off (middle ${weight(450).toFixed(2)}, end ${weight(50).toFixed(2)})`);
    // Open ground (no walls near): no bounce; three walls of a room (one side open): partly.
    const sq = [[0, 0, 300, 0], [300, 0, 300, 300], [300, 300, 0, 300]].map(([ax, ay, bx, by]) => ({ ax, ay, bx, by }));
    const w3 = geo.enclosureWeight(raySweep({ x: 150, y: 150 }, sq, 500), { x: 150, y: 150 }, 500);
    const w0 = geo.enclosureWeight(raySweep({ x: 150, y: 150 }, [], 500), { x: 150, y: 150 }, 500);
    check(w0 === 0 && w3 < 0.5, `open ground: none; a room with one side open: little (${w0}, ${w3.toFixed(2)})`);
    // Open ground beside a few walls: the sightline polygon's sides past their corners are rays, not walls.
    const few = [[100, 100, 200, 100], [250, 300, 250, 400]].map(([ax, ay, bx, by]) => ({ ax, ay, bx, by }));
    const sweepFew = raySweep({ x: 150, y: 200 }, few, 500);
    const wRays = geo.enclosureWeight(sweepFew, { x: 150, y: 200 }, 500, null, { walls: few });
    const box = [[0, 0, 300, 0], [300, 0, 300, 300], [300, 300, 0, 300], [0, 300, 0, 0]].map(([ax, ay, bx, by]) => ({ ax, ay, bx, by }));
    const wBox = geo.enclosureWeight(raySweep({ x: 150, y: 150 }, box, 1000), { x: 150, y: 150 }, 1000, null, { walls: box });
    check(wRays === 0 && wBox > 0.99, `with walls known: open ground beside a few walls none, a closed room full (${wRays.toFixed(2)}, ${wBox.toFixed(2)})`);
    check(geo.polyDiameter([0, 0, 300, 0, 300, 400, 0, 400, 150, 200]) === 500, "widest span");
    const room = [[0, 0, 300, 0], [300, 0, 300, 300], [300, 300, 0, 300], [0, 300, 0, 0]].map(([ax, ay, bx, by]) => ({ ax, ay, bx, by }));
    const sliver = [[10, 10, 290, 10, 290, 11, 10, 11]];
    check(geo.litRooms({ lit: sliver, walls: [], regions: [], roomFrom: p => raySweep(p, room, 500), radius: 500, sceneRect: null, minArea: 100 / 64, Clipper }).length === 1, "a sliver of light still finds its room");
  }
  const ring = geo.pieces(geo.clip("difference", [sq], [[25, 25, 75, 25, 75, 75, 25, 75]], Clipper));
  check(ring.length === 1 && ring[0].holes.length === 1 && Math.abs(ring[0].area - 7500) < 1, "pieces: a ring is one piece with a hole");
  const ip = geo.interiorPoint(ring[0].outer, ring[0].holes);
  check(!geo.pointInPolygon([25, 25, 75, 25, 75, 75, 25, 75], ip.x, ip.y) && geo.pointInPolygon(sq, ip.x, ip.y), `interior point avoids the hole (${ip.x.toFixed(0)}, ${ip.y.toFixed(0)})`);
  check(geo.liftAmount({ litArea: 0, roomArea: 100 }) === 0, "no light, no lift");
  check(geo.liftAmount({ litArea: 50, roomArea: 100, albedo: 1, strength: 1 }) === 1, "half the room in light, white floor: full strength");
  const lo = geo.liftAmount({ litArea: 5, roomArea: 100, albedo: 0.3, strength: 1 });
  check(Math.abs(geo.liftAmount({ litArea: 5, roomArea: 100, albedo: 0.3, strength: 1, toe: 0.2 }) - (0.2 + 0.8 * lo)) < 1e-12, "toe raises the low end: toe + (1 − toe) × lift");
  check(geo.liftAmount({ litArea: 5, roomArea: 100, strength: 5 }) > geo.liftAmount({ litArea: 5, roomArea: 100, strength: 1 }), "strength above 1 pushes a faint room up");
  const red = [0.5, 0.2, 0.2];
  const t1 = geo.bounceTint(red, [1, 1, 1], { floorBlend: 1, saturation: 1 });
  check(t1[0] === 1 && t1[1] < 0.5, `floor tint: the floor's hue, not its darkness (${t1.map(v => v.toFixed(2))})`);
  check(JSON.stringify(geo.bounceTint(red, [1, 0.9, 0.8], { floorBlend: 0 })) === "[1,0.9,0.8]", "floor blend 0: the light's colour");
  const half = geo.bounceTint(red, [1, 1, 1], { floorBlend: 0.5 });
  check(half[1] > t1[1] && half[1] < 1, "floor blend 0.5: halfway");
  const sat0 = geo.bounceTint(red, [1, 1, 1], { saturation: 0 }), sat2 = geo.bounceTint(red, [1, 1, 1], { saturation: 2 });
  check(sat0.every(v => Math.abs(v - 1) < 1e-9) && sat2[1] < t1[1], `saturation 0: grey (white light); 2: stronger (${sat2.map(v => v.toFixed(2))})`);
  // Shadow bands: a 10 ft wall, light at 45°, 20 px per ft: 200 px long.
  const band = geo.shadowBand({ ax: 0, ay: 0, bx: 100, by: 0 }, { x: 0, y: 1 }, 0, 200);
  check(Math.abs(geo.polygonArea(band) - 20000) < 1e-6, "a wall's shadow band");
  const litLow = geo.directionalLitArea({ rect: { x: -500, y: -500, width: 1000, height: 1000 }, toLight: -90, altitude: 45, floor: 0, pxPerUnit: 20,
    segments: [{ ax: 0, ay: 0, bx: 100, by: 0, bottom: 0, top: 10 }], parallelLit: parallelLitPolygon, Clipper });
  check(!geo.pointInPolygons(litLow, 50, 100) && geo.pointInPolygons(litLow, 50, 300) && geo.pointInPolygons(litLow, 50, -100),
    "a 10 ft wall in a 45° light shades 200 px behind it, then light again");

  // The test scene.
  const { plan, rooms, lit } = planScene();
  const by = {};
  for (const b of plan) (by[roomOf(b)] ??= []).push(b);
  console.log(Object.entries(by).map(([k, v]) => `${k}: lift ${v[0].lift.toFixed(3)} light ${(v[0].litArea / v[0].roomArea * 100).toFixed(0)}% shaded parts ${v.length}`).join("\n"));
  check(rooms.length === 6, `six enclosed areas hold light: A–F (courtyard too) (${rooms.length})`);
  check(JSON.stringify(Object.keys(by).sort()) === '["A","B","D","E","F"]', `bounce in A, B, D, E and the courtyard; the glass room is all light, nothing left to lift (${Object.keys(by)})`);
  check(by.A.length === 2, "window room: the shade either side of the directional light strip, each its own bounce light");
  check(plan.every(b => geo.polysArea(geo.clip("intersection", lit, [b.piece], Clipper)) < b.roomArea * 0.002), "no bounce where the directional light already is");
  check(by.B[0].lift < by.A[0].lift, "slit hall lifts less than the window room");
  const g = L.grid.size;
  const inRoom = (b, id) => { const r = L.rooms.find(x => x.id === id).outline.flatMap(([x, y]) => [x * g, y * g]); return geo.polysArea(geo.clip("difference", [b.piece], [r], Clipper)) < 1; };
  check(by.A.every(b => inRoom(b, "A")), "window room: its bounce stays inside it");
  // The courtyard: the directional light comes over its 10 ft walls; the band behind the south wall is shaded.
  check(by.F.every(b => inRoom(b, "F")) && by.F[0].litArea / by.F[0].roomArea > 0.5, "courtyard: mostly lit, its shaded band gets bounce");
  // Open to the sky: the courtyard's light came over its walls, the rooms' through openings.
  check(by.F[0].open > 0.95 && ["A", "B", "D", "E"].every(k => by[k][0].open < 0.05), `courtyard open to the sky, rooms not (${["A", "B", "D", "E", "F"].map(k => by[k][0].open.toFixed(2))})`);
  // Courtyard washes out at about twice the Strength a room does: raw lift (no toe) per Strength.
  const raw = (k, st) => planScene({ cfg: { strength: st, toe: 0 } }).plan.find(b => roomOf(b) === k)?.lift ?? 0;
  const satAt = k => { for (let st = 0.1; st <= 6; st += 0.1) if (raw(k, st) >= 0.999) return st; return Infinity; };
  const fSat = satAt("F"), aSat = satAt("A");
  console.log(`saturates at strength: courtyard ${fSat.toFixed(1)}, window room ${aSat.toFixed(1)}`);
  check(fSat > 2.5, `the courtyard needs a high Strength to wash out (${fSat.toFixed(1)})`);
  // E: the open door lets the room reach into the corridor; closed, it doesn't.
  const corridorX = 56.5 * g;   // seen from the directional light patch: a wedge of the corridor past the door
  check(by.E.some(b => b.room.some((v, i) => i % 2 === 0 && v > corridorX)), "room + corridor: an open door lets the lift into the corridor");
  const closedPlan = planScene({ doorOpen: false }).plan.filter(b => roomOf(b) === "E");
  check(closedPlan.length && !closedPlan.some(b => b.room.some((v, i) => i % 2 === 0 && v > corridorX)), "door closed: the corridor isn't part of the room");
  check(closedPlan[0].lift > by.E[0].lift, "door closed: a smaller room, so a little more lift");
  // Floor tint: the red rug in A.
  const redPlan = planScene({ floorAt: () => [0.55, 0.18, 0.18] }).plan.filter(b => roomOf(b) === "A");
  check(redPlan[0].tint[0] > redPlan[0].tint[1], "a red floor gives a red bounce");
  check(redPlan[0].lift < by.A[0].lift, "a dark red floor bounces less than the default (mid grey)");
  check(planScene({ cfg: { strength: 0 } }).plan.length === 0, "strength 0: no bounce lights at all");
  // Whole areas (the directional light softened: the light fades by the directional light's mask): one per lit area with shade.
  const whole = geo.planBounce({ ...(() => { const p = planScene(); return { lit: p.lit, rooms: p.rooms }; })(), Clipper, cfg: { ...geo.DEFAULTS }, minPiece: g * g / 2, wholeRooms: true });
  check(whole.length === 5 && whole.every(b => b.piece === b.room), `whole areas: one each for A, B, D, E, F, covering the area (${whole.length})`);
  // Merging: two lights in one area make one entry; raw lifts combine like layers of light.
  const e = (region, raw, tint, toe = 0, emitter = "x") => ({ whole: true, region, raw, lift: raw, toe, tint, bulb: 10, litArea: 1, emitter });
  const m = geo.mergeByRoom([e(1, 0.5, [1, 0, 0], 0.2, "a"), e(1, 0.5, [0, 0, 1], 0.4, "b"), e(2, 0.3, [1, 1, 1], 0, "c")]);
  check(m.length === 2 && Math.abs(m[0].raw - 0.75) < 1e-9 && m[0].toe === 0.4 && Math.abs(m[0].lift - (0.4 + 0.6 * 0.75)) < 1e-9, `merge: 1 − (1 − ½)(1 − ½) = ¾, the highest toe (${m[0].raw}, ${m[0].lift})`);
  check(Math.abs(m[0].tint[0] - 0.5) < 1e-9 && Math.abs(m[0].tint[2] - 0.5) < 1e-9 && JSON.stringify(m[0].emitters) === '["a","b"]', "merge: tint weighted by each light's share, both lights listed");
  const parts = geo.mergeByRoom([{ ...e(1, 0.5, [1, 1, 1]), whole: false }, { ...e(1, 0.5, [1, 1, 1]), whole: false }]);
  check(parts.length === 2, "shaded parts (an unsoftened light) pass through unmerged");
  // Regions are kept between plans (walls unchanged): no new sweeps.
  const regions = [];
  planScene({ regions });
  const n = regions.length;
  planScene({ regions });
  check(n > 0 && regions.length === n, `regions reused while walls stay put (${n})`);

  // Form: room edges, patch circles, occlusion and glow.
  const sweepish = [0, 0, 50, 0, 100, 0.3, 100, 50, 100, 100, 50, 100.2, 0, 100, 0, 0.5];
  const edges = geo.roomEdges(sweepish);
  check(edges.length === 4, `room edges: collinear runs joined, tiny edges dropped (${edges.length})`);
  const many = []; for (let i = 0; i < 80; i++) { const t = 2 * Math.PI * i / 80; many.push(500 * Math.cos(t), 500 * Math.sin(t)); }
  check(geo.roomEdges(many).length === geo.MAX_WALLS, "room edges: at most MAX_WALLS");
  const pcs = geo.pieces([[0, 0, 100, 0, 100, 100, 0, 100], [300, 0, 350, 0, 350, 50, 300, 50]]);
  const pc = geo.patchCircles(pcs, 0.5);
  check(pc.length === 2 && pc[0].w === 1 && pc[1].w < 0.5 && Math.abs(pc[0].x - 50) < 1e-6 && Math.abs(pc[0].r - Math.sqrt(10000 / Math.PI)) < 1e-6,
    "patch circles: centroid, disc radius, weight by share (strongest 1)");
  const room = [0, 0, 400, 0, 400, 400, 0, 400];
  const formOpts = { walls: geo.roomEdges(room), patches: [{ x: 200, y: 200, r: 20, w: 1 }], aoReach: 50, glowReach: 150, lift: 0.5 };
  const mid = geo.formAt(200, 260, formOpts), wallFoot = geo.formAt(200, 399, formOpts), corner = geo.formAt(1, 1, formOpts);
  check(mid > 1 && wallFoot < mid && corner < wallFoot, `form: brighter near the patch, darker at a wall, darker still in a corner (${mid.toFixed(2)}, ${wallFoot.toFixed(2)}, ${corner.toFixed(2)})`);
  check(geo.formAt(200, 210, { ...formOpts, lift: 0.95 }) <= 1 / 0.95 + 1e-9, "form: never lifts past full light");
  check([[200, 210], [200, 260], [5, 5]].every(([x, y]) => 0.5 * geo.formAt(x, y, { ...formOpts, lift: 0.5, cap: 0.4 }) <= 0.4 + 1e-9), "form: never past the light's cap (a share of full light)");
  check(geo.formAt(200, 200, { walls: [], patches: [], aoReach: 0, glowReach: 0 }) === 1, "form: nothing known, no change");
  // How much light lands: area × intensity; a faint sliver of light no longer lights a room up at full Lift.
  {
    const sq = geo.pieces([[0, 0, 100, 0, 100, 100, 0, 100]]);
    const half = geo.litEnergy(sq, () => 0.5, 10), ramp = geo.litEnergy(sq, x => x / 100, 10);
    check(Math.abs(half - 5000) < 1 && Math.abs(ramp - 5000) < 60, `litEnergy: area × intensity (${half.toFixed(0)}, ramp ${ramp.toFixed(0)} of 5000)`);
    const roomPoly = [0, 0, 1000, 0, 1000, 1000, 0, 1000], rooms1 = [{ id: 1, poly: roomPoly }];
    const sliver = [[0, 0, 1000, 0, 1000, 60, 0, 60]];   // 6% of the room
    const cfg1 = { strength: 1, floorBlend: 0, toe: 0.5 };
    const faint = geo.planBounce({ lit: sliver, rooms: rooms1, cfg: cfg1, Clipper, wholeRooms: true, intensityAt: () => 0.1, sampleStep: 20 })[0];
    const bright = geo.planBounce({ lit: sliver, rooms: rooms1, cfg: cfg1, Clipper, wholeRooms: true, intensityAt: () => 1, sampleStep: 20 })[0];
    const full = geo.planBounce({ lit: [[0, 0, 1000, 0, 1000, 400, 0, 400]], rooms: rooms1, cfg: cfg1, Clipper, wholeRooms: true, intensityAt: () => 1, sampleStep: 20 })[0];
    check(!faint || faint.lift < 0.05, `a faint sliver of light: next to no bounce, not a whole room at Lift (${faint?.lift?.toFixed(3) ?? "none"})`);
    check(bright.lift > (faint?.lift ?? 0) && bright.lift < full.lift && full.lift >= 0.5, `more light, more bounce: Lift fades in with it (${[faint?.lift ?? 0, bright.lift, full.lift].map(v => v.toFixed(3))})`);
  }
  // The baked form: the same numbers as formAt at each texel's centre (R = form ÷ 2), and the halo's wall fade in G.
  {
    const n = 32, span = 400, opts = { ...formOpts, lift: 0.01, cap: 1 };
    const tex = geo.bakeForm({ n, x0: 0, y0: 0, span, walls: formOpts.walls, patches: formOpts.patches, aoReach: 50, glowReach: 150 });
    let worst = 0;
    for (const [i, j] of [[16, 16], [0, 16], [0, 0], [16, 18], [31, 31], [8, 3]]) {
      const x = (i + 0.5) * span / n, y = (j + 0.5) * span / n;
      worst = Math.max(worst, Math.abs(tex[(j * n + i) * 4] / 255 * 2 - geo.formAt(x, y, opts)));
    }
    check(tex.length === n * n * 4 && worst < 0.01, `baked form = formAt at texel centres (worst ${worst.toFixed(4)})`);
    // Deep in: an L-shaped room lit in one arm; round the corner (out of sight of the patch) gets less.
    const L = [0, 0, 400, 0, 400, 100, 100, 100, 100, 400, 0, 400];
    const edges = geo.roomEdges(L);
    const vis = geo.patchVisibility({ n: 40, x0: 0, y0: 0, span: 400, walls: edges, patches: [{ x: 350, y: 50, r: 20, w: 1 }] });
    const seen = vis(200, 50), hidden = vis(50, 350);
    const deepTex = geo.bakeForm({ n: 40, x0: 0, y0: 0, span: 400, walls: edges, patches: [{ x: 350, y: 50, r: 20, w: 1 }], aoReach: 0, glowReach: 0 });
    const at = (x, y) => deepTex[(Math.floor(y / 10) * 40 + Math.floor(x / 10)) * 4] / 255 * 2;
    check(seen > 0.9 && hidden < 0.1 && at(50, 350) < 0.5 * at(200, 50) + 1e-6,
      `deep in: round a corner from where the light lands gets less (in sight ${seen.toFixed(2)}, hidden ${hidden.toFixed(2)}; form ${at(200, 50).toFixed(2)} vs ${at(50, 350).toFixed(2)})`);
    check(tex[(16 * n + 0) * 4 + 1] < 20 && tex[(16 * n + 16) * 4 + 1] === 255, "baked form: the halo fades to nothing at a wall, full mid-room");
  }
  const merged = geo.mergeByRoom([
    { whole: true, region: 1, raw: 0.5, toe: 0, tint: [1, 1, 1], bulb: 1, litArea: 1, emitter: "a", patches: [{ x: 0, y: 0, r: 5, w: 1 }] },
    { whole: true, region: 1, raw: 0.2, toe: 0, tint: [1, 1, 1], bulb: 1, litArea: 1, emitter: "b", patches: [{ x: 9, y: 9, r: 5, w: 0.4 }] }
  ]);
  check(merged.length === 1 && merged[0].patches.length === 2 && merged[0].patches[0].w === 1, "merged area: every light's patches, strongest first");
  {
    const one = (strength, raw = 0.4) => geo.mergeByRoom([{ whole: true, region: 7, raw, toe: 0.5, strength, tint: [1, 1, 1], bulb: 1, litArea: 1, emitter: "a", patches: [] }])[0].lift;
    check(Math.abs(one(1) - 0.7) < 1e-9 && Math.abs(one(0.5) - 0.35) < 1e-9 && Math.abs(one(2) - 1.4) < 1e-9 && one(0) === 0,
      `Strength scales the bounce after Lift: 0.5 halves it, 2 doubles it (${[one(0.5), one(1), one(2)].map(v => v.toFixed(2))})`);
    const d = v => geo.drawnShare(v, geo.FORM.capBright);
    check(d(0) === 0 && Math.abs(d(1) - geo.FORM.capBright) < 1e-9 && d(0.5) < d(1) && d(1) < d(1.5) && d(1.5) < d(2) && d(2) < d(3) && d(10) <= geo.DRAWN_MAX,
      `drawn: lift 1 = the cap, more keeps adding (no flat top), never past ${geo.DRAWN_MAX} (${[0.5, 1, 1.5, 2, 3].map(v => d(v).toFixed(3))})`);
    const lifted = toe => geo.drawnShare(2 * (toe + (1 - toe) * 0.4), geo.FORM.capBright);
    check(lifted(0) < lifted(0.5) && lifted(0.5) < lifted(1), `Lift still matters at Strength 2 (${[0, 0.5, 1].map(lifted).map(v => v.toFixed(3))})`);
  }
  {
    // An area cut short (trimEscapes' disc): its form fades out towards the disc's edge (0.23.1's fix never
    // applied: a local shadowed the option, and bounce.js reused the field's name for the halo).
    const at = (tex, n, i, j) => tex[(j * n + i) * 4];
    const plain = geo.bakeForm({ n: 20, x0: 0, y0: 0, span: 400, walls: [], patches: [], aoReach: 0, glowReach: 0 });
    const cut = geo.bakeForm({ n: 20, x0: 0, y0: 0, span: 400, walls: [], patches: [], aoReach: 0, glowReach: 0, disc: { x: 0, y: 0, r: 300 } });
    check(at(cut, 20, 1, 1) === at(plain, 20, 1, 1) && at(cut, 20, 19, 19) === 0 && at(cut, 20, 11, 0) < at(plain, 20, 11, 0),
      `form fades to nothing towards a trim disc's edge (${at(cut, 20, 1, 1)} / ${at(cut, 20, 11, 0)} / ${at(cut, 20, 19, 19)})`);
  }
  {
    // Outdoor bounce: lit ground spills into the shade beside it, fading; never through a wall; nothing in
    // enclosed areas; a lit wall face spills too.
    const n = 40, span = 400, c = span / n;   // 10 px cells
    const at = (f, x, y) => f[Math.floor(y / c) * n + Math.floor(x / c)];
    const lit = [[0, 0, 100, 0, 100, 400, 0, 400]];   // lit: x < 100
    const plain = geo.spillField({ n, x0: 0, y0: 0, span, lit, reach: 30 });
    check(at(plain, 50, 200) > 0.9 && at(plain, 115, 200) > at(plain, 145, 200) && at(plain, 145, 200) > at(plain, 200, 200) && at(plain, 300, 200) < 0.02,
      `spill: full on lit ground, fading into the shade (${[50, 115, 145, 200, 300].map(x => at(plain, x, 200).toFixed(2))})`);
    const walled = geo.spillField({ n, x0: 0, y0: 0, span, lit, reach: 30, barriers: [{ ax: 150, ay: -10, bx: 150, by: 410 }] });
    check(at(walled, 135, 200) > 0.2 && at(walled, 165, 200) < 0.02, `spill stops at a wall (${at(walled, 135, 200).toFixed(2)} / ${at(walled, 165, 200).toFixed(2)})`);
    const diag = geo.spillField({ n, x0: 0, y0: 0, span, lit, reach: 60, barriers: [{ ax: 120, ay: -10, bx: 330, by: 410 }] });
    check(at(diag, 300, 100) < 0.02, `…a diagonal wall too (no leak between its cells: ${at(diag, 300, 100).toFixed(3)})`);
    const zeroed = geo.spillField({ n, x0: 0, y0: 0, span, lit, reach: 30, zero: [[100, 100, 300, 100, 300, 300, 100, 300]] });
    check(at(zeroed, 120, 200) === 0 && at(zeroed, 120, 50) > 0.3, "nothing inside an enclosed area (its own bounce lights it)");
    const face = geo.spillField({ n, x0: 0, y0: 0, span, lit: [], reach: 30, faces: [{ ax: 200, ay: 100, bx: 200, by: 300, nx: -1, ny: 0, s: 0.8 }] });
    check(at(face, 185, 200) > 0.5 && at(face, 150, 200) > 0.05 && at(face, 150, 200) < at(face, 185, 200) && at(face, 185, 0) < 0.05,
      `a lit wall face spills in front of it (${[185, 150].map(x => at(face, x, 200).toFixed(2))})`);
    // Lit faces: turned to the light and not behind a taller wall.
    const W = [
      { ax: 300, ay: 0, bx: 300, by: 200, bottom: 0, top: 10 },    // faces the light (light to the west: toLight 180°)
      { ax: 200, ay: 300, bx: 200, by: 500, bottom: 0, top: 10 },  // faces it too, but behind a tall wall
      { ax: 150, ay: 280, bx: 150, by: 520, bottom: 0, top: 100 }, // the tall wall (its west face lit)
      { ax: 400, ay: 600, bx: 600, by: 600, bottom: 0, top: 10 }   // edge-on: not turned to the light
    ];
    const F = geo.litFaces({ walls: W, toLight: 180, altitude: 45, floor: 0, pxPerUnit: 20 });
    const has = w => F.some(f => f.ax === w.ax && f.ay === w.ay);
    check(has(W[0]) && !has(W[1]) && has(W[2]) && !has(W[3]) && F.every(f => f.nx < 0 && f.s > 0 && f.s <= 1),
      `lit faces: turned to the light, not shadowed by a taller wall (${F.map(f => `${f.ax},${f.ay} s${f.s.toFixed(2)}`).join("; ")})`);
  }
  console.log(fails ? `bounce geometry: ${fails} FAILED` : `bounce geometry: ${passes} passed`);
  process.exit(fails ? 1 : 0);
}
