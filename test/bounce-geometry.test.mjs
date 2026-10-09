// Node checks for scripts/bounce-geometry.js, on the Bounce test scene
// (test/scenes/bounce-test.json). Run: node test/bounce-geometry.test.mjs
// The light's lit area comes from Directional's own parallelLitPolygon; the
// rooms from a simple ray-cast stand-in for Foundry's movement sweep.
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import * as geo from "../scripts/bounce-geometry.js";
import { parallelLitPolygon } from "../scripts/directional-geometry.js";

const require = createRequire(import.meta.url);
const Clipper = require("clipper-lib");
const here = fileURLToPath(new URL(".", import.meta.url));
export const L = JSON.parse(fs.readFileSync(here + "scenes/bounce-test.json", "utf8"));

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
  const add = (a, b, kind, id) => walls.push({ ax: a[0] * g, ay: a[1] * g, bx: b[0] * g, by: b[1] * g, kind, id });
  for (const r of layout.rooms) {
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

/** Plan the bounce for the test scene's sun. */
export function planScene({ layout = L, doorOpen = true, strength = 0.5, tint = "floor", floorAt = null } = {}) {
  const g = layout.grid.size, W = layout.squares[0] * g, H = layout.squares[1] * g;
  const walls = sceneWalls(layout, { doorOpen });
  // Sun: rotation = travel direction (0 = south); toLight angle (0 = east, 90 = south) is the opposite way.
  const rot = layout.sun.rotation * Math.PI / 180;
  const travel = { x: -Math.sin(rot), y: Math.cos(rot) };
  const toLight = (Math.atan2(-travel.y, -travel.x) * 180) / Math.PI;
  const blocksLight = walls.filter(w => w.kind === "wall" || w.kind === "door");
  const blocksMove = walls.filter(w => w.kind !== "open");
  const lit = parallelLitPolygon({ x: 0, y: 0, width: W, height: H }, toLight, blocksLight);
  const openings = walls.filter(w => w.kind === "window" || w.kind === "open");
  const radius = 40 * g;
  const plan = geo.planBounce({
    lit, travel, openings, radius, Clipper, cfg: { strength, tint },
    roomFrom: p => raySweep(p, blocksMove, radius),
    floorAt
  });
  return { plan, lit, walls, travel, W, H };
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
  check(geo.isEnclosed(raySweep({ x: 50, y: 50 }, [], 500), { x: 50, y: 50 }, 500) === false, "open ground isn't enclosed");
  const box = [{ ax: 0, ay: 0, bx: 100, by: 0 }, { ax: 100, ay: 0, bx: 100, by: 100 }, { ax: 100, ay: 100, bx: 0, by: 100 }, { ax: 0, ay: 100, bx: 0, by: 0 }];
  check(geo.isEnclosed(raySweep({ x: 50, y: 50 }, box, 500), { x: 50, y: 50 }, 500) === true, "a closed box is enclosed");
  check(geo.liftAmount({ litArea: 0, roomArea: 100 }) === 0, "no sun, no lift");
  check(geo.liftAmount({ litArea: 50, roomArea: 100, albedo: 1, strength: 1 }) === 1, "half the room in sun, white floor: full strength");
  const t = geo.bounceTint([0.5, 0.2, 0.2], [1, 1, 1], "floor");
  check(t[0] === 1 && t[1] < 1 && t[1] > 0.4, `floor tint keeps the hue, not the darkness (${t.map(v => v.toFixed(2))})`);
  check(JSON.stringify(geo.bounceTint([0.5, 0.2, 0.2], [1, 0.9, 0.8], "light")) === "[1,0.9,0.8]", "tint 'light': the light's colour");

  // The test scene.
  const { plan } = planScene();
  const by = Object.fromEntries(plan.map(b => [roomOf(b), b]));
  const summary = plan.map(b => `${roomOf(b)}: lift ${b.lift.toFixed(3)} sun ${(b.litArea / b.roomArea * 100).toFixed(0)}% openings ${b.openings.length}`);
  console.log(summary.join("\n"));
  check(JSON.stringify(Object.keys(by).sort()) === '["A","B","C","D","E"]', `bounce in rooms A–E, not in the courtyard or outdoors (${Object.keys(by)})`);
  check(by.C?.openings.length === 3, "glass wall: its three panes make one room");
  check(by.B.lift < by.A.lift && by.A.lift < by.C.lift, "lift grows with how much sun gets in: slit hall < window room < glass wall");
  const g = L.grid.size;
  const inRoom = (b, id) => { const r = L.rooms.find(x => x.id === id); return b.room.every((v, i) => i % 2 ? true : geo.pointInPolygon(r.outline.flatMap(([x, y]) => [x * g, y * g]), (b.room[i] - (b.room[i] - b.origin.x) * 0.01), (b.room[i + 1] - (b.room[i + 1] - b.origin.y) * 0.01))); };
  check(inRoom(by.A, "A"), "window room: its room stops at its walls and window (no leak outside)");
  // E: the open door lets the room reach into the corridor; closed, it doesn't.
  const corridorX = 56.5 * g;   // seen from the patch: a wedge of the corridor past the door
  check(by.E.room.some((v, i) => i % 2 === 0 && v > corridorX), "room + corridor: an open door lets the lift into the corridor");
  const closed = Object.fromEntries(planScene({ doorOpen: false }).plan.map(b => [roomOf(b), b]));
  check(closed.E && !closed.E.room.some((v, i) => i % 2 === 0 && v > corridorX), "door closed: the corridor isn't part of the room");
  check(closed.E.lift > by.E.lift, "door closed: a smaller room, so a little more lift");
  // Floor tint: the red rug in A.
  const red = planScene({ floorAt: () => [0.55, 0.18, 0.18] }).plan.find(b => roomOf(b) === "A");
  check(red.tint[0] > red.tint[1] && red.tint[0] > red.tint[2], "a red floor gives a red bounce");
  check(red.lift < by.A.lift, "a dark red floor bounces less than the default (mid grey)");
  // Strength 0: nothing.
  check(planScene({ strength: 0 }).plan.length === 0, "strength 0: no bounce lights at all");

  console.log(fails ? `bounce geometry: ${fails} FAILED` : `bounce geometry: ${passes} passed`);
  process.exit(fails ? 1 : 0);
}
