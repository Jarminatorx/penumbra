// The soft edge of a roof's shadow under a far light. A floor point looks up at the bulb through a small oval of the
// roof's plane; the share of it that the roof fills is hidden. In disc units (sigma across, tau up, from the bulb's
// middle) a straight edge stays straight, so the share is whether the roof fills the middle, less each edge's slice.
// The walls' own soft tops are cut from the same disc, so a wall that ends at a roof and the roof hide it all between them.

import { convexHull, cross, fromPath, offset, positive, segDistance, toPath } from "../polygon.js";

// The furthest (px) a soft edge reaches along the floor, for a bulb so low that its edge would never end.
const MAX_REACH = 2e4;
// Nearer an edge than this (px), which side a point is on follows the roof's fill, so the two never disagree.
const ON_EDGE = 1e-6;

// How a point h px under a roof sees it: `run`, how far along the floor the middle ray gets there; `rise`, the bulb's
// height; r and D, the bulb's radius and distance.
export function roofView({ dir, z, floor, r }, h) {
  const rise = Math.max(1e-6, z - floor), D = dir[2], run = h * D / rise;
  const far = rise > r ? Math.min(run + MAX_REACH, run * rise / (rise - r)) : run + MAX_REACH;
  return { dx: dir[0], dy: dir[1], D, rise, run, r: Math.max(r, 1e-6 * D), near: run * rise / (rise + r), far };
}

// The share of the unit disc between the directions to a and b and beyond the line through them.
function sliceBeyond(ax, ay, bx, by) {
  const ex = bx - ax, ey = by - ay, len = Math.hypot(ex, ey);
  if (len < 1e-9) return 0;
  const d = Math.abs(cross(ax, ay, bx, by)) / len;
  if (d >= 1) return 0;
  const half = Math.sqrt(1 - d * d), part = u => { const at = Math.min(half, Math.max(-half, u)); return Math.atan2(at, d) - d * at; };
  return (part((bx * ex + by * ey) / len) - part((ax * ex + ay * ey) / len)) / (2 * Math.PI);
}

// The share of the bulb a roof hides from the point whose middle ray meets its plane at (x, y). `edges` are flat
// [ax, ay, bx, by] with the roof on the side where cross(b - a, p - a) > 0; `solid` whether (x, y) is in the roof.
export function roofCover(edges, view, x, y, solid) {
  const { dx, dy, D, rise, run, r } = view, reach = Math.max(view.far - run, view.far * r / D);
  let share = solid ? 1 : 0;
  for (const [ax, ay, bx, by] of edges) {
    const dist = segDistance(x, y, ax, ay, bx, by);
    if (dist > reach) continue;
    // Each end's distance along the light from the middle ray, and across it.
    let da = (ax - x) * dx + (ay - y) * dy, db = (bx - x) * dx + (by - y) * dy;
    let la = (ay - y) * dx - (ax - x) * dy, lb = (by - y) * dx - (bx - x) * dy;
    const min = view.near / 2 - run;
    if (da < min && db < min) continue;
    if (da < min) { la += (lb - la) * (min - da) / (db - da); da = min; }
    else if (db < min) { lb += (la - lb) * (min - db) / (da - db); db = min; }
    const slice = sliceBeyond(la * D / ((run + da) * r), -da * rise / ((run + da) * r), lb * D / ((run + db) * r), -db * rise / ((run + db) * r));
    const inner = dist < ON_EDGE ? solid : cross(bx - ax, by - ay, x - ax, y - ay) > 0;
    share += inner ? -slice : slice;
  }
  return Math.min(1, Math.max(0, share));
}

// The floor an edge's soft shadow can reach, as [[x, y], …].
export function edgeReach([ax, ay, bx, by], { dx, dy, D, r, near, far }) {
  const points = [];
  for (const [x, y] of [[ax, ay], [bx, by]]) for (const a of [near - 1, far + 1]) for (const side of [-1, 1]) {
    const across = side * (far * r / D + 1);
    points.push([x - dx * a - dy * across, y - dy * a + dx * across]);
  }
  return convexHull(points);
}

