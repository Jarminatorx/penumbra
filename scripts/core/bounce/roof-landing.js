// Where a directional light lands with roofs over the floor: its landing without them, less their shadows, plus what
// comes in through their holes. Hard edges, as every landing has.

import { castRoofs } from "../soft-shadows/roofs.js";
import { clip, directionalLitArea } from "./geometry.js";

function boxOf(polys) {
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const p of polys) for (let i = 0; i < p.length; i += 2) {
    box.x0 = Math.min(box.x0, p[i]); box.x1 = Math.max(box.x1, p[i]);
    box.y0 = Math.min(box.y0, p[i + 1]); box.y1 = Math.max(box.y1, p[i + 1]);
  }
  return box;
}

// The walls light meets on its way through a roof's holes: those below end at the roof, those that start at it or above
// keep their height (core/soft-shadows/roofs.js, wallsBy).
function wallsUnder(segments, cap, { x0, y0, x1, y1 }) {
  const near = s => Math.max(s.ax, s.bx) >= x0 && Math.min(s.ax, s.bx) <= x1 && Math.max(s.ay, s.by) >= y0 && Math.min(s.ay, s.by) <= y1;
  return segments.flatMap(s => {
    if (Number.isFinite(s.bottom) && s.bottom >= cap) return [s];
    return near(s) ? [{ ...s, top: Number.isFinite(s.top) ? Math.min(s.top, cap) : cap }] : [];
  });
}

// `surfaces`: { elevation, rings } over the floor; the rest as directionalLitArea takes it.
export function directionalLanding({ surfaces = [], ...light }) {
  const { Clipper, pxPerUnit, floor = 0, toLight, altitude } = light;
  let lit = directionalLitArea(light);
  if (!surfaces.length) return lit;
  const t = toLight * Math.PI / 180, D = 1e6;
  const sun = { dir: [Math.cos(t), Math.sin(t), D], z: floor * pxPerUnit + D * Math.tan(altitude * Math.PI / 180), floor: floor * pxPerUnit, r: 0 };
  const { solids, openings } = castRoofs(surfaces.map(s => ({ z: s.elevation * pxPerUnit, rings: s.rings })), sun, [], Clipper);
  for (const { cap, patches, holes } of openings) {
    const through = directionalLitArea({ ...light, segments: wallsUnder(light.segments, cap / pxPerUnit, boxOf([...holes, ...patches])) });
    // The two never overlap, so side by side they are one set.
    lit = [...clip("difference", lit, patches, Clipper), ...clip("intersection", through, patches, Clipper)];
  }
  for (const { pieces } of solids) for (const { outer, holes } of pieces) {
    lit = clip("difference", lit, holes.length ? clip("difference", [outer], holes, Clipper) : [outer], Clipper);
  }
  return lit;
}
