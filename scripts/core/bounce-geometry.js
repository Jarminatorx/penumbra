/**
 * Penumbra – Bounce: pure geometry.
 *
 * PURE: no Foundry globals, no DOM, no canvas. Clipper (clipper-lib, Foundry's
 * ClipperLib global) is passed in where it's needed. Node-tested
 * (test/unit/bounce-geometry.test.js).
 *
 * Polygon helpers, Clipper operations, wall cuts, and where a directional
 * light lands (directionalLitArea): its parallel lit area for the walls that
 * reach the sky, minus each lower wall's shadow band (its height ÷
 * tan(altitude) long). bounce-simple.js plans the bounce from these.
 */

export const DEFAULTS = { on: false, strength: 0.5 };

/* -------------------------------------------- */
/*  Polygons                                    */
/* -------------------------------------------- */

/** Polygon area (absolute), flat [x0, y0, x1, y1, …]. */
export function polygonArea(flat) {
  let a = 0;
  for (let i = 0, j = flat.length - 2; i < flat.length; j = i, i += 2) a += flat[j] * flat[i + 1] - flat[i] * flat[j + 1];
  return Math.abs(a) / 2;
}

/** Area-weighted centroid of a flat polygon (its first vertex if degenerate). */
export function polygonCentroid(flat) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = flat.length - 2; i < flat.length; j = i, i += 2) {
    const f = flat[j] * flat[i + 1] - flat[i] * flat[j + 1];
    a += f; cx += (flat[j] + flat[i]) * f; cy += (flat[j + 1] + flat[i + 1]) * f;
  }
  if (Math.abs(a) < 1e-9) return { x: flat[0] ?? 0, y: flat[1] ?? 0 };
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

/** Even-odd point in flat polygon. */
export function pointInPolygon(flat, x, y) {
  let inside = false;
  for (let i = 0, j = flat.length - 2; i < flat.length; j = i, i += 2) {
    const xi = flat[i], yi = flat[i + 1], xj = flat[j], yj = flat[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Even-odd over several polygons (outer rings and their holes, as Clipper returns them). */
export function pointInPolygons(polys, x, y) {
  let inside = false;
  for (const p of polys ?? []) if (pointInPolygon(p, x, y)) inside = !inside;
  return inside;
}

function segDist(px, py, ax, ay, bx, by) {
  const ex = bx - ax, ey = by - ay, l2 = ex * ex + ey * ey;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * ex + (py - ay) * ey) / l2)) : 0;
  return Math.hypot(px - ax - t * ex, py - ay - t * ey);
}

/** Distance from a point to a polygon's outline. */
export function edgeDistance(flat, x, y) {
  let d = Infinity;
  for (let i = 0, j = flat.length - 2; i < flat.length; j = i, i += 2) d = Math.min(d, segDist(x, y, flat[j], flat[j + 1], flat[i], flat[i + 1]));
  return d;
}

/**
 * A point well inside a polygon (holes, if any, given as the rest of `polys`):
 * its centroid when that's inside and not hugging an edge, else the sample
 * point furthest from every edge.
 */
export function interiorPoint(flat, holes = []) {
  const polys = [flat, ...holes];
  const inside = (x, y) => pointInPolygons(polys, x, y);
  const clearance = (x, y) => Math.min(...polys.map(p => edgeDistance(p, x, y)));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < flat.length; i += 2) {
    x0 = Math.min(x0, flat[i]); x1 = Math.max(x1, flat[i]); y0 = Math.min(y0, flat[i + 1]); y1 = Math.max(y1, flat[i + 1]);
  }
  const c = polygonCentroid(flat);
  const size = Math.min(x1 - x0, y1 - y0);
  if (inside(c.x, c.y) && clearance(c.x, c.y) >= 0.2 * size) return c;
  let best = inside(c.x, c.y) ? { ...c, d: clearance(c.x, c.y) } : null;
  const N = 12;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = x0 + (i + 0.5) / N * (x1 - x0), y = y0 + (j + 0.5) / N * (y1 - y0);
    if (!inside(x, y)) continue;
    const d = clearance(x, y);
    if (!best || d > best.d) best = { x, y, d };
  }
  return best ? { x: best.x, y: best.y } : { x: flat[0], y: flat[1] };
}

/* -------------------------------------------- */
/*  Clipper                                     */
/* -------------------------------------------- */

const SC = 100;   // Clipper works in integers: 0.01 px

function toPath(flat, Clipper) {
  const p = [];
  for (let i = 0; i + 1 < flat.length; i += 2) p.push({ X: Math.round(flat[i] * SC), Y: Math.round(flat[i + 1] * SC) });
  return p;
}

/**
 * A Clipper boolean of two sets of flat polygons ("intersection",
 * "difference", "union"). Subjects and clips are each filled non-zero, with
 * their outlines oriented as given (so a set from Clipper keeps its holes).
 * Returns flat polygons: outer rings and holes, for even-odd use.
 */