// A hole grown by what the bulb sees round its rim, kept to its roof: [flat polygons]. Without Clipper, the hole alone.
export function holeReach(hole, outer, { dx, dy, D, r, run, far }, Clipper) {
  const across = far * r / D, along = Math.max(far - run, across), k = along / Math.max(across, 1e-9);
  if (!Clipper || along < 0.05) return [hole];
  // In a space stretched across the light, the oval is a circle.
  const to = flat => flat.map((v, i) => (i % 2 ? (v * dx - flat[i - 1] * dy) * k : v * dx + flat[i + 1] * dy));
  const back = flat => flat.map((v, i) => (i % 2 ? flat[i - 1] * dy + v / k * dx : v * dx - flat[i + 1] / k * dy));
  const path = flat => positive(toPath(to(flat)), Clipper);
  const C = Clipper.Clipper, kept = new Clipper.Paths(), clip = new C();
  clip.AddPaths(offset([path(hole)], along, Clipper).filter(p => C.Orientation(p)), Clipper.PolyType.ptSubject, true);
  clip.AddPath(path(outer), Clipper.PolyType.ptClip, true);
  clip.Execute(Clipper.ClipType.ctIntersection, kept, Clipper.PolyFillType.pftNonZero, Clipper.PolyFillType.pftNonZero);
  const out = kept.filter(p => C.Orientation(p)).map(p => back(fromPath(p)));
  return out.length ? out : [hole];
}

// roofCover's slices, one edge at a time: what an edge adds goes in green, what it takes away in blue. uFill holds the
// roof's hard shadow. Mirrors sliceBeyond and roofCover.
export const ROOF_EDGE_FRAG = `
precision highp float;
varying vec2 vUv;
varying vec2 vPos;
varying vec4 vEdge;
uniform sampler2D uFill;
uniform vec3 uFar;    // unit direction to the light, its distance
uniform vec4 uView;   // run, rise, bulb radius, the nearest depth looked at
float part(float u, float d, float reach) {
  float at = clamp(u, -reach, reach);
  return atan(at, d) - d * at;
}
void main() {
  vec2 p = vPos + uFar.xy * uView.x, a = vEdge.xy - p, b = vEdge.zw - p, e = vEdge.zw - vEdge.xy;
  vec2 ends = vec2(dot(a, uFar.xy), dot(b, uFar.xy));
  vec2 lats = vec2(uFar.x * a.y - uFar.y * a.x, uFar.x * b.y - uFar.y * b.x);
  float low = uView.w - uView.x;
  if (max(ends.x, ends.y) < low) discard;
  if (ends.x < low) { lats.x += (lats.y - lats.x) * (low - ends.x) / (ends.y - ends.x); ends.x = low; }
  else if (ends.y < low) { lats.y += (lats.x - lats.y) * (low - ends.y) / (ends.x - ends.y); ends.y = low; }
  vec2 k = 1.0 / ((uView.x + ends) * uView.z);
  vec2 A = vec2(lats.x * uFar.z, -ends.x * uView.y) * k.x, B = vec2(lats.y * uFar.z, -ends.y * uView.y) * k.y, E = B - A;
  float len = length(E);
  if (len < 1e-9) discard;
  float d = abs(A.x * B.y - A.y * B.x) / len;
  if (d >= 1.0) discard;
  float reach = sqrt(1.0 - d * d);
  float slice = (part(dot(B, E) / len, d, reach) - part(dot(A, E) / len, d, reach)) / 6.28318530718;
  // On the edge itself the hard shadow says which side this is: rounding here could say the other.
  float off = (e.y * a.x - e.x * a.y) / length(e), t = -dot(a, e) / dot(e, e);
  bool inner = abs(off) < 0.05 && t >= 0.0 && t <= 1.0 ? texture2D(uFill, vUv).r > 0.5 : off > 0.0;
  gl_FragColor = inner ? vec4(0.0, 0.0, slice, 0.0) : vec4(0.0, slice, 0.0, 0.0);
}`;
