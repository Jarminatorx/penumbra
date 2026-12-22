// x, y are canvas pixels (y down); z is height in pixels. The local frame has its origin on the floor below the
// light, with the light at (0, 0, h).

import { circle, pairs } from "./polygon.js";

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// The beam's frame, or null when the light is not above the target's floor. axis is the unit vector light → target;
// tilt is radians from straight down; azimuth is the screen angle the beam leans towards (0 = east, π/2 = south).
function spotFrame({ lx, ly, lz, tx, ty, tz }) {
  const h = lz - tz;
  if (!(h > 0)) return null;
  const d = [tx - lx, ty - ly, -h];
  const len = Math.hypot(d[0], d[1], d[2]);
  const axis = d.map(v => v / len);
  // u = axis × up, horizontal and across the beam; a beam pointing straight down takes any horizontal.
  let u = [axis[1], -axis[0], 0];
  const ul = Math.hypot(u[0], u[1]);
  u = ul < 1e-9 ? [1, 0, 0] : u.map(v => v / ul);
  const w = cross(axis, u);
  return {
    h, axis, u, w,
    targetDist: len,
    tilt: Math.acos(Math.min(1, -axis[2])),
    azimuth: Math.atan2(d[1], d[0])
  };
}

// Where a cone of half-angle `half` (radians) meets the floor, in local coordinates, convex, positive orientation.
// Past tilt + half = 90° the cone never closes on the floor, so `range` caps the pool.
function footprintLocal(frame, half, range, n = 96) {
  if (!frame || !(half > 0) || !(range > 0)) return [];
  half = Math.min(half, Math.PI / 2 - 1e-6);
  const { h, axis: a, u, w } = frame;
  const far = range * 10;   // stand-in for "infinitely far"; the disk clip trims it
  const c = Math.cos(half), s = Math.sin(half);
  const raw = [];
  for (let i = 0; i < n; i++) {
    const phi = 2 * Math.PI * i / n;
    const cp = Math.cos(phi), sp = Math.sin(phi);
    const d = [0, 1, 2].map(k => c * a[k] + s * (cp * u[k] + sp * w[k]));
    const hor = Math.hypot(d[0], d[1]);
    let x, y;
    if (d[2] < -1e-12) {
      const t = h / -d[2];
      x = d[0] * t; y = d[1] * t;
      const r = Math.hypot(x, y);
      if (r > far) { x *= far / r; y *= far / r; }
    } else {
      if (hor < 1e-12) continue;
      x = d[0] / hor * far; y = d[1] / hor * far;
    }
    raw.push([x, y]);
  }
  if (raw.length < 3) return [];
  return clipConvex(raw, pairs(circle(0, 0, range, n)));
}

// Shoelace area (positive = the orientation Foundry uses).
export function area(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

// Sutherland–Hodgman: clips a simple polygon to a CONVEX one. Split pieces come back as one ring, joined by
// zero-width bridges along the clip boundary.
export function clipConvex(subject, clip) {
  if (subject.length < 3 || clip.length < 3) return [];
  const C = area(clip) < 0 ? [...clip].reverse() : clip;
  let out = area(subject) < 0 ? [...subject].reverse() : subject;
  for (let i = 0; i < C.length && out.length; i++) {
    const [ax, ay] = C[i], [bx, by] = C[(i + 1) % C.length];
    const ex = bx - ax, ey = by - ay;
    const side = ([x, y]) => ex * (y - ay) - ey * (x - ax);   // ≥ 0 inside
    const input = out;
    out = [];
    for (let j = 0; j < input.length; j++) {
      const p = input[j], q = input[(j + 1) % input.length];
      const sp = side(p), sq = side(q);
      if (sp >= 0) out.push(p);
      if ((sp >= 0) !== (sq >= 0)) {
        const t = sp / (sp - sq);
        out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    }
  }
  // Drop repeated points.
  const pts = [];
  for (const p of out) {
    const q = pts[pts.length - 1];
    if (!q || Math.abs(q[0] - p[0]) > 1e-7 || Math.abs(q[1] - p[1]) > 1e-7) pts.push(p);
  }
  while (pts.length > 1) {
    const f = pts[0], l = pts[pts.length - 1];
    if (Math.abs(f[0] - l[0]) > 1e-7 || Math.abs(f[1] - l[1]) > 1e-7) break;
    pts.pop();
  }
  return pts.length >= 3 && Math.abs(area(pts)) > 1e-6 ? pts : [];
}

// Extent of points along a unit direction: {min, max}.
function extent(pts, dx, dy) {
  let min = Infinity, max = -Infinity;
  for (const [x, y] of pts) {
    const t = x * dx + y * dy;
    if (t < min) min = t;
    if (t > max) max = t;
  }
  return { min, max };
}

// Positions and lengths are canvas px (z too); cone is the full angle in degrees; penumbra is degrees outside (+) or
// inside (−) the cone edge. Returns world coordinates; length and width are the pool along and across the beam.
export function spotGeometry(p) {
  const frame = spotFrame(p);
  if (!frame) return null;
  const halfCone = Math.max(0.05, p.cone / 2) * Math.PI / 180;
  const pen = (Number(p.penumbra) || 0) * Math.PI / 180;
  const inner = Math.max(1e-4, pen < 0 ? halfCone + pen : halfCone);
  const outer = Math.min(Math.PI / 2 - 1e-4, Math.max(inner + 1e-4, pen > 0 ? halfCone + pen : halfCone));
  const outerLocal = footprintLocal(frame, outer, p.range);
  if (outerLocal.length < 3) return null;
  const innerLocal = footprintLocal(frame, inner, p.range);
  const radius = Math.max(...outerLocal.map(([x, y]) => Math.hypot(x, y)));
  const dx = Math.cos(frame.azimuth), dy = Math.sin(frame.azimuth);
  const along = extent(outerLocal, dx, dy), across = extent(outerLocal, -dy, dx);
  const toWorld = pts => pts.map(([x, y]) => [x + p.lx, y + p.ly]);
  return {
    frame, inner, outer,
    outerPts: toWorld(outerLocal),
    innerPts: toWorld(innerLocal),
    radius,
    range: p.range,
    length: along.max - along.min,
    width: across.max - across.min
  };
}
