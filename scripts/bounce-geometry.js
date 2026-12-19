/**
 * Penumbra – Bounce: pure geometry and colour maths.
 *
 * PURE: no Foundry globals, no DOM, no canvas. Clipper (clipper-lib, Foundry's
 * ClipperLib global) is passed in where it's needed. Node-tested
 * (test/unit/bounce-geometry.test.js).
 *
 * The idea (see NOTES "Bounce"): where light lands inside an enclosed area
 * (a room a directional light gets into through a window or open door, a
 * courtyard it gets into over low walls, a spotlight's pool, a lamp's glow),
 * that patch lights the rest of the area a little.
 * 1. Where a directional light lands (directionalLitArea): its parallel lit area for
 *    the walls that reach the sky, minus each lower wall's shadow band (its
 *    height ÷ tan(altitude) long).
 * 2. The lit area is cut along every wall, so each piece lies on one side of
 *    each wall, and each piece is looked up in "regions": Foundry's movement
 *    sweep from a point inside it. A region that closes (doesn't reach the
 *    sweep's limit or the scene's edge) is an enclosed area; the rest is
 *    outdoors. Regions only depend on walls, so they're kept until walls change.
 * 3. Per enclosed area: the lift (its lit share, the floor's brightness,
 *    Strength, Lift) and tint (the floor's colour under the light, Floor
 *    blend), and the parts of it NOT lit get it (the light patch keeps its
 *    own light, not light + bounce).
 */

export const DEFAULTS = { on: false, strength: 0.5, floorBlend: 1, saturation: 1, toe: 0.3 };

/** Directional light landing in an area open to the sky (over its walls, not through openings): this share of its bounce escapes upwards. */
export const SKY_LOSS = 0.5;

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
/*  1. Where a directional light lands          */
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

/* -------------------------------------------- */
/*  2. Enclosed areas                           */
/* -------------------------------------------- */

/**
 * Is a sweep polygon closed off (a room, a courtyard) rather than outdoors? It
 * isn't if it runs into the sweep's limit along more than `maxOpen` of its
 * outline, or along the scene's edge (the scene's border isn't a wall).
 */
export function isEnclosed(flat, origin, radius, sceneRect = null, { tol = 0.01, maxOpen = 0.1, edgeTol = 2 } = {}) {
  if (!(flat?.length >= 6) || !(radius > 0)) return false;
  let open = 0, total = 0;
  const atLimit = (x, y) => Math.abs(Math.hypot(x - origin.x, y - origin.y) - radius) <= radius * tol;
  // On the scene's edge, or beyond it (in the padding: Foundry's movement sweep can stop at the canvas's
  // outer edge instead): open ground, not a wall.
  const onEdge = (x, y) => sceneRect && (x <= sceneRect.x + edgeTol || y <= sceneRect.y + edgeTol
    || x >= sceneRect.x + sceneRect.width - edgeTol || y >= sceneRect.y + sceneRect.height - edgeTol);
  for (let i = 0, j = flat.length - 2; i < flat.length; j = i, i += 2) {
    const len = Math.hypot(flat[i] - flat[j], flat[i + 1] - flat[j + 1]);
    total += len;
    const lim = atLimit(flat[i], flat[i + 1]) && atLimit(flat[j], flat[j + 1]);
    const edge = onEdge(flat[i], flat[i + 1]) && onEdge(flat[j], flat[j + 1]);
    if (lim || edge) open += len;
  }
  return total > 0 && open / total <= maxOpen;
}

/**
 * How enclosed a sweep polygon is, 0–1: the share of its outline that's wall
 * (not the sweep's limit, not the scene's edge), eased: a room or courtyard
 * ≈ 1, a cave with an open door (a wedge of sightline escaping) a little less,
 * open ground 0. A weight, not a yes / no: an area seen from a slightly
 * different point changes its bounce a little, never on / off.
 */