export function clip(op, subjects, clips, Clipper, { clipFill = "evenodd" } = {}) {
  if (!Clipper) return [];
  const types = { intersection: Clipper.ClipType.ctIntersection, difference: Clipper.ClipType.ctDifference, union: Clipper.ClipType.ctUnion };
  const c = new Clipper.Clipper();
  const EO = Clipper.PolyFillType.pftEvenOdd, NZ = Clipper.PolyFillType.pftNonZero;
  // Shapes filled non-zero are simple outlines: wind them all the same way, so overlaps add up.
  const orient = p => { if (!Clipper.Clipper.Orientation(p)) p.reverse(); return p; };
  const subs = (subjects ?? []).filter(f => f?.length >= 6).map(f => toPath(f, Clipper)).map(p => (op === "union" ? orient(p) : p));
  const cls = (clips ?? []).filter(f => f?.length >= 6).map(f => toPath(f, Clipper)).map(p => (clipFill === "nonzero" ? orient(p) : p));
  if (!subs.length) return [];
  c.AddPaths(subs, Clipper.PolyType.ptSubject, true);
  if (cls.length) c.AddPaths(cls, Clipper.PolyType.ptClip, true);
  const sol = new Clipper.Paths();
  // Union: overlapping shapes merge (non-zero). Otherwise outer rings and holes (even-odd).
  c.Execute(types[op], sol, op === "union" ? NZ : EO, op === "union" || clipFill === "nonzero" ? NZ : EO);
  return sol.map(p => p.flatMap(q => [q.X / SC, q.Y / SC])).filter(f => f.length >= 6);
}

/** Area of a set of polygons with holes (even-odd: holes subtract). */
export function polysArea(polys) {
  let a = 0;
  for (const p of polys ?? []) {
    let s = 0;
    for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) s += p[j] * p[i + 1] - p[i] * p[j + 1];
    a += s / 2;
  }
  return Math.abs(a);
}

/**
 * Split a Clipper result (outer rings and holes) into separate pieces: each
 * outer ring with the holes inside it. Orientation tells them apart.
 */
export function pieces(polys) {
  const signed = p => { let s = 0; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) s += p[j] * p[i + 1] - p[i] * p[j + 1]; return s / 2; };
  if (!polys?.length) return [];
  const withArea = polys.map(p => ({ p, a: signed(p) }));
  // The orientation of the biggest ring is "outer".
  const outerSign = Math.sign(withArea.reduce((m, x) => (Math.abs(x.a) > Math.abs(m.a) ? x : m)).a) || 1;
  const outers = withArea.filter(x => Math.sign(x.a) === outerSign).map(x => ({ outer: x.p, area: Math.abs(x.a), holes: [] }));
  for (const h of withArea.filter(x => Math.sign(x.a) !== outerSign)) {
    const host = outers.filter(o => pointInPolygon(o.outer, h.p[0], h.p[1])).sort((a, b) => a.area - b.area)[0];
    if (host) { host.holes.push(h.p); host.area -= Math.abs(h.a); }
  }
  return outers;
}

/* -------------------------------------------- */
/*  Where a directional light lands             */
/* -------------------------------------------- */

/** The band a wall's shadow covers on the floor: from where its bottom's shadow falls to where its top's does. */
export function shadowBand(seg, travel, near, far) {
  const { ax, ay, bx, by } = seg;
  return [ax + travel.x * near, ay + travel.y * near, bx + travel.x * near, by + travel.y * near,
    bx + travel.x * far, by + travel.y * far, ax + travel.x * far, ay + travel.y * far];
}

/**
 * Where a directional light lands on the floor, as polygons with holes.
 * - rect: the scene rectangle; toLight: degrees (0 = east, 90 = south), the way to the light;
 *   altitude: degrees above the horizon; floor: the floor's elevation (scene units);
 *   pxPerUnit: pixels per scene unit.
 * - segments: walls that stop light {ax, ay, bx, by, bottom, top} (elevations;
 *   ±Infinity for none); walls that reach the sky go to `parallelLit`
 *   (Directional's parallelLitPolygon), lower ones cast a band.
 */
export function directionalLitArea({ rect, toLight, altitude, floor = 0, pxPerUnit, segments, parallelLit, Clipper }) {
  const t = toLight * Math.PI / 180;
  const travel = { x: -Math.cos(t), y: -Math.sin(t) };
  const tanAlt = Math.tan(Math.min(89.9, Math.max(0.1, altitude)) * Math.PI / 180);
  const tall = [], bands = [];
  for (const s of segments) {
    const bottom = Number.isFinite(s.bottom) ? s.bottom : -Infinity, top = Number.isFinite(s.top) ? s.top : Infinity;
    if (top <= floor) continue;                                  // below the floor: no shadow here
    const near = Math.max(0, bottom - floor) * pxPerUnit / tanAlt;
    if (top === Infinity && near === 0) { tall.push(s); continue; }
    const far = top === Infinity ? Math.hypot(rect.width, rect.height) * 2 : (top - floor) * pxPerUnit / tanAlt;
    // Standing on the floor and casting past the scene's far side: as good as a full-height wall (cheaper).
    if (near === 0 && far >= Math.hypot(rect.width, rect.height)) { tall.push(s); continue; }
    if (far > near + 0.5) bands.push(shadowBand(s, travel, near, far));
  }
  const base = parallelLit(rect, toLight, tall);
  if (!bands.length) return [base];
  return clip("difference", [base], clip("union", bands, [], Clipper), Clipper);
}

/** Thin rectangles along walls (to cut the lit area apart at every wall). */
export function wallCuts(segments, width = 1.5, extend = 0) {
  const out = [];
  for (const s of segments) {
    const ex = s.bx - s.ax, ey = s.by - s.ay, len = Math.hypot(ex, ey);
    if (!(len > 1e-6)) continue;
    const nx = -ey / len * width / 2, ny = ex / len * width / 2;
    const ux = ex / len * (width / 2 + extend), uy = ey / len * (width / 2 + extend);   // a little past each end
    out.push([s.ax - ux + nx, s.ay - uy + ny, s.bx + ux + nx, s.by + uy + ny, s.bx + ux - nx, s.by + uy - ny, s.ax - ux - nx, s.ay - uy - ny]);
  }
  return out;
}
