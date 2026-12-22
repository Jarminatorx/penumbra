// Polygons as flat arrays [x0, y0, x1, y1, …] unless a function says otherwise.

export const cross = (ax, ay, bx, by) => ax * by - ay * bx;

/** Distance from (px, py) to the segment a–b. */
export function segDistance(px, py, ax, ay, bx, by) {
  const ex = bx - ax, ey = by - ay;
  const l2 = ex * ex + ey * ey;
  // 1e-12 mirrors the mask shader's segDist (core/soft-shadows/mask-meshes.js).
  const t = l2 > 1e-12 ? Math.min(1, Math.max(0, ((px - ax) * ex + (py - ay) * ey) / l2)) : 0;
  return Math.hypot(ax + ex * t - px, ay + ey * t - py);
}

/** Even-odd test of (x, y) in a polygon. */
export function pointInPolygon(flat, x, y) {
  let inside = false;
  for (let i = 0, j = flat.length - 2; i < flat.length; j = i, i += 2) {
    const xi = flat[i], yi = flat[i + 1], xj = flat[j], yj = flat[j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** A polygon's area, whichever way it winds. */
export function polygonArea(flat) {
  let a = 0;
  for (let i = 0, j = flat.length - 2; i < flat.length; j = i, i += 2) a += flat[j] * flat[i + 1] - flat[i] * flat[j + 1];
  return Math.abs(a) / 2;
}

/** A regular n-gon round (cx, cy). */
export function circle(cx, cy, r, n = 96) {
  const flat = [];
  for (let i = 0; i < n; i++) {
    const t = 2 * Math.PI * i / n;
    flat.push(cx + r * Math.cos(t), cy + r * Math.sin(t));
  }
  return flat;
}

/** A flat polygon as [[x, y], …]. */
export function pairs(flat) {
  const out = [];
  for (let i = 0; i + 1 < (flat?.length ?? 0); i += 2) out.push([flat[i], flat[i + 1]]);
  return out;
}

/** Convex hull (monotone chain) of [[x, y], …], counter-clockwise, with no repeated last point. */
export function convexHull(points) {
  const pts = [...points].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  if (pts.length < 3) return pts;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

// Clipper works in integers: one unit is 0.01 px.
const CLIPPER_SCALE = 100;

/** A flat polygon as a Clipper path. */
export function toPath(flat) {
  const path = [];
  for (let i = 0; i + 1 < flat.length; i += 2) path.push({ X: Math.round(flat[i] * CLIPPER_SCALE), Y: Math.round(flat[i + 1] * CLIPPER_SCALE) });
  return path;
}

/** A Clipper path as a flat polygon. */
export const fromPath = path => path.flatMap(q => [q.X / CLIPPER_SCALE, q.Y / CLIPPER_SCALE]);

/** A scene point as a Clipper point. */
export const toPathPoint = (x, y) => ({ X: Math.round(x * CLIPPER_SCALE), Y: Math.round(y * CLIPPER_SCALE) });

/** A Clipper path wound the positive way, turned in place. */
export function positive(path, Clipper) {
  if (!Clipper.Clipper.Orientation(path)) path.reverse();
  return path;
}

/** Clipper paths grown by `by` px with mitred corners, or pulled in by a negative `by`. */
export function offset(paths, by, Clipper) {
  const grower = new Clipper.ClipperOffset(2, 0.25 * CLIPPER_SCALE);
  grower.AddPaths(paths, Clipper.JoinType.jtMiter, Clipper.EndType.etClosedPolygon);
  const out = new Clipper.Paths();
  grower.Execute(out, by * CLIPPER_SCALE);
  return out;
}