export function enclosureWeight(flat, origin, radius, sceneRect = null, { tol = 0.01, edgeTol = 2, lo = 0.6, hi = 0.92, walls = null, wallTol = 2, angLo = 0.85, angHi = 0.97, near = radius * 0.4 } = {}) {
  if (!(flat?.length >= 6) || !(radius > 0)) return 0;
  // With the walls known, only outline that lies on a wall counts as wall: a sightline polygon's other sides
  // are rays past a wall's corner (shadow edges), open air that used to count as wall (open ground beside a
  // few walls came out "enclosed").
  if (walls?.length) return wallShareWeight(flat, walls, wallTol, angLo, angHi, origin, near);
  let open = 0, total = 0;
  const atLimit = (x, y) => Math.abs(Math.hypot(x - origin.x, y - origin.y) - radius) <= radius * tol;
  const onEdge = (x, y) => sceneRect && (x <= sceneRect.x + edgeTol || y <= sceneRect.y + edgeTol
    || x >= sceneRect.x + sceneRect.width - edgeTol || y >= sceneRect.y + sceneRect.height - edgeTol);
  for (let i = 0, j = flat.length - 2; i < flat.length; j = i, i += 2) {
    const len = Math.hypot(flat[i] - flat[j], flat[i + 1] - flat[j + 1]);
    total += len;
    if ((atLimit(flat[i], flat[i + 1]) && atLimit(flat[j], flat[j + 1])) || (onEdge(flat[i], flat[i + 1]) && onEdge(flat[j], flat[j + 1]))) open += len;
  }
  if (!(total > 0)) return 0;
  const w = 1 - open / total;
  const t = Math.min(1, Math.max(0, (w - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

/**
 * How much of where light lands (the patches) is in sight from each point of
 * an area, 0–1, past the area's outline (walls: [ax, ay, bx, by]): five points
 * per patch (its centre and four round it, for soft edges), weighted by the
 * patch. Worked out on a coarse grid (at most 48 × 48), smoothed, and read
 * back bilinearly. Returns vis(x, y).
 */
export function patchVisibility({ n, x0, y0, span, walls, patches }) {
  const m = Math.max(8, Math.min(48, n));
  const step = span / m;
  const pts = [];
  for (const p of patches) {
    const r = Math.max(1, p.r * 0.6);
    for (const [dx, dy] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) pts.push({ x: p.x + dx, y: p.y + dy, w: p.w / 5 });
  }
  const wsum = pts.reduce((a, q) => a + q.w, 0) || 1;
  const crosses = (ax, ay, bx, by, [cx, cy, dx, dy]) => {
    const d = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
    if (Math.abs(d) < 1e-9) return false;
    const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / d;
    const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / d;
    return t > 1e-4 && t < 1 - 1e-4 && u > 1e-4 && u < 1 - 1e-4;
  };
  let grid = new Float32Array(m * m);
  for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
    const x = x0 + (i + 0.5) * step, y = y0 + (j + 0.5) * step;
    let seen = 0;
    for (const q of pts) if (!walls.some(w => crosses(x, y, q.x, q.y, w))) seen += q.w;
    grid[j * m + i] = seen / wsum;
  }
  // One box blur: no hard edge where a corner hides the patch.
  const blurred = new Float32Array(m * m);
  for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
    let s = 0, c = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const ii = i + a, jj = j + b;
      if (ii < 0 || jj < 0 || ii >= m || jj >= m) continue;
      s += grid[jj * m + ii]; c++;
    }
    blurred[j * m + i] = s / c;
  }
  grid = blurred;
  return (x, y) => {
    const fx = Math.min(m - 1, Math.max(0, (x - x0) / step - 0.5)), fy = Math.min(m - 1, Math.max(0, (y - y0) / step - 0.5));
    const i = Math.floor(fx), j = Math.floor(fy), i1 = Math.min(m - 1, i + 1), j1 = Math.min(m - 1, j + 1);
    const tx = fx - i, ty = fy - j;
    const g = (a, b) => grid[b * m + a];
    return (g(i, j) * (1 - tx) + g(i1, j) * tx) * (1 - ty) + (g(i, j1) * (1 - tx) + g(i1, j1) * tx) * ty;
  };
}

/**
 * How much of the view round `origin` is closed by walls within `near` of it:
 * the angle each outline edge spans as seen from the origin, counted when the
 * edge lies on a wall (its midpoint within `tol` of one) no further than
 * `near`; as a share of the full turn, eased lo → hi. An angle, not a length:
 * a view escaping through an open door is a narrow wedge whose long ray sides
 * span almost no angle (by length they outweighed the whole cave and it came
 * out open); walls far off don't close anything in.
 */
function wallShareWeight(flat, walls, tol, lo, hi, origin, near = Infinity) {
  // Walls bucketed on a coarse grid: a sweep outline has hundreds of segments, a scene hundreds of walls.
  const cell = 200, buckets = new Map();
  const key = (i, j) => `${i},${j}`;
  for (const w of walls) {
    const i0 = Math.floor((Math.min(w.ax, w.bx) - tol) / cell), i1 = Math.floor((Math.max(w.ax, w.bx) + tol) / cell);
    const j0 = Math.floor((Math.min(w.ay, w.by) - tol) / cell), j1 = Math.floor((Math.max(w.ay, w.by) + tol) / cell);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const k = key(i, j); let b = buckets.get(k); if (!b) buckets.set(k, b = []); b.push(w); }
  }
  const onWall = (x, y) => {
    for (const w of buckets.get(key(Math.floor(x / cell), Math.floor(y / cell))) ?? []) {
      const ex = w.bx - w.ax, ey = w.by - w.ay, L2 = ex * ex + ey * ey;
      const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - w.ax) * ex + (y - w.ay) * ey) / L2)) : 0;
      if (Math.hypot(x - (w.ax + t * ex), y - (w.ay + t * ey)) <= tol) return true;
    }
    return false;
  };
  let closed = 0;
  for (let i = 0, j = flat.length - 2; i < flat.length; j = i, i += 2) {
    const ax = flat[j] - origin.x, ay = flat[j + 1] - origin.y, bx = flat[i] - origin.x, by = flat[i + 1] - origin.y;
    const ang = Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
    if (!(ang > 0)) continue;
    const mx = (flat[i] + flat[j]) / 2, my = (flat[i + 1] + flat[j + 1]) / 2;
    if (Math.hypot(mx - origin.x, my - origin.y) <= near && onWall(mx, my)) closed += ang;
  }
  const share = Math.min(1, closed / (2 * Math.PI));
  const t = Math.min(1, Math.max(0, (share - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

/**
 * A view's escapes trimmed: what's in sight through an open door or a gap
 * runs on in a long wedge (light spills through, but the area isn't the
 * outdoors beyond). The view is cut to a disc round where it was seen from,
 * reaching a little past the furthest wall that closes it in.
 */
function trimEscapes(poly, q, walls, Clipper, doorways = []) {
  let far = 0;
  const onWall = (x, y) => walls.some(w => {
    const ex = w.bx - w.ax, ey = w.by - w.ay, L2 = ex * ex + ey * ey;
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - w.ax) * ex + (y - w.ay) * ey) / L2)) : 0;
    return Math.hypot(x - (w.ax + t * ex), y - (w.ay + t * ey)) <= 2;
  });
  // Also the typical distance to the walls that close it in (angle-weighted median): a view that's mostly
  // close walls plus a few far ones through gaps is cut near the close ones.
  const seen = [];
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const mx = (poly[i] + poly[j]) / 2, my = (poly[i + 1] + poly[j + 1]) / 2;
    if (!onWall(mx, my)) continue;
    far = Math.max(far, Math.hypot(poly[i] - q.x, poly[i + 1] - q.y), Math.hypot(poly[j] - q.x, poly[j + 1] - q.y));
    const ax = poly[j] - q.x, ay = poly[j + 1] - q.y, bx = poly[i] - q.x, by = poly[i + 1] - q.y;
    seen.push({ d: Math.hypot(mx - q.x, my - q.y), a: Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by)) });
  }
  if (!(far > 0)) return null;
  seen.sort((a, b) => a.d - b.d);
  const half = seen.reduce((t, e) => t + e.a, 0) / 2;
  let acc = 0, median = far;
  for (const e of seen) { acc += e.a; if (acc >= half) { median = e.d; break; } }
  const R = Math.min(far * 1.1, Math.max(median * 4, 1)), disc = [];
  for (let k = 0; k < 48; k++) { const t = 2 * Math.PI * k / 48; disc.push(q.x + R * Math.cos(t), q.y + R * Math.sin(t)); }
  let cut = clip("intersection", [poly], [disc], Clipper);
  // Doorways too (open or closed): what's seen through one is the next room or the outdoors, not this area
  // (a thin stick of bounce stuck out of an open door at every angle).
  // Well past the jambs: a view through a door that grazes a jamb otherwise stays joined at a point.
  if (doorways.length) cut = clip("difference", cut, wallCuts(doorways, 3, 24), Clipper, { clipFill: "nonzero" });
  const parts = pieces(cut);
  if (!parts.length) return null;
  const keep = (parts.find(pt => pointInPolygon(pt.outer, q.x, q.y)) ?? parts.reduce((a, b) => (b.area > a.area ? b : a))).outer;
  // The bounce fades out towards the disc's edge (no hard circle where an area was cut short).
  return { poly: keep, disc: { x: q.x, y: q.y, r: R } };
}

