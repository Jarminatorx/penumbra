/**
 * Penumbra – Directional: pure geometry (was Penumbra – Sun's parallel shadows).
 *
 * PURE: no Foundry globals (not even Math.clamp / Math.toRadians), no DOM, no
 * canvas. Meant to move to a shared geometry file used by penumbra and
 * heightmap-elevation (the light-aligned sweep is the same shape of problem as
 * a heightmap line-of-sight / shadow raycast).
 */

/**
 * The lit area for a light arriving from one direction (a light at infinity).
 *
 * Work in light-aligned coordinates: u runs along the light (increasing away from
 * it), v runs across it. Along each line v = const, the scene is lit from
 * where the line enters the scene up to the first segment that blocks it, and
 * dark after that. So the lit area is {entry(v) ≤ u ≤ min(exit(v), block(v))} —
 * one polygon with no holes. Between "breakpoints" in v (segment endpoints,
 * crossings between segments, crossings with the scene edge, scene corners) the
 * order of all lines is fixed, so each slab between breakpoints is a trapezoid
 * we can read off at its midpoint.
 *
 * Segments anywhere count, including in the padding upstream of the scene.
 * Limited segments follow Foundry's light rule: light passes the first limited
 * segment on its path and is stopped by the second.
 *
 * PURE: no Foundry globals (not even Math.clamp / Math.toRadians), no DOM, no
 * canvas. Inputs are plain numbers and segments, output a flat point array. Keep
 * it that way: it is meant to move to a shared geometry file used by penumbra
 * and heightmap-elevation (the light-aligned sweep is the same shape of problem
 * as a heightmap line-of-sight / shadow raycast). See NOTES.md "Directional".
 *
 * @param {{x:number, y:number, width:number, height:number}} rect  Scene rectangle.
 * @param {number} angleDeg  Light angle (0 = east, 90 = south).
 * @param {{ax:number, ay:number, bx:number, by:number, limited:boolean}[]} segments
 * @param {object} [options]
 * @param {number} [options.sliver=0.5]  Minimum lit depth kept where a line is
 *   shadowed right at the scene edge, so the polygon stays one connected piece.
 * @returns {number[]}  Flat [x0, y0, x1, y1, ...], positive (clockwise on screen).
 */
