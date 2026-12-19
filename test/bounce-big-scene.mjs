// The big Bounce scene (test/scenes/bounce-big.json, from make-bounce-big.mjs): a cave with a grate and doors, a
// turned room, an L-shaped room, a courtyard, a slit hall, low walls, a sealed room, pillars. Planned as bounce.js
// does (bounce-geometry), with ray-cast stand-ins for Foundry's sweeps.
import fs from "node:fs";
import { createRequire } from "node:module";
import * as geo from "../scripts/bounce-geometry.js";
import { parallelLitPolygon } from "../scripts/directional-geometry.js";
import { raySweep } from "./bounce-scene.mjs";

const require = createRequire(import.meta.url);
const Clipper = require("clipper-lib");
export const B = JSON.parse(fs.readFileSync(new URL("./scenes/bounce-big.json", import.meta.url), "utf8"));

export const g = B.grid.size, W = B.squares[0] * g, H = B.squares[1] * g, ppu = g / B.grid.distance;
const rect = { x: 0, y: 0, width: W, height: H };
const P = ([x, y]) => [x * g, y * g];

/** Walls: { ax, ay, bx, by, kind, top (ft), room }. kinds: wall, window, open, closed, low. */
export function bigWalls(layout = B) {
  const out = [];
  const add = (a, b, kind, top, room) => { const [ax, ay] = P(a), [bx, by] = P(b); out.push({ ax, ay, bx, by, kind, top, bottom: 0, room }); };
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  for (const r of layout.rooms) {
    const top = r.court ? layout.courtTop : layout.roomTop;
    for (let i = 0; i < r.outline.length; i++) {
      const a = r.outline[i], b = r.outline[(i + 1) % r.outline.length];
      const cuts = r.openings.filter(o => o.side === i).sort((x, y) => x.t[0] - y.t[0]);
      let t = 0;
      for (const c of cuts) {
        if (c.t[0] > t) add(lerp(a, b, t), lerp(a, b, c.t[0]), "wall", top, r.id);
        if (c.kind === "grate") {
          // Bars: 8 solid bits with window gaps between.
          const n = 15;
          for (let k = 0; k < n; k++) {
            const u0 = c.t[0] + (c.t[1] - c.t[0]) * k / n, u1 = c.t[0] + (c.t[1] - c.t[0]) * (k + 1) / n;
            add(lerp(a, b, u0), lerp(a, b, u1), k % 2 ? "window" : "wall", top, r.id);
          }
        } else add(lerp(a, b, c.t[0]), lerp(a, b, c.t[1]), c.kind, c.kind === "low" ? layout.lowTop : top, r.id);
        t = c.t[1];
      }
      if (t < 1) add(lerp(a, b, t), b, "wall", top, r.id);
    }
    for (const [x, y, s] of r.pillars ?? []) {
      const q = [[x - s / 2, y - s / 2], [x + s / 2, y - s / 2], [x + s / 2, y + s / 2], [x - s / 2, y + s / 2]];
      for (let i = 0; i < 4; i++) add(q[i], q[(i + 1) % 4], "wall", layout.roomTop, r.id);
    }
  }
  for (const [x, y, s] of layout.outside.pillars) {
    const q = [[x - s / 2, y - s / 2], [x + s / 2, y - s / 2], [x + s / 2, y + s / 2], [x - s / 2, y + s / 2]];
    for (let i = 0; i < 4; i++) add(q[i], q[(i + 1) % 4], "wall", layout.roomTop, null);
  }
  for (const [a, b] of layout.outside.walls) add(a, b, "wall", layout.roomTop, null);
  return out;
}

export const walls = bigWalls();
const seg = ({ ax, ay, bx, by }) => ({ ax, ay, bx, by });
const moveSegs = walls.filter(w => w.kind !== "open").map(seg);
// Light: full-height light walls (low walls block light only below their top).
const lightFull = walls.filter(w => w.kind === "wall" || w.kind === "closed").map(seg);
const lightWithTop = walls.filter(w => w.kind === "wall" || w.kind === "closed" || w.kind === "low");
const unionSegs = [...moveSegs, ...lightFull];
const doorways = walls.filter(w => w.kind === "open" || w.kind === "closed").map(seg);
const REACH = 40 * g;

function roomFrom(p) {
  const m = raySweep(p, moveSegs, REACH, 720), l = raySweep(p, lightFull, REACH, 720);
  const parts = geo.pieces(geo.clip("intersection", [m], [l], Clipper));
  if (!parts.length) return null;
  return (parts.find(q => geo.pointInPolygon(q.outer, p.x, p.y)) ?? parts[0]).outer;
}

export const roomPoly = id => B.rooms.find(r => r.id === id).outline.flatMap(([x, y]) => [x * g, y * g]);
export const roomOfPoint = (x, y) => B.rooms.find(r => geo.pointInPolygon(roomPoly(r.id), x, y))?.id ?? "outside";

/** Plan one light. light: { kind: "directional", rotation, altitude } | { kind: "point", x, y, dim, bright } (squares). */
export function planLight(light, regions) {
  let lit, litWalled = null, intensityAt = null;
  if (light.kind === "directional") {
    const rot = light.rotation * Math.PI / 180, travel = { x: -Math.sin(rot), y: Math.cos(rot) };
    const toLight = Math.atan2(-travel.y, -travel.x) * 180 / Math.PI;
    lit = geo.directionalLitArea({ rect, toLight, altitude: light.altitude, floor: 0, pxPerUnit: ppu, segments: lightWithTop, parallelLit: parallelLitPolygon, Clipper });
    litWalled = [parallelLitPolygon(rect, toLight, lightWithTop)];
  } else {
    const c = { x: light.x * g, y: light.y * g }, dim = light.dim * g, bright = light.bright * g;
    lit = [raySweep(c, lightFull, dim, 720)];
    intensityAt = (x, y) => { const r = Math.hypot(x - c.x, y - c.y); return r <= bright ? 1 : r >= dim ? 0 : 0.5 * (1 - Math.max(0, (r - 0.85 * dim) / (0.15 * dim))); };
  }
  const rooms = geo.litRooms({ lit, walls: [...unionSegs, ...doorways], regions, roomFrom, radius: REACH, sceneRect: rect, minArea: g * g / 64, Clipper, allWalls: unionSegs, doorways });
  const plan = geo.planBounce({ lit, litWalled, rooms, Clipper, cfg: { ...geo.DEFAULTS, on: true }, minPiece: g * g / 2, wholeRooms: true, intensityAt, sampleStep: g / 2 });
  return { lit, rooms, plan };
}

/** Per room: the strongest bounce whose area starts in it, and how much of the room is directly lit. */
export function perRoom({ lit, plan }) {
  const out = {};
  for (const r of B.rooms) {
    const poly = roomPoly(r.id), area = geo.polygonArea(poly);
    const litIn = geo.clip("intersection", lit, [poly], Clipper).reduce((a, q) => a + Math.abs(geo.polygonArea(q)), 0);
    const lifts = plan.filter(b => roomOfPoint(b.origin.x, b.origin.y) === r.id).map(b => b.lift);
    out[r.id] = { lift: lifts.length ? Math.max(...lifts) : 0, litShare: litIn / area };
  }
  return out;
}