/** Points to look from for a lit piece: its interior point, then a quarter and three quarters along its length (inside it). */
function samplePoints(piece, first) {
  const out = [first];
  const f = piece.outer;
  let a = null, b = null, d = 0;
  // Its longest span (vertices; a piece has few).
  for (let i = 0; i < f.length; i += 2) for (let j = i + 2; j < f.length; j += 2) {
    const dd = Math.hypot(f[i] - f[j], f[i + 1] - f[j + 1]);
    if (dd > d) { d = dd; a = [f[i], f[i + 1]]; b = [f[j], f[j + 1]]; }
  }
  if (!a) return out;
  for (const t of [0.25, 0.75]) {
    const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
    if (pointInPolygon(f, x, y) && !(piece.holes ?? []).some(h => pointInPolygon(h, x, y))) out.push({ x, y });
  }
  return out;
}

/** The widest span of a flat polygon (its convex hull's diameter). */
export function polyDiameter(flat) {
  const pts = [];
  for (let i = 0; i + 1 < flat.length; i += 2) pts.push([flat[i], flat[i + 1]]);
  if (pts.length < 2) return 0;
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const q of pts) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = pts.length - 1; i >= 0; i--) { const q = pts[i]; while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop(); hi.push(q); }
  const hull = lo.slice(0, -1).concat(hi.slice(0, -1));
  let d = 0;
  for (let i = 0; i < hull.length; i++) for (let j = i + 1; j < hull.length; j++) d = Math.max(d, Math.hypot(hull[i][0] - hull[j][0], hull[i][1] - hull[j][1]));
  return d || Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]);
}

/**
 * The enclosed areas a light gets into. `lit`: polygons from directionalLitArea;
 * `walls`: segments that stop movement (the cuts); `regions`: known sweep
 * results [{ poly, enclosed }] (kept between calls while walls stay put,
 * extended here); `roomFrom(point)`: a flat sweep polygon.
 * Returns the enclosed regions that hold some of its light.
 */
/** Areas this enclosed or more are filled in from extra points and merged (fillShadows, addRegion). */
const FILL_MIN = 0.9;
/** The most a fill or a merge may grow an area by. */
const GROW_MAX = 1.35;

