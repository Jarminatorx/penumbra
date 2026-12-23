// The soft edge of a roof's shadow. The rays from a floor point to the bulb cross the roof's plane in a circle, and the
// share of that circle the roof fills is hidden. The share is whether the roof fills the circle's middle, less each
// edge's slice. The bulb is the same level disc that a wall's soft top is cut from (geometry.js), so a wall that ends at a
// roof and the roof hide all of it between them, at any height of the light.

import { convexHull, cross, fromPath, offset, positive, segDistance, toPath } from "../polygon.js";

// A lamp nearer to a roof than this (px) counts as this far above it.
const LEAST_GAP = 4;
// Nearer an edge than this (px), which side a point is on follows the roof's fill, so the two never disagree.
const ON_EDGE = 1e-6;

// The height a light counts as having over a roof at height top.
export const heightOver = (light, top) => (light.dir ? light.z : Math.max(light.z, top + LEAST_GAP));

// How a roof at height top (px) lies between the light and the plane at height z. A point q of the roof falls on that
// plane at q * grow - (ox, oy), and rho is the circle's radius on the roof.
export function roofView(light, top, z = light.floor) {
  const { dir, r } = light, height = Math.max(1e-6, heightOver(light, top) - z);
  const part = (top - z) / height, rho = Math.max(1e-6, r * part);
  if (dir) return { grow: 1, ox: dir[0] * dir[2] * part, oy: dir[1] * dir[2] * part, rho };
  const grow = 1 / (1 - part);
  return { grow, ox: light.x * part * grow, oy: light.y * part * grow, rho };
}

// A flat ring or a list of points on the roof, on the plane below.
export const onFloor = (flat, { grow, ox, oy }) => flat.map((v, i) => v * grow - (i % 2 ? oy : ox));

// Where the middle ray from (x, y) meets the roof.
export const onRoof = (x, y, { grow, ox, oy }) => [(x + ox) / grow, (y + oy) / grow];

// The share of the unit disc between the directions to a and b and beyond the line through them.
function sliceBeyond(ax, ay, bx, by) {
  const ex = bx - ax, ey = by - ay, len = Math.hypot(ex, ey);
  if (len < 1e-9) return 0;
  const d = Math.abs(cross(ax, ay, bx, by)) / len;
  if (d >= 1) return 0;
  const half = Math.sqrt(1 - d * d), part = u => { const at = Math.min(half, Math.max(-half, u)); return Math.atan2(at, d) - d * at; };
  return (part((bx * ex + by * ey) / len) - part((ax * ex + ay * ey) / len)) / (2 * Math.PI);
}

// The share of the circle round (x, y) that a roof fills. `edges` are [ax, ay, bx, by] with the roof on the side where
// cross(b - a, p - a) > 0; `solid` whether (x, y) is in the roof.
export function roofCover(edges, rho, x, y, solid) {
  let share = solid ? 1 : 0;
  for (const [ax, ay, bx, by] of edges) {
    const dist = segDistance(x, y, ax, ay, bx, by);
    if (dist >= rho) continue;
    const slice = sliceBeyond((ax - x) / rho, (ay - y) / rho, (bx - x) / rho, (by - y) / rho);
    const inner = dist < ON_EDGE ? solid : cross(bx - ax, by - ay, x - ax, y - ay) > 0;
    share += inner ? -slice : slice;
  }
  return Math.min(1, Math.max(0, share));
}

// The floor an edge's soft shadow can reach, as [[x, y], …].
export function edgeReach([ax, ay, bx, by], view) {
  const points = [], by1 = view.rho + 1 / view.grow;
  for (const [x, y] of [[ax, ay], [bx, by]]) for (const sx of [-by1, by1]) for (const sy of [-by1, by1]) points.push(onFloor([x + sx, y + sy], view));
  return convexHull(points);
}

// A hole grown by what the bulb sees round its rim, kept to its roof: [flat polygons]. Without Clipper, the hole alone.
export function holeReach(hole, outer, rho, Clipper) {
  if (!Clipper || rho < 0.01) return [hole];
  const C = Clipper.Clipper, kept = new Clipper.Paths(), clip = new C(), path = flat => positive(toPath(flat), Clipper);
  clip.AddPaths(offset([path(hole)], rho, Clipper).filter(p => C.Orientation(p)), Clipper.PolyType.ptSubject, true);
  clip.AddPath(path(outer), Clipper.PolyType.ptClip, true);
  clip.Execute(Clipper.ClipType.ctIntersection, kept, Clipper.PolyFillType.pftNonZero, Clipper.PolyFillType.pftNonZero);
  const out = kept.filter(p => C.Orientation(p)).map(fromPath);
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
uniform vec4 uView;   // roofView's ox, oy, grow, rho
float part(float u, float d, float reach) {
  float at = clamp(u, -reach, reach);
  return atan(at, d) - d * at;
}
void main() {
  vec2 p = (vPos + uView.xy) / uView.z, a = vEdge.xy - p, e = vEdge.zw - vEdge.xy;
  vec2 A = a / uView.w, B = (vEdge.zw - p) / uView.w, E = B - A;
  float len = length(E);
  if (len < 1e-9) discard;
  float d = abs(A.x * B.y - A.y * B.x) / len;
  if (d >= 1.0) discard;
  float reach = sqrt(1.0 - d * d);
  float slice = (part(dot(B, E) / len, d, reach) - part(dot(A, E) / len, d, reach)) / 6.28318530718;
  // On the edge itself the hard shadow says which side this is: rounding here could say the other.
  float off = (e.y * a.x - e.x * a.y) / length(e), t = -dot(a, e) / dot(e, e);
  bool inner = abs(off) < max(0.05 / uView.z, 0.002) && t >= 0.0 && t <= 1.0 ? texture2D(uFill, vUv).r > 0.5 : off > 0.0;
  gl_FragColor = inner ? vec4(0.0, 0.0, slice, 0.0) : vec4(0.0, slice, 0.0, 0.0);
}`;