export function parallelLitPolygon(rect, angleDeg, segments, { sliver = 0.5 } = {}) {
  const rad = angleDeg * Math.PI / 180;
  const dx = -Math.cos(rad), dy = -Math.sin(rad);    // direction the light travels
  const nx = -dy, ny = dx;                           // across the light
  const U = (x, y) => x * dx + y * dy;
  const V = (x, y) => x * nx + y * ny;

  const scale = Math.max(1, Math.abs(rect.x) + rect.width, Math.abs(rect.y) + rect.height);
  const EPS = 1e-9 * scale;

  /** A segment seen as u = f(v) over [v1, v2]. Null if it is parallel to the light. */
  const makeLine = (ax, ay, bx, by, extra) => {
    let u1 = U(ax, ay), v1 = V(ax, ay), u2 = U(bx, by), v2 = V(bx, by);
    if (Math.abs(v2 - v1) <= EPS) return null;
    if (v2 < v1) [u1, v1, u2, v2] = [u2, v2, u1, v1];
    const k = (u2 - u1) / (v2 - v1);
    return { u1, v1, u2, v2, k, at: v => u1 + (v - v1) * k, ...extra };
  };

  // The scene rectangle.
  const X0 = rect.x, Y0 = rect.y, X1 = rect.x + rect.width, Y1 = rect.y + rect.height;
  const cornersXY = [[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1]];
  const cornerV = cornersXY.map(([x, y]) => V(x, y));
  const vmin = Math.min(...cornerV), vmax = Math.max(...cornerV);
  const rectLines = cornersXY
    .map(([x, y], i) => makeLine(x, y, ...cornersXY[(i + 1) % 4]))
    .filter(Boolean);

  // Segments as lines, clipped in v to the scene's extent (only that range can shade it).
  const lines = [];
  for (const s of segments) {
    const L = makeLine(s.ax, s.ay, s.bx, s.by, { limited: !!s.limited });
    if (!L || L.v2 <= vmin || L.v1 >= vmax) continue;
    lines.push(L);
  }
  lines.sort((a, b) => a.v1 - b.v1);

  // Breakpoints in v.
  const breaks = [vmin, vmax, ...cornerV];
  const within = v => v > vmin && v < vmax;
  for (const w of lines) {
    if (within(w.v1)) breaks.push(w.v1);
    if (within(w.v2)) breaks.push(w.v2);
  }
  const crossing = (a, b) => {
    if (a.k === b.k) return;
    const v = (b.u1 - a.u1 + a.v1 * a.k - b.v1 * b.k) / (a.k - b.k);
    if (v > Math.max(a.v1, b.v1) && v < Math.min(a.v2, b.v2) && within(v)) breaks.push(v);
  };
  for (let i = 0; i < lines.length; i++) {
    const a = lines[i];
    for (let j = i + 1; j < lines.length && lines[j].v1 < a.v2; j++) crossing(a, lines[j]);
    for (const r of rectLines) crossing(a, r);
  }
  breaks.sort((a, b) => a - b);
  const vs = [];
  for (const v of breaks) {
    const c = Math.min(Math.max(v, vmin), vmax);
    if (!vs.length || c - vs[vs.length - 1] > EPS) vs.push(c);
  }

  // Sweep the slabs, keeping the segments that span each one.
  const lower = [], upper = [];                      // [u, v] pairs, v ascending
  let active = [], next = 0;
  for (let i = 0; i < vs.length - 1; i++) {
    const a = vs[i], b = vs[i + 1], m = (a + b) / 2;
    while (next < lines.length && lines[next].v1 < m) active.push(lines[next++]);
    active = active.filter(w => w.v2 > m);

    // Scene entry and exit along this slab.
    let entry = null, exit = null;
    for (const r of rectLines) {
      if (r.v1 > m || r.v2 < m) continue;
      if (!entry || r.at(m) < entry.at(m)) entry = r;
      if (!exit || r.at(m) > exit.at(m)) exit = r;
    }
    if (!entry) continue;

    // First blocker: the nearest normal segment, or the second limited one.
    let block = null, firstLimited = null, secondLimited = null;
    for (const w of active) {
      const u = w.at(m);
      if (!w.limited) { if (!block || u < block.at(m)) block = w; continue; }
      if (!firstLimited || u < firstLimited.at(m)) { secondLimited = firstLimited; firstLimited = w; }
      else if (!secondLimited || u < secondLimited.at(m)) secondLimited = w;
    }
    if (secondLimited && (!block || secondLimited.at(m) < block.at(m))) block = secondLimited;

    const top = block && block.at(m) < exit.at(m) ? block : exit;
    const empty = top.at(m) <= entry.at(m);
    for (const v of [a, b]) {
      const lo = entry.at(v), ex = exit.at(v);
      let hi = empty ? lo : Math.max(lo, top.at(v));
      hi = Math.min(Math.max(hi, lo + sliver), Math.max(lo, ex));
      lower.push([lo, v]);
      upper.push([hi, v]);
    }
  }

  // Lower chain forwards, upper chain backwards, back to scene space.
  const ring = [...lower, ...upper.reverse()].map(([u, v]) => [u * dx + v * nx, u * dy + v * ny]);

  // Drop repeated and collinear points.
  const pts = [];
  for (const p of ring) {
    const q = pts[pts.length - 1];
    if (q && Math.abs(q[0] - p[0]) <= EPS && Math.abs(q[1] - p[1]) <= EPS) continue;
    pts.push(p);
  }
  if (pts.length > 1) {
    const f = pts[0], l = pts[pts.length - 1];
    if (Math.abs(f[0] - l[0]) <= EPS && Math.abs(f[1] - l[1]) <= EPS) pts.pop();
  }
  let changed = true;
  while (changed && pts.length > 3) {
    changed = false;
    for (let i = 0; i < pts.length && pts.length > 3; i++) {
      const p = pts[(i + pts.length - 1) % pts.length], q = pts[i], r = pts[(i + 1) % pts.length];
      const cross = (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]);
      const dot = (q[0] - p[0]) * (r[0] - q[0]) + (q[1] - p[1]) * (r[1] - q[1]);
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]) * Math.hypot(r[0] - q[0], r[1] - q[1]);
      if (Math.abs(cross) <= 1e-9 * len && dot > 0) { pts.splice(i, 1); changed = true; i--; }
    }
  }

  // Positive orientation, like the polygons Foundry builds.
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
    area += x1 * y2 - x2 * y1;
  }
  if (area < 0) pts.reverse();
  return pts.flat();
}