export function litRooms({ lit, walls, regions, roomFrom, radius, sceneRect, minArea = 0, Clipper, maxSweeps = 200, allWalls = null, doorways = null, fill = 4 }) {
  // The cuts overlap where walls meet: non-zero.
  const cut = clip("difference", lit, wallCuts(walls), Clipper, { clipFill: "nonzero" });
  const found = new Set();
  let sweeps = 0;
  const pieceKey = q => `${Math.round(q.area)}|${q.outer.slice(0, 4).map(v => Math.round(v)).join(",")}`;
  /** The most enclosed view from up to three points along a piece (or null). */
  const sweepBest = (piece, p) => {
    let best = null;
    for (const q of samplePoints(piece, p)) {
      if (sweeps >= maxSweeps) break;
      sweeps++;
      const poly = roomFrom(q);
      if (!(poly?.length >= 6)) continue;
      const weight = enclosureWeight(poly, q, radius, sceneRect, { walls: allWalls });
      if (!best || weight > best.weight) best = { poly, weight, q };
      if (weight > 0.98) break;
    }
    if (best && allWalls?.length) {
      const t = trimEscapes(best.poly, best.q, allWalls, Clipper, doorways ?? []);
      if (t) { best.poly = t.poly; best.disc = t.disc; }
    }
    // Only clearly enclosed areas (a room, a courtyard): a half-open one filled from more points ran on
    // outdoors through its gaps (0.25.0: big bright patches on open ground).
    if (best && fill > 0 && best.weight >= FILL_MIN) fillShadows(best);
    return best;
  };
  /**
   * The area filled in from a few more points inside it: a sightline from one point has hard wedges
   * behind every pillar, and which point a light's stripe picked flipped them from side to side as it
   * turned (a courtyard's bounce jumped between 65° and 66°). Views from points spread over the area,
   * each trimmed the same way, are added (those about as enclosed).
   */
  const fillShadows = best => {
    const f = best.poly, q = best.q, minSep = radius / 40;
    let cx = 0, cy = 0, n = 0;
    for (let i = 0; i < f.length; i += 2) { cx += f[i]; cy += f[i + 1]; n++; }
    const pts = [{ x: cx / n, y: cy / n }];
    // Halfway to the furthest corner in each diagonal direction.
    for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      let bi = -1, bd = 0;
      for (let i = 0; i < f.length; i += 2) { const d = (f[i] - q.x) * dx + (f[i + 1] - q.y) * dy; if (d > bd) { bd = d; bi = i; } }
      if (bi >= 0) pts.push({ x: (q.x + f[bi]) / 2, y: (q.y + f[bi + 1]) / 2 });
    }
    const add = [];
    let r = best.disc?.r ?? 0;
    for (const p of pts.slice(0, fill)) {
      if (sweeps >= maxSweeps) break;
      if (Math.hypot(p.x - q.x, p.y - q.y) < minSep || !pointInPolygon(f, p.x, p.y)) continue;
      if (add.some(a => Math.hypot(a.x - p.x, a.y - p.y) < minSep)) continue;
      sweeps++;
      let poly = roomFrom(p);
      if (!(poly?.length >= 6)) continue;
      if (enclosureWeight(poly, p, radius, sceneRect, { walls: allWalls }) < best.weight - 0.15) continue;
      if (allWalls?.length) {
        const t = trimEscapes(poly, p, allWalls, Clipper, doorways ?? []);
        if (!t) continue;
        poly = t.poly;
        r = Math.max(r, t.disc.r + Math.hypot(p.x - q.x, p.y - q.y));
      }
      add.push({ x: p.x, y: p.y, poly });
    }
    if (!add.length) return;
    const parts = pieces(clip("union", [f, ...add.map(a => a.poly)], [], Clipper, { clipFill: "nonzero" }));
    const keep = parts.find(pt => pointInPolygon(pt.outer, q.x, q.y));
    // Filling in wedges adds a little; much more is a view escaping.
    if (!keep || polygonArea(keep.outer) > GROW_MAX * polygonArea(f)) return;
    best.poly = keep.outer;
    if (best.disc) best.disc = { x: q.x, y: q.y, r };
  };
  /**
   * A found area kept, or merged into a known one it mostly overlaps (about as enclosed): the same
   * courtyard seen from different points came out as several areas, each missing a different wedge,
   * and lights took one or another as they turned. Merged, it converges on one area.
   */
  const addRegion = best => {
    const area = polygonArea(best.poly);
    for (const r of regions) {
      if (r.weight < FILL_MIN || best.weight < FILL_MIN) continue;
      const both = polysArea(clip("intersection", [r.poly], [best.poly], Clipper));
      if (both < 0.6 * Math.min(r.area, area)) continue;
      const q = interiorPoint(r.poly);
      const parts = pieces(clip("union", [r.poly, best.poly], [], Clipper, { clipFill: "nonzero" }));
      const keep = parts.find(pt => pointInPolygon(pt.outer, q.x, q.y)) ?? parts[0];
      if (!keep) return r;
      // Never creeping: a merge that grows a known area much is two different areas.
      if (polygonArea(keep.outer) > GROW_MAX * Math.max(r.area, area)) continue;
      r.poly = keep.outer;
      r.area = polygonArea(r.poly);
      r.weight = Math.max(r.weight, best.weight);
      r.enclosed = r.weight > 0.02;
      if (r.disc && best.disc) {
        const d = Math.hypot(best.disc.x - r.disc.x, best.disc.y - r.disc.y);
        r.disc = { x: r.disc.x, y: r.disc.y, r: Math.max(r.disc.r, best.disc.r + d) };
      } else r.disc = r.disc ?? best.disc ?? null;
      return r;
    }
    const region = { id: regions.length, poly: best.poly, weight: best.weight, disc: best.disc ?? null, enclosed: best.weight > 0.02, area };
    regions.push(region);
    return region;
  };
  // Biggest pieces first: a light cut into slivers (a steep spotlight through rough walls) still finds its area
  // from its slivers (minArea is small), and the sweep budget goes to the pieces that matter.
  for (const piece of pieces(cut).sort((a, b) => b.area - a.area)) {
    if (piece.area < minArea) continue;
    const p = interiorPoint(piece.outer, piece.holes);
    // Of the known areas holding this piece, the most enclosed (areas overlap: each is what's in sight from
    // its own point).
    let region = null;
    for (const r of regions) if (pointInPolygon(r.poly, p.x, p.y) && (!region || r.weight > region.weight)) region = r;
    // A known area that isn't clearly enclosed may just be someone else's view reaching in here (open ground
    // seen through a courtyard's gate covers the courtyard): look from this piece too, keep the better.
    if (region && region.weight < 0.9 && !region.from?.has(pieceKey(piece))) {
      region.from ??= new Set();
      region.from.add(pieceKey(piece));
      const fresh = sweepBest(piece, p);
      if (fresh && fresh.weight > region.weight + 0.05) region = addRegion(fresh);
    }
    if (!region) {
      if (sweeps >= maxSweeps) break;
      // How enclosed, as a weight (enclosureWeight): the sweep is a sightline polygon, so it depends on where
      // it starts; a yes / no flipped whole areas on and off as a light moved (0.15.2), and capping areas by
      // size (0.15.3) left big caves dark. A weight changes the bounce gradually instead.
      // Up to three points along the piece, the most enclosed view kept: a thin stripe of light through a
      // grate starts right at its gaps, where the view escapes through them and the area came out open
      // (bounce off at some rotations, on at others); further along it, the same room is seen as a room.
      const best = sweepBest(piece, p);
      if (!best) continue;
      region = addRegion(best);
    }
    if (region.enclosed) found.add(region);
  }
  return [...found];
}

/* -------------------------------------------- */
/*  3. Lift and tint                            */
/* -------------------------------------------- */

/** Relative luminance of an [r, g, b] colour (0–1). */
export function luminance([r, g, b]) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * How much an area is lifted (0–1, a share of the light's own brightness).
 * Half the area lit (or more) gives the full `strength` (planBounce passes 1 and scales the result by Strength); a light floor
 * bounces more than a dark one; `open` (0–1): the share of the light that came
 * in from above (over the walls) rather than through openings, of which
 * SKY_LOSS escapes back up (a courtyard keeps less than a roofed room). `toe` raises the low end: at least this much
 * wherever there's any bounce (toe + (1 − toe) × lift).
 */
export function liftAmount({ litArea, roomArea, albedo = 0.5, strength = DEFAULTS.strength, toe = 0, open = 0 }) {
  if (!(roomArea > 0) || !(litArea > 0) || !(strength > 0)) return 0;
  const share = Math.min(1, litArea / roomArea);
  const sky = 1 - SKY_LOSS * Math.min(1, Math.max(0, open));
  const raw = Math.min(1, strength * Math.min(1, 2 * share) * (0.35 + 0.65 * Math.min(1, Math.max(0, albedo))) * sky);
  const t = Math.min(1, Math.max(0, toe));
  return t + (1 - t) * raw;
}

/** HSV of an rgb (0–1): [hue 0–1, saturation, value]. */
function toHsv([r, g, b]) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d > 1e-9) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = (h / 6 + 1) % 1;
  }
  return [h, max > 0 ? d / max : 0, max];
}
function fromHsv(h, s, v) {
  const f = n => { const k = (n + h * 6) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5), f(3), f(1)];
}
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/**
 * The bounce's colour (multiplies its brightness; also its colour layer).
 * Faked on purpose: real floors are dull (saturation 0.1–0.3), which bounced
 * honestly barely shows. So only the floor's hue is kept, at saturation
 * √(floor's) × Saturation (a dull floor still tints clearly; 2–3 pushes to the
 * pure hue), faded out on near-grey floors (no random hue from noise), at full
 * value (its darkness is the albedo's job). floorBlend: 0 the light's colour,
 * 1 the floor's (times the light's).
 */
export function bounceTint(floor, light = [1, 1, 1], { floorBlend = 1, saturation = 1 } = {}) {
  const b = Math.min(1, Math.max(0, Number(floorBlend) || 0));
  if (!floor || !(b > 0)) return [...light];
  const [h, s] = toHsv(floor);
  const S = Math.min(1, Math.sqrt(s) * Math.max(0, saturation) * smoothstep(0.02, 0.08, s));
  const f = fromHsv(h, S, 1);
  return f.map((c, i) => Math.min(1, (1 - b + b * c) * light[i]));
}

/** Share of an area that must be lit (fully) for Lift to apply in full; less lit, Lift scales down. */
export const TOE_FULL = 0.15;

/**
 * The light landing on some pieces, as an area of full light (px²): each piece
 * sampled on a grid (`step` px; coarser for big pieces, at most ~1500 samples
 * a piece), each sample weighted by intensityAt(x, y) (0–1).
 */
export function litEnergy(list, intensityAt, step = 0) {
  let total = 0;
  for (const pc of list) {
    if (!(pc.area > 0)) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < pc.outer.length; i += 2) { x0 = Math.min(x0, pc.outer[i]); x1 = Math.max(x1, pc.outer[i]); y0 = Math.min(y0, pc.outer[i + 1]); y1 = Math.max(y1, pc.outer[i + 1]); }
    let s = Math.max(step || 0, Math.sqrt(pc.area / 1500), 1e-6);
    // Small pieces: at least ~16 samples.
    s = Math.min(s, Math.sqrt(pc.area / 16));
    let sum = 0, n = 0;
    for (let y = y0 + s / 2; y < y1; y += s) for (let x = x0 + s / 2; x < x1; x += s) {
      if (!pointInPolygon(pc.outer, x, y) || pc.holes.some(h => pointInPolygon(h, x, y))) continue;
      n++;
      sum += Math.min(1, Math.max(0, Number(intensityAt(x, y)) || 0));
    }
    // The piece's true area times the mean intensity of its samples (no samples: its centre's).
    if (n) total += pc.area * sum / n;
    else { const c = interiorPoint(pc.outer, pc.holes); total += pc.area * Math.min(1, Math.max(0, Number(intensityAt(c.x, c.y)) || 0)); }
  }
  return total;
}

/**
 * Plan the bounce for one light, from the enclosed areas it gets into.
 * - lit: polygons from directionalLitArea; rooms: from litRooms
 * - litWalled: the lit area with every wall full height (light only
 *   through openings), to tell light from above (open to the sky) from light through openings
 * - floorAt(polys): [r, g, b] 0–1 of the floor under them (or null)
 * - cfg: { strength, floorBlend, saturation, toe }, lightColor [r, g, b]
 * - minPiece: shaded parts smaller than this (px²) get no light of their own
 * - wholeRooms: one entry per area, its whole outline (the light fades where
 *   the light is by itself) instead of one per shaded part
 * Returns one entry per shaded part (or area) that gets bounce:
 * { room, piece, holes, origin, radius, bulb, lift, tint, floor, albedo, litArea, roomArea, patch }.
 */
export function planBounce({ lit, litWalled = null, rooms, floorAt, cfg, lightColor = [1, 1, 1], Clipper, minPiece = 0, minLift = 0.005, wholeRooms = false, intensityAt = null, sampleStep = 0 }) {
  const out = [];
  for (const r of rooms) {
    const litHere = clip("intersection", lit, [r.poly], Clipper);
    const litPieces = pieces(litHere);
    // How much light lands, not just where: a spotlight's faint beam edge or a lamp's dim ring counts for less.
    const litArea = intensityAt ? litEnergy(litPieces, intensityAt, sampleStep) : polysArea(litHere);
    const roomArea = polygonArea(r.poly);
    if (!(litArea > 0)) continue;
    const floor = floorAt?.(litHere) ?? null;
    const albedo = floor ? luminance(floor) : 0.5;
    // Light that only gets in because walls are low (missing from the lit area with every wall full height) came from above.
    const litShape = intensityAt ? polysArea(litHere) : litArea;
    const throughOpenings = litWalled ? polysArea(clip("intersection", litWalled, [r.poly], Clipper)) : litShape;
    const open = Math.min(1, Math.max(0, 1 - throughOpenings / Math.max(litShape, 1e-9)));
    // Strength scales the result (after Lift), so the slider does what it says: 0.5 half the bounce, 2 double (up
    // to the light's cap). Inside the lift maths it only moved the top half (Lift sets the floor) and saturated.
    const strength = Math.max(0, Number(cfg.strength ?? DEFAULTS.strength) || 0);
    // Lift (the least an area gets once light lands in it) fades in with how much lands: a sliver of faint
    // light no longer lights a whole room up at once (Lift's full share from TOE_FULL of the area lit).
    const toe = (cfg.toe ?? 0) * Math.min(1, litArea / (TOE_FULL * roomArea));
    // × how enclosed the area is (enclosureWeight; 1 when not given).
    const wgt = Math.min(1, Math.max(0, r.weight ?? 1));
    const raw = wgt * liftAmount({ litArea, roomArea, albedo, strength: 1, toe: 0, open });
    const lift = wgt * strength * liftAmount({ litArea, roomArea, albedo, strength: 1, toe, open });
    if (lift < minLift) continue;
    const tint = bounceTint(floor, lightColor, cfg);
    // The light patch keeps its own light: only the shaded parts get bounce.
    const shade = pieces(clip("difference", [r.poly], lit, Clipper));
    const patchPieces = litPieces;
    const patch = patchPieces.length ? patchPieces.reduce((a, b) => (b.area > a.area ? b : a)).outer : null;
    const patches = patchCircles(patchPieces, raw);
    const bulb = Math.sqrt(litArea / Math.PI);
    if (wholeRooms) {
      if (!shade.some(s => s.area >= minPiece)) continue;   // all lit: nothing to lift
      const origin = interiorPoint(r.poly);
      let reach = 0;
      for (let i = 0; i < r.poly.length; i += 2) reach = Math.max(reach, Math.hypot(r.poly[i] - origin.x, r.poly[i + 1] - origin.y));
      out.push({ region: r.id, weight: wgt, disc: r.disc ?? null, whole: true, room: r.poly, piece: r.poly, holes: [], origin, radius: reach, bulb, lift, raw, strength, toe, tint, floor, albedo, litArea, roomArea, patch, patches, open });
      continue;
    }
    for (const s of shade) {
      if (s.area < minPiece) continue;
      const origin = interiorPoint(s.outer, s.holes);
      let reach = 0;
      for (let i = 0; i < s.outer.length; i += 2) reach = Math.max(reach, Math.hypot(s.outer[i] - origin.x, s.outer[i + 1] - origin.y));
      out.push({ region: r.id, weight: wgt, disc: r.disc ?? null, whole: false, room: r.poly, piece: s.outer, holes: s.holes, origin, radius: reach, bulb, lift, raw, strength, toe, tint, floor, albedo, litArea, roomArea, patch, patches, open });
    }
  }
  return out;
}

/**
 * Several lights bouncing in the same area make ONE bounce light there.
 * Whole-area entries (from planBounce with wholeRooms) of the same region
 * merge: raw lifts combine like light through layers (1 − Π(1 − raw)), the
 * area's toe is the highest asked for, the tint is the raw-weighted mix, the
 * bulb the biggest, and `dirSource` the first directional light softened by
 * Soft Shadows (its mask draws the halo). Shaded-part entries (a directional
 * light with no soft shadows) pass through as they are.
 * `emitters` lists where each merged entry came from.
 */
export function mergeByRoom(entries) {
  const out = [], byRegion = new Map();
  for (const e of entries) {
    if (!e.whole) { out.push({ ...e, emitters: [e.emitter].filter(Boolean), feeds: [e.feed].filter(Boolean) }); continue; }
    let m = byRegion.get(e.region);
    if (!m) {
      m = { ...e, tint: [0, 0, 0], tintWeight: 0, keepDark: 1, emitters: [], feeds: [], patches: [] };
      byRegion.set(e.region, m);
      out.push(m);
    }
    const raw = Math.min(1, Math.max(0, e.raw ?? 0));
    m.keepDark *= 1 - raw;
    m.toe = Math.max(m.toe ?? 0, e.toe ?? 0);
    m.strengthMax = Math.max(m.strengthMax ?? 0, e.strength ?? 1);
    m.bulb = Math.max(m.bulb, e.bulb);
    m.cap = Math.max(m.cap ?? 0, e.cap ?? 0) || undefined;
    m.alpha = Math.max(m.alpha ?? 0, e.alpha ?? 0) || undefined;
    m.litArea = Math.max(m.litArea, e.litArea);
    const w = Math.max(raw, 1e-6);
    for (let i = 0; i < 3; i++) m.tint[i] += e.tint[i] * w;
    m.tintWeight += w;
    if (e.fade && !m.fade) { m.fade = true; m.dirSource = e.dirSource; }
    if (e.emitter) m.emitters.push(e.emitter);
    if (e.feed && !m.feeds.includes(e.feed)) m.feeds.push(e.feed);
    m.patches.push(...(e.patches ?? []));
  }
  for (const m of byRegion.values()) {
    m.raw = 1 - m.keepDark;
    m.strength = m.strengthMax ?? 1;
    m.lift = m.strength * (m.toe + (1 - m.toe) * m.raw);
    delete m.strengthMax;
    m.tint = m.tint.map(c => Math.min(1, c / (m.tintWeight || 1)));
    delete m.keepDark; delete m.tintWeight;
    m.patches = strongest(m.patches);
  }
  return out;
}

/* -------------------------------------------- */
/*  The bounce's form: wall occlusion, glow     */
/* -------------------------------------------- */

/** Most patches / walls a bounce light's shader takes (uniform arrays). */
export const MAX_PATCHES = 4;
export const MAX_WALLS = 24;

/** The strongest patches (by weight), at most MAX_PATCHES, the strongest scaled to weight 1. */
function strongest(list) {
  const top = [...list].sort((a, b) => b.w - a.w).slice(0, MAX_PATCHES);
  const w = top[0]?.w || 1;
  return top.map(p => ({ ...p, w: p.w / w }));
}

/**
 * Where light lands in an area, as circles for the glow: each lit piece's
 * centroid and the radius of a disc of its area, weighted by its share of the
 * lit area times the bounce it gives (so a merged area's brighter lights glow
 * more).
 */
export function patchCircles(patchPieces, raw = 1) {
  const total = patchPieces.reduce((a, p) => a + p.area, 0) || 1;
  return strongest(patchPieces.map(p => {
    const c = polygonCentroid(p.outer);
    return { x: c.x, y: c.y, r: Math.sqrt(p.area / Math.PI), w: (p.area / total) * Math.max(raw, 1e-6) };
  }));
}

/**
 * An area's outline as wall segments [ax, ay, bx, by] for the occlusion:
 * tiny edges dropped, runs of nearly collinear edges joined (an outline from
 * a sweep has many), at most MAX_WALLS (the longest kept).
 */
export function roomEdges(poly, { minLength = 1, maxTurn = 0.05 } = {}) {
  const pts = [];
  for (let i = 0; i < poly.length; i += 2) {
    const p = { x: poly[i], y: poly[i + 1] };
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= minLength) pts.push(p);
  }
  if (pts.length > 2 && Math.hypot(pts[0].x - pts.at(-1).x, pts[0].y - pts.at(-1).y) < minLength) pts.pop();
  if (pts.length < 3) return [];
  // Drop vertices where the outline barely turns.
  const keep = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n];
    const t1 = Math.atan2(b.y - a.y, b.x - a.x), t2 = Math.atan2(c.y - b.y, c.x - b.x);
    let turn = Math.abs(t2 - t1) % (2 * Math.PI);
    if (turn > Math.PI) turn = 2 * Math.PI - turn;
    if (turn > maxTurn) keep.push(b);
  }
  const v = keep.length >= 3 ? keep : pts;
  const segs = v.map((p, i) => { const q = v[(i + 1) % v.length]; return [p.x, p.y, q.x, q.y]; });
  if (segs.length <= MAX_WALLS) return segs;
  return segs.map(s => ({ s, l: Math.hypot(s[2] - s[0], s[3] - s[1]) })).sort((a, b) => b.l - a.l).slice(0, MAX_WALLS).map(o => o.s);
}

/** Occlusion and glow constants (no user inputs). */
export const FORM = {
  aoDepth: 0.35,      // each wall within reach takes this much off at its foot (a corner: two walls)
  aoReach: 1,         // grid squares
  glowLow: 0.85,      // far from any patch, the lift × this
  glowHigh: 1.1,      // at a patch's edge, the lift × this (never past the cap)
  capBright: 0.6,     // the bounce never gets brighter than this share of full light (a directional light, a bright spotlight pool)
  capDim: 0.35,       // … of a dim light (a dim pool, a lamp's or a torch's light, mostly its dim ring)
  haloGain: 0.8,      // halo just outside a directional light's patch: + the drawn lift × this × how much light is near (0–1)
  haloReach: 0.4,     // grid squares: inner ring of taps (outer ring at twice that)
  haloCapBright: 0.8, // the halo never past this share of full light (bright sources)…
  haloCapDim: 0.5,    // … (dim ones)
  glowMin: 2, glowMax: 8, glowShare: 0.5,  // glow reach: half the area's reach, 2–8 grid squares
  deepMin: 0.35       // parts of an area out of sight of where the light lands (round a corner, deep in an alcove): the lift × this
};

/**
 * How bright a bounce is drawn (a share of full light) from its lift
 * (Strength × (Lift + (1 − Lift) × raw), so 0 … ~2) and its light's cap:
 * cap × 2v / (v + 1), so lift 1 gives the cap, and more keeps adding, ever
 * less, towards twice the cap; never past DRAWN_MAX of full light. A hard
 * clamp made Strength and Lift stop doing anything once it was reached.
 */
export const DRAWN_MAX = 0.95;
export function drawnShare(lift, cap) {
  const v = Math.max(0, Number(lift) || 0);
  return Math.min(DRAWN_MAX, cap * 2 * v / (v + 1));
}

/**
 * The bounce's form at a point (the same maths as the shader; for tests):
 * wall occlusion × glow near the patches, capped so lift × form ≤ 1.
 */
export function formAt(x, y, { walls = [], patches = [], aoReach, glowReach, lift = 1, cap = 1 }) {
  let occ = 1;
  if (aoReach > 0) for (const [ax, ay, bx, by] of walls) {
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1e-9;
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / l2));
    const d = Math.hypot(x - ax - dx * t, y - ay - dy * t);
    occ *= 1 - FORM.aoDepth * (1 - smoothstep(0, aoReach, d));
  }
  let glow = 1;
  if (patches.length && glowReach > 0) {
    let g = 0;
    for (const p of patches) g = Math.max(g, p.w * (1 - smoothstep(0, glowReach, Math.max(0, Math.hypot(x - p.x, y - p.y) - p.r))));
    glow = FORM.glowLow + (FORM.glowHigh - FORM.glowLow) * g;
  }
  return Math.min(occ * glow, cap / Math.max(lift, 1e-3));
}


/**
 * The form baked into a small texture, once per bounce light (its bounding
 * square, n × n texels, RGBA bytes; texel centres): R = occlusion × glow ÷ 2
 * (uncapped: the shader caps by the light's lift), G = how far the halo may
 * reach there (0 at a wall, 1 from 15% of aoReach … aoReach away), so the
 * shader samples one texel instead of looping over every wall and patch.
 * x0, y0, span: the square in px; walls [[ax, ay, bx, by]], patches {x, y, r, w}
 * and reaches in px too.
 */
export function bakeForm({ n, x0, y0, span, walls = [], patches = [], aoReach, glowReach, deep = true, disc = null }) {
  const out = new Uint8Array(n * n * 4);
  const step = span / n;
  const vis = deep && patches.length && walls.length ? patchVisibility({ n, x0, y0, span, walls, patches }) : null;
  for (let j = 0; j < n; j++) {
    const y = y0 + (j + 0.5) * step;
    for (let i = 0; i < n; i++) {
      const x = x0 + (i + 0.5) * step;
      let occ = 1, dWall = Infinity;
      if (aoReach > 0) for (const [ax, ay, bx, by] of walls) {
        const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1e-9;
        const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / l2));
        const d = Math.hypot(x - ax - dx * t, y - ay - dy * t);
        if (d < dWall) dWall = d;
        occ *= 1 - FORM.aoDepth * (1 - smoothstep(0, aoReach, d));
      }
      let glow = 1;
      if (patches.length && glowReach > 0) {
        let g = 0;
        for (const p of patches) g = Math.max(g, p.w * (1 - smoothstep(0, glowReach, Math.max(0, Math.hypot(x - p.x, y - p.y) - p.r))));
        glow = FORM.glowLow + (FORM.glowHigh - FORM.glowLow) * g;
      }
      const fade = aoReach > 0 ? smoothstep(0.15 * aoReach, aoReach, dWall) : 1;
      // Deep in: how much of where the light lands is in sight from here (a second, large-scale occlusion).
      if (vis) occ *= FORM.deepMin + (1 - FORM.deepMin) * vis(x, y);
      // An area cut short (trimEscapes): fade to nothing towards the cut.
      if (disc?.r > 0) occ *= 1 - smoothstep(0.6 * disc.r, disc.r, Math.hypot(x - disc.x, y - disc.y));
      const o = (j * n + i) * 4;
      out[o] = Math.round(Math.min(1, occ * glow / 2) * 255);
      out[o + 1] = Math.round(fade * 255);
      out[o + 3] = 255;
    }
  }
  return out;
}

/* -------------------------------------------- */
/*  Outdoor bounce (spill)                      */
/* -------------------------------------------- */

/**
 * Outdoor bounce: bright ground and lit wall faces throw a little light into
 * the shade beside them (an artist's fake, not a simulation). One field over
 * a square (the bounce light's own square), as values 0–1:
 * - seeds: lit ground (1) and lit wall faces (their strength, a cell in front);
 * - spread: each cell takes the most of its neighbours' value × exp(-step /
 *   reach) (a chamfer pass forward and back, twice), never through a wall
 *   (walls are cells that hold nothing and pass nothing on);
 * - zero inside `zero` (enclosed areas: their own bounce lights them), then a
 *   3 × 3 blur.
 * lit, zero: flat polygons (even-odd, holes allowed); barriers: segments;
 * faces: [{ ax, ay, bx, by, nx, ny, s }] (n: unit normal towards the light).
 */
export function spillField({ n, x0, y0, span, lit = [], barriers = [], zero = [], faces = [], reach }) {
  const c = span / n, N = n * n;
  const v = new Float32Array(N), blocked = new Uint8Array(N);
  // Even-odd scanline fill of polygons into a mask.
  const fill = (polys, mark) => {
    const edges = [];
    for (const f of polys) for (let i = 0, j = f.length - 2; i < f.length; j = i, i += 2) edges.push([f[j], f[j + 1], f[i], f[i + 1]]);
    for (let r = 0; r < n; r++) {
      const y = y0 + (r + 0.5) * c, xs = [];
      for (const [ax, ay, bx, by] of edges) if ((ay <= y) !== (by <= y)) xs.push(ax + (y - ay) / (by - ay) * (bx - ax));
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const i0 = Math.max(0, Math.ceil((xs[k] - x0) / c - 0.5)), i1 = Math.min(n - 1, Math.floor((xs[k + 1] - x0) / c - 0.5));
        for (let i = i0; i <= i1; i++) mark(r * n + i);
      }
    }
  };
  // Walls: every cell a segment passes through (stepped finely: no gaps to leak through, diagonals too).
  for (const s of barriers) {
    const len = Math.hypot(s.bx - s.ax, s.by - s.ay), steps = Math.max(1, Math.ceil(len / (c / 3)));
    let pi = -1, pj = -1;
    for (let t = 0; t <= steps; t++) {
      const x = s.ax + (s.bx - s.ax) * t / steps, y = s.ay + (s.by - s.ay) * t / steps;
      const i = Math.floor((x - x0) / c), j = Math.floor((y - y0) / c);
      if (i < 0 || j < 0 || i >= n || j >= n) { pi = -1; continue; }
      blocked[j * n + i] = 1;
      // A diagonal step: block one of the corner cells too (4-connected line).
      if (pi >= 0 && pi !== i && pj !== j && pi >= 0 && pj >= 0 && pj < n) blocked[pj * n + i] = 1;
      pi = i; pj = j;
    }
  }
  fill(lit, k => { if (!blocked[k]) v[k] = 1; });
  for (const f of faces) {
    const len = Math.hypot(f.bx - f.ax, f.by - f.ay), steps = Math.max(1, Math.ceil(len / (c / 2)));
    for (let t = 0; t <= steps; t++) {
      const x = f.ax + (f.bx - f.ax) * t / steps + f.nx * 0.75 * c, y = f.ay + (f.by - f.ay) * t / steps + f.ny * 0.75 * c;
      const i = Math.floor((x - x0) / c), j = Math.floor((y - y0) / c);
      if (i < 0 || j < 0 || i >= n || j >= n) continue;
      const k = j * n + i;
      if (!blocked[k] && f.s > v[k]) v[k] = f.s;
    }
  }
  const k1 = Math.exp(-c / Math.max(1e-6, reach)), k2 = k1 ** Math.SQRT2;
  const take = (k, kk, m) => { if (!blocked[kk]) { const w = v[kk] * m; if (w > v[k]) v[k] = w; } };
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i;
      if (blocked[k]) continue;
      if (i > 0) take(k, k - 1, k1);
      if (j > 0) { take(k, k - n, k1); if (i > 0) take(k, k - n - 1, k2); if (i < n - 1) take(k, k - n + 1, k2); }
    }
    for (let j = n - 1; j >= 0; j--) for (let i = n - 1; i >= 0; i--) {
      const k = j * n + i;
      if (blocked[k]) continue;
      if (i < n - 1) take(k, k + 1, k1);
      if (j < n - 1) { take(k, k + n, k1); if (i < n - 1) take(k, k + n + 1, k2); if (i > 0) take(k, k + n - 1, k2); }
    }
  }
  if (zero.length) fill(zero, k => { v[k] = 0; });
  // A little blur (walls stay where they are: a wall cell borrows from its neighbours so no dark line).
  const out = new Float32Array(N);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    let s = 0, w = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const a = i + di, b = j + dj;
      if (a < 0 || b < 0 || a >= n || b >= n) continue;
      const kk = b * n + a;
      if (blocked[kk]) continue;
      s += v[kk]; w++;
    }
    out[j * n + i] = w ? s / w : 0;
  }
  return out;
}

/**
 * Which wall faces a directional light lights, and how strongly they throw
 * light back: faces turned to the light, sampled at two heights (a little off
 * the ground, and up to 15 ft), each lit unless another wall stands between it
 * and the light at that height. Strength: the share of samples lit × how tall
 * the face is (a 15 ft face full, a low one less).
 * walls: [{ ax, ay, bx, by, bottom, top }] (elevation units), toLight in
 * degrees, altitude in degrees, floor: the ground's elevation.
 */
export function litFaces({ walls, toLight, altitude, floor = 0, pxPerUnit, minLength = 4 }) {
  const t = toLight * Math.PI / 180, Lx = Math.cos(t), Ly = Math.sin(t);
  const rise = Math.tan(Math.max(1, Math.min(89, altitude)) * Math.PI / 180) / pxPerUnit;   // height gained per px towards the light
  const far = 4000;
  const cross = (ax, ay, bx, by) => ax * by - ay * bx;
  const out = [];
  for (const w of walls) {
    const ex = w.bx - w.ax, ey = w.by - w.ay, len = Math.hypot(ex, ey);
    if (len < minLength) continue;
    let nx = -ey / len, ny = ex / len;
    if (nx * Lx + ny * Ly < 0) { nx = -nx; ny = -ny; }
    const facing = nx * Lx + ny * Ly;
    if (facing < 0.05) continue;
    const top = Math.min(Number.isFinite(w.top) ? w.top - floor : Infinity, 15);
    if (!(top > 0)) continue;
    const heights = [Math.min(2, top / 2), top];
    let lit = 0, tries = 0;
    for (const u of [0.25, 0.5, 0.75]) for (const h of heights) {
      tries++;
      const px = w.ax + ex * u + nx, py = w.ay + ey * u + ny;
      let blocked = false;
      for (const o of walls) {
        if (o === w) continue;
        // Ray p + d·L against segment o.
        const sx = o.bx - o.ax, sy = o.by - o.ay, den = cross(Lx, Ly, sx, sy);
        if (Math.abs(den) < 1e-9) continue;
        const qx = o.ax - px, qy = o.ay - py;
        const d = cross(qx, qy, sx, sy) / den, s = cross(qx, qy, Lx, Ly) / den;
        if (d <= 0 || d > far || s < 0 || s > 1) continue;
        const at = floor + h + d * rise;
        if (at >= (o.bottom ?? -Infinity) && at <= (o.top ?? Infinity)) { blocked = true; break; }
      }
      if (!blocked) lit++;
    }
    if (!lit) continue;
    out.push({ ax: w.ax, ay: w.ay, bx: w.bx, by: w.by, nx, ny, s: (lit / tries) * (0.5 + 0.5 * Math.min(1, top / 15)) * Math.min(1, 0.4 + facing) });
  }
  return out;
}
