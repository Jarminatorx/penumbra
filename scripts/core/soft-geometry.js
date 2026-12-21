/**
 * Penumbra – Soft Shadows: pure geometry and shaders (0.4.0, penumbra wedges).
 *
 * PURE: no Foundry globals, no DOM, no canvas. Plain numbers in, plain arrays
 * and strings out, so Node and headless Chromium can test exactly the code the
 * module runs.
 *
 * Model
 * - Every light is a disc of radius R (its "bulb"). For a floor point p, the
 *   light reaching p is the fraction of that disc p can see.
 * - Each wall segment hides an interval of the disc as seen from p. Project
 *   the segment onto the line through the light centre perpendicular to p→c;
 *   the hidden fraction is the disc area inside that interval (a chord-area
 *   profile, exact for a bar-shaped light and very close for a disc).
 * - Segments are summed (additive blend) and clamped at 1. Sums are exact as
 *   long as no point sees the same part of the disc through two segments.
 * - To keep that true for closed shapes (pillars, rooms), the blocking walls
 *   are turned into a planar graph and its faces. For a light in face F:
 *     - a wall between F and another face counts only for points on F's side
 *       of it (the silhouette as seen from the point, counted once);
 *     - a wall with the same face on both sides (a lone wall) always counts;
 *     - every other bounded face that doesn't contain the light is filled as
 *       fully dark (a closed room the light is outside of);
 *     - if F itself is bounded (the light is in a closed room), everything
 *       outside F is dark too.
 *   Walls that don't fully block (limited, one-way) stay out of the graph and
 *   always count. Limited walls go in a second channel: light passes one and
 *   is stopped by two, approximated as max(0, sum − 1) of their occlusions.
 * - A light disc that crosses a wall would leak through it, so for each
 *   segment R is capped at the light's distance to that segment.
 *
 * Coordinates are canvas pixels, y down. Heights (finite shadows) are not
 * modelled yet; see NOTES.md "Finite shadows" for where they slot in.
 */

/* -------------------------------------------- */
/*  Small helpers                               */
/* -------------------------------------------- */

const cross = (ax, ay, bx, by) => ax * by - ay * bx;

/** Distance from (px, py) to the segment a–b. */
/**
 * A mask rect that stays put while the area it must cover moves or changes
 * size a little (a spotlight's pool as its target is dragged, a light being
 * dragged). The texel size (world px per texel) comes in steps (1, 1.25, 1.5,
 * 1.75 × 2^n: exact in floating point) and is kept from last time while it
 * still gives between ~70 % and 100 % of the cap; the rect's corner snaps to
 * that texel grid and its texel counts round up to multiples of 64. So the
 * texels sit on the same world positions frame to frame (no shimmering or
 * jumping shadow edges), and the texture is rarely resized.
 * @param {number[]} want   [x, y, w, h] world px the mask must cover
 * @param {number} maxTexels  largest texture side
 * @param {number} [prevSize]  last texel size (kept while it still fits)
 * @param {number} [minSize]  smallest texel size, px (2: half resolution, Quality 1–3)
 * @param {number} [prevSize] texel size used last time
 * @returns {{ rect: number[], size: number, tw: number, th: number }}
 */
export const MIN_TEXEL = 0.25;

/** The factor every mask's texel grows by so that masks wanting `wanted` bytes fit `budget` bytes. 1 while they fit. */
export function texelFactor(wanted, budget) {
  return wanted > budget ? Math.sqrt(wanted / budget) : 1;
}

export function stableMaskRect(want, maxTexels, prevSize, minSize = 1) {
  const [x, y, w, h] = want;
  const side = Math.max(w, h, 1);
  const cap = Math.max(16, maxTexels);
  const least = Math.max(MIN_TEXEL, minSize);
  const fits = s => s >= least && side / s <= cap;
  let size;
  if (prevSize > 0 && fits(prevSize) && (prevSize === least || side / prevSize >= 0.7 * cap)) size = prevSize;
  else {
    size = null;
    for (let e = MIN_TEXEL; size === null; e *= 2) {
      for (const m of [1, 1.25, 1.5, 1.75]) if (fits(m * e)) { size = m * e; break; }
    }
  }
  const eps = 1e-6;
  const x0 = Math.floor(x / size + eps) * size, y0 = Math.floor(y / size + eps) * size;
  const nx = Math.ceil((x + w - x0) / size - eps), ny = Math.ceil((y + h - y0) / size - eps);
  const tw = Math.max(64, Math.ceil(nx / 64) * 64), th = Math.max(64, Math.ceil(ny / 64) * 64);
  return { rect: [x0, y0, tw * size, th * size], size, tw, th };
}

export function segDist(px, py, ax, ay, bx, by) {
  const ex = bx - ax, ey = by - ay;
  const l2 = ex * ex + ey * ey;
  const t = l2 > 1e-12 ? Math.min(1, Math.max(0, ((px - ax) * ex + (py - ay) * ey) / l2)) : 0;
  return Math.hypot(ax + ex * t - px, ay + ey * t - py);
}

/** Fraction of a unit disc's area with lateral coordinate below x (x in disc radii). */
export function discCdf(x) {
  x = Math.min(1, Math.max(-1, x));
  return 0.5 + (x * Math.sqrt(1 - x * x) + Math.asin(x)) / Math.PI;
}

/** Even-odd point-in-polygon; pts flat [x0, y0, x1, y1, ...]. */
export function pointInPolygon(pts, x, y) {
  let c = false;
  for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
    const xi = pts[i], yi = pts[i + 1], xj = pts[j], yj = pts[j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/* -------------------------------------------- */
/*  Per-segment occlusion (the shader's maths)  */
/* -------------------------------------------- */

/** Lateral samples used to integrate a finite wall's occlusion (CPU and GPU). */
export const FINITE_STEPS = 24;

/** Height of a wall top above the floor; Infinity when it has none. */
const relTop = (top, floor) => (Number.isFinite(top) ? top - floor : Infinity);

/**
 * Fraction of the light disc hidden from (px, py) by one segment, ignoring
 * which side of it the point is on. Mirrors WEDGE_FRAG exactly.
 *
 * Heights (finite shadows): the bulb is a horizontal disc at the light's
 * elevation light.z; the receiving floor is at light.floor; topA / topB are
 * the wall's top elevation at each end (Infinity = no top). A ray from the
 * floor point to a bulb point is blocked only where it crosses the wall below
 * its top. Seen in the bulb's plane, that's the part of the wall's wedge
 * beyond the wall scaled up from the floor point by H / h (H = light height,
 * h = wall height, both above the floor): a line that cuts the disc. The
 * wedge keeps the bar approximation used for full-height walls; the cut is
 * integrated over FINITE_STEPS lateral strips. A wall at least as tall as the
 * light (h ≥ H), or with no top, hides its whole wedge, as before.
 *
 * @param {{x:number, y:number, r:number, z?:number, floor?:number}} light  r = bulb radius R
 */
export function segmentOcclusion(px, py, light, ax, ay, bx, by, topA = Infinity, topB = Infinity, botA = -Infinity, botB = -Infinity) {
  const cx = light.x, cy = light.y, far = light.dir;
  // A far light (directional, light.dir = [x, y, D]) is the same distance in the same direction from every
  // point: parallel rays, as its hard shape (parallelLitPolygon). From its real bulb they fanned out a few px
  // per 1000 px, and the soft edges missed the hard ones (thin dark / light lines, even at angular size 0).
  const dX = far ? far[0] * far[2] : cx - px, dY = far ? far[1] * far[2] : cy - py, D = Math.hypot(dX, dY);
  if (D <= 1e-3) return 0;
  const dirX = dX / D, dirY = dY / D, nX = -dirY, nY = dirX;
  const R = Math.max(1e-4, Math.min(light.r, 0.999 * (far ? D : segDist(cx, cy, ax, ay, bx, by))));
  const ta = (ax - px) * dirX + (ay - py) * dirY;
  const tb = (bx - px) * dirX + (by - py) * dirY;
  // Capped: for a light far away (directional) 1e-4·D would skip walls right next to the point.
  const eps = 1e-4 * Math.min(D, 300);
  // Keep only the part of the segment in front of the point (positive depth);
  // the wall's own line (below) decides which bulb points are behind it.
  let u0 = 0, u1 = 1;
  const dt = tb - ta;
  if (Math.abs(dt) < 1e-9) {
    if (ta < eps || ta > D + R) return 0;
  } else {
    const ue = (eps - ta) / dt;
    if (dt > 0) u0 = Math.max(u0, ue);
    else u1 = Math.min(u1, ue);
  }
  if (!(u1 > u0)) return 0;
  // Use the exact endpoint when unclipped, and its own depth, so neighbouring
  // walls sharing a vertex project it to the same place (no cracks in umbrae).
  const at = u => [u <= 0 ? ax : u >= 1 ? bx : ax + (bx - ax) * u, u <= 0 ? ay : u >= 1 ? by : ay + (by - ay) * u];
  const [e0x, e0y] = at(u0), [e1x, e1y] = at(u1);
  const lat0 = (e0x - px) * nX + (e0y - py) * nY, dep0 = (e0x - px) * dirX + (e0y - py) * dirY;
  const lat1 = (e1x - px) * nX + (e1y - py) * nY, dep1 = (e1x - px) * dirX + (e1y - py) * dirY;

  // The wall's wedge as seen from p: between the lines p→e0 and p→e1. Each
  // line as a half-plane in disc units (σ across, τ along p → light, from the
  // disc's centre): a0 + aS·σ + aT·τ ≥ 0 on the wedge side.
  const wedge = [wedgeLine(lat0, dep0, lat1, dep1, D, R), wedgeLine(lat1, dep1, lat0, dep0, D, R)];
  if (!wedge[0] || !wedge[1]) return 0;
  // Only bulb points beyond the wall itself are hidden: its line, as a cut
  // with scale 1. Within the wedge, crossing that line = crossing the wall.
  const wallCut = cutLine(lat0 / R, (dep0 - D) / R, lat1 / R, (dep1 - D) / R, -D / R, true);
  const wallDc = wallCut ? wallCut.a0 / Math.hypot(wallCut.aS, wallCut.aT) : 1;
  if (wallDc <= -1) return 0;                             // the whole bulb is in front of the wall
  // Exact when the whole bulb is behind the wall: the disc minus what lies
  // outside each wedge line (they meet at p, outside the disc). Otherwise
  // integrate with the wall's line as one more cut.
  const full = () => (wallDc >= 1
    ? Math.min(1, Math.max(0, 1 - wedge[0].out - wedge[1].out))
    : clippedDiscArea([wedge[0], wedge[1], wallCut], wedge) / Math.PI);

  const floor = light.floor ?? 0;
  const H = (light.z ?? Infinity) - floor;
  if (!(H > 0) || !Number.isFinite(H)) return full();
  const hA = relTop(topA, floor), hB = relTop(topB, floor);
  const bA = Number.isFinite(botA) ? botA - floor : -Infinity, bB = Number.isFinite(botB) ? botB - floor : -Infinity;
  const h0 = hA + (hB - hA) * u0, h1 = hA + (hB - hA) * u1;
  const b0 = bA + (bB - bA) * u0, b1 = bA + (bB - bA) * u1;
  // Top line: blocked only beyond it (the ray is still below the top).
  const topLine = Number.isFinite(h0) && Number.isFinite(h1) && (h0 < H || h1 < H);
  // Bottom line (a wall hanging above the floor): blocked only before it
  // (the ray has already risen above the bottom).
  const botLine = Number.isFinite(b0) && Number.isFinite(b1) && (b0 > 0 || b1 > 0);
  if (!topLine && !botLine) return full();
  if (topLine && h0 <= 0 && h1 <= 0) return 0;
  if (botLine && b0 >= H && b1 >= H) return 0;
  // Each cut: the wall's edge scaled from the floor point by H / height.
  const cut = (z0, z1, beyond) => {
    const k0 = H / Math.max(z0, 1e-6), k1 = H / Math.max(z1, 1e-6);
    return cutLine(k0 * lat0 / R, (k0 * dep0 - D) / R, k1 * lat1 / R, (k1 * dep1 - D) / R, -D / R, beyond);
  };
  const planes = [wedge[0], wedge[1]];
  if (wallCut && wallDc < 1) planes.push(wallCut);
  if (topLine) { const c = cut(h0, h1, true); if (c) planes.push(c); }
  if (botLine) { const c = cut(b0, b1, false); if (c) planes.push(c); }
  return clippedDiscArea(planes, wedge) / Math.PI;
}

/**
 * The half-plane on the wedge side of the line p→e (e at lateral `lat`, depth
 * `dep` from p; the other end at lat2, dep2), in disc units, plus `out`: the
 * exact fraction of the disc on the other side.
 */
function wedgeLine(lat, dep, lat2, dep2, D, R) {
  const len = Math.hypot(lat, dep);
  if (!(len > 1e-9)) return null;
  const ux = lat / len, uy = dep / len;                 // direction p→e in (across, along)
  // cross(u, v) = ux·v_along − uy·v_across; sign of the other end = wedge side.
  const side = Math.sign(ux * dep2 - uy * lat2) || 1;
  // cross(u, q − p) for q = c + R(σ, τ): (q − p) = (Rσ, D + Rτ).
  const a0 = side * ux * D / R, aS = -side * uy, aT = side * ux;
  // Signed distance of the disc centre from the line (disc radii), wedge side positive.
  const dc = a0 / Math.hypot(aS, aT);
  return { a0, aS, aT, out: discCdf(-dc) };
}

/** Half-plane of a cut line through (sA,tA)–(sB,tB): blocked side away from (beyond) or towards the floor point (0, tP). */
function cutLine(sA, tA, sB, tB, tP, beyond) {
  const mS = -(tB - tA), mT = sB - sA;
  if (Math.hypot(mS, mT) < 1e-9) return null;
  const g = (sg, tg) => mS * (sg - sA) + mT * (tg - tA);
  const sideP = Math.sign(g(0, tP)) || 1;
  const sign = beyond ? -sideP : sideP;
  return { a0: sign * (-mS * sA - mT * tA), aS: sign * mS, aT: sign * mT };
}

/**
 * Area of the unit disc inside every half-plane a0 + aS·σ + aT·τ ≥ 0, by the
 * midpoint rule over FINITE_STEPS strips in σ, limited to the wedge's σ
 * range. Mirrors the GLSL.
 */
function clippedDiscArea(planes, wedge) {
  // σ extent of (wedge ∩ disc): the ends of each wedge line's chord, plus the
  // disc's own extremes (σ = ±1) when they're inside the wedge.
  let lo = Infinity, hi = -Infinity;
  const TOL = 1e-5;
  const inWedge = (sg, t) => wedge.every(w => w.a0 + w.aS * sg + w.aT * t >= -TOL);
  for (const w of wedge) {
    const other = w === wedge[0] ? wedge[1] : wedge[0];
    const m = Math.hypot(w.aS, w.aT), dc = w.a0 / m;      // centre's distance, wedge side +
    if (dc <= -1) return 0;                               // disc entirely outside this line
    if (dc >= 1) continue;                                // line misses the disc
    const fx = -dc * w.aS / m, fy = -dc * w.aT / m;       // foot of the centre on the line
    const h = Math.sqrt(1 - dc * dc), tx = -w.aT / m, ty = w.aS / m;
    for (const sgn of [-1, 1]) {
      const sg = fx + sgn * h * tx, t = fy + sgn * h * ty;
      // On its own line by construction: test only the other one.
      if (other.a0 + other.aS * sg + other.aT * t >= -TOL) { lo = Math.min(lo, sg); hi = Math.max(hi, sg); }
    }
  }
  if (inWedge(-1, 0)) lo = -1;
  if (inWedge(1, 0)) hi = 1;
  if (!(hi > lo)) return 0;
  const step = (hi - lo) / FINITE_STEPS;
  let area = 0;
  for (let i = 0; i < FINITE_STEPS; i++) {
    const sg = lo + (i + 0.5) * step;
    const w = Math.sqrt(Math.max(0, 1 - sg * sg));
    let a = -w, b = w;
    for (const P of planes) {
      const v = P.a0 + P.aS * sg;
      if (Math.abs(P.aT) < 1e-12) { if (v < 0) { a = 1; b = 0; } continue; }
      const t = -v / P.aT;
      if (P.aT > 0) a = Math.max(a, t); else b = Math.min(b, t);
    }
    area += Math.max(0, b - a) * step;
  }
  return area;
}

/* -------------------------------------------- */
/*  Wall graph                                  */
/* -------------------------------------------- */

/**
 * Segments cut where they cross each other or one ends on another's middle (0.50.31), so the wall graph finds the
 * closed shapes they make. Exported for tests.
 */
export function splitAtCrossings(segs, eps = 0.5) {
  const cuts = segs.map(() => []);
  const n = segs.length;
  for (let i = 0; i < n; i++) {
    const p = segs[i], rx = p.bx - p.ax, ry = p.by - p.ay;
    const pl = Math.hypot(rx, ry);
    if (!(pl > 0)) continue;
    const px0 = Math.min(p.ax, p.bx) - eps, px1 = Math.max(p.ax, p.bx) + eps, py0 = Math.min(p.ay, p.by) - eps, py1 = Math.max(p.ay, p.by) + eps;
    for (let j = i + 1; j < n; j++) {
      const q = segs[j];
      if (Math.max(q.ax, q.bx) < px0 || Math.min(q.ax, q.bx) > px1 || Math.max(q.ay, q.by) < py0 || Math.min(q.ay, q.by) > py1) continue;
      const sx = q.bx - q.ax, sy = q.by - q.ay, ql = Math.hypot(sx, sy);
      if (!(ql > 0)) continue;
      const den = rx * sy - ry * sx;
      if (Math.abs(den) < 1e-9) continue;   // parallel: nothing to cut
      const wx = q.ax - p.ax, wy = q.ay - p.ay;
      const t = (wx * sy - wy * sx) / den, u = (wx * ry - wy * rx) / den;
      const et = eps / pl, eu = eps / ql;
      if (t < -et || t > 1 + et || u < -eu || u > 1 + eu) continue;
      if (t > et && t < 1 - et) cuts[i].push(t);
      if (u > eu && u < 1 - eu) cuts[j].push(u);
    }
  }
  const out = [];
  segs.forEach((s, i) => {
    const ts = [0, ...cuts[i].sort((a, b) => a - b), 1];
    for (let k = 0; k + 1 < ts.length; k++) {
      if (ts[k + 1] - ts[k] < 1e-6) continue;
      out.push({ ax: s.ax + (s.bx - s.ax) * ts[k], ay: s.ay + (s.by - s.ay) * ts[k], bx: s.ax + (s.bx - s.ax) * ts[k + 1], by: s.ay + (s.by - s.ay) * ts[k + 1] });
    }
  });
  return out;
}


/**
 * Build the planar graph of fully blocking walls and its faces.
 *
 * @param {{ax:number, ay:number, bx:number, by:number, weight?:number, oneWay?:number}[]} segments
 *   topA/topB (optional): the wall's top elevation at each end; walls with a
 *   top stay out of the graph (light can pass over them).
 *   weight: 1 = blocks, 0.5 = limited (two block). oneWay: 0, or ±1 = blocks
 *   only when cross(b - a, light - a) has that sign.
 * @param {{snap?:number}} [options]  endpoints closer than `snap` px are joined.
 * @returns {{
 *   edges: {ax:number, ay:number, bx:number, by:number, weight:number, oneWay:number, left:number, right:number}[],
 *   faces: {id:number, points:number[], area:number, minX:number, minY:number, maxX:number, maxY:number}[]
 * }}
 *   left/right: face on the side where cross(b - a, p - a) is > 0 / < 0.
 *   0 = the unbounded face. -1 on both = not in the graph (always counts).
 *   Faces are the bounded ones only (id ≥ 1), points flat and positive.
 */
export function buildWallGraph(segments, { snap = 0.5 } = {}) {
  const edges = [];
  const graphEdges = [];               // indices into edges
  const seen = new Set();
  const vKey = (x, y) => `${Math.round(x / snap)},${Math.round(y / snap)}`;

  for (const s of segments) {
    if (!(Math.hypot(s.bx - s.ax, s.by - s.ay) > 1e-6)) continue;
    const weight = s.weight ?? 1, oneWay = s.oneWay ?? 0;
    if (!(weight > 0)) continue;
    const topA = s.topA ?? Infinity, topB = s.topB ?? Infinity, botA = s.botA ?? -Infinity, botB = s.botB ?? -Infinity;
    const e = { ax: s.ax, ay: s.ay, bx: s.bx, by: s.by, weight, oneWay, topA, topB, botA, botB, left: -1, right: -1 };
    // Walls with a top or a raised bottom (light may pass over or under) never close a room.
    if (weight >= 1 && !oneWay && topA === Infinity && topB === Infinity && botA === -Infinity && botB === -Infinity) {
      const ka = vKey(e.ax, e.ay), kb = vKey(e.bx, e.by);
      if (ka === kb) continue;
      const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      if (seen.has(k)) continue;         // duplicate wall: would double-count
      seen.add(k);
      e.ka = ka; e.kb = kb;
      graphEdges.push(edges.length);
    }
    edges.push(e);
  }

  // Vertices, and half-edges 2i (a→b) and 2i+1 (b→a) for graph edge i.
  const vIndex = new Map(), vx = [], vy = [];
  const vert = (k, x, y) => {
    let i = vIndex.get(k);
    if (i === undefined) { i = vx.length; vIndex.set(k, i); vx.push(x); vy.push(y); }
    return i;
  };
  const hFrom = [], hTo = [];
  for (const ei of graphEdges) {
    const e = edges[ei];
    const a = vert(e.ka, e.ax, e.ay), b = vert(e.kb, e.bx, e.by);
    hFrom.push(a, b); hTo.push(b, a);
  }
  const H = hFrom.length;

  // Outgoing half-edges around each vertex, sorted by angle.
  const out = vx.map(() => []);
  for (let h = 0; h < H; h++) out[hFrom[h]].push(h);
  const ang = h => Math.atan2(vy[hTo[h]] - vy[hFrom[h]], vx[hTo[h]] - vx[hFrom[h]]);
  const pos = new Int32Array(H);
  for (const list of out) {
    list.sort((p, q) => ang(p) - ang(q));
    list.forEach((h, i) => { pos[h] = i; });
  }
  // Face on the left (cross > 0): at the head of h, take the edge just
  // clockwise of h's twin.
  const next = h => {
    const t = h ^ 1, list = out[hFrom[t]];
    return list[(pos[t] - 1 + list.length) % list.length];
  };

  // Trace cycles.
  const cycleOf = new Int32Array(H).fill(-1);
  const cycles = [];
  for (let h0 = 0; h0 < H; h0++) {
    if (cycleOf[h0] >= 0) continue;
    const hs = [];
    let h = h0, guard = 0;
    while (cycleOf[h] < 0 && guard++ <= H) { cycleOf[h] = cycles.length; hs.push(h); h = next(h); }
    let area = 0;
    for (const k of hs) area += cross(vx[hFrom[k]], vy[hFrom[k]], vx[hTo[k]], vy[hTo[k]]);
    cycles.push({ hs, area: area / 2 });
  }

  // Connected components (to tell a component's own faces from enclosing ones).
  const parent = vx.map((_, i) => i);
  const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  for (let h = 0; h < H; h += 2) parent[find(hFrom[h])] = find(hTo[h]);

  // Bounded faces: positive cycles.
  const AREA_EPS = 1e-6;
  const faces = [];
  const faceOfCycle = new Int32Array(cycles.length).fill(0);
  cycles.forEach((c, ci) => {
    if (c.area <= AREA_EPS) return;
    const points = removeSpurs(c.hs.map(h => [vx[hFrom[h]], vy[hFrom[h]]]));
    if (points.length < 6) return;
    const id = faces.length + 1;
    faceOfCycle[ci] = id;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < points.length; i += 2) {
      minX = Math.min(minX, points[i]); maxX = Math.max(maxX, points[i]);
      minY = Math.min(minY, points[i + 1]); maxY = Math.max(maxY, points[i + 1]);
    }
    faces.push({ id, points, area: c.area, minX, minY, maxX, maxY, comp: find(hFrom[c.hs[0]]) });
  });

  // An outer cycle belongs to the smallest face of another component around it.
  cycles.forEach((c, ci) => {
    if (c.area > AREA_EPS) return;
    const v = hFrom[c.hs[0]], comp = find(v);
    faceOfCycle[ci] = smallestFaceAt(faces, vx[v], vy[v], f => f.comp !== comp);
  });

  graphEdges.forEach((ei, i) => {
    const e = edges[ei];
    e.left = faceOfCycle[cycleOf[2 * i]];
    e.right = faceOfCycle[cycleOf[2 * i + 1]];
    delete e.ka; delete e.kb;
  });
  for (const f of faces) delete f.comp;
  return { edges, faces };
}

/** Drop zero-width spikes (a dangling wall walked out and back); returns flat points. */
function removeSpurs(pts) {
  const same = (p, q) => Math.abs(p[0] - q[0]) < 1e-9 && Math.abs(p[1] - q[1]) < 1e-9;
  let changed = true, list = pts;
  while (changed && list.length > 2) {
    changed = false;
    const res = [];
    for (const p of list) {
      if (res.length && same(res[res.length - 1], p)) { changed = true; continue; }
      if (res.length >= 2 && same(res[res.length - 2], p)) { res.pop(); changed = true; continue; }
      res.push(p);
    }
    // Wrap-around spikes.
    while (res.length > 2 && (same(res[res.length - 1], res[1]) || same(res[0], res[res.length - 1]))) {
      if (same(res[0], res[res.length - 1])) res.pop();
      else { res.shift(); res.pop(); }
      changed = true;
    }
    list = res;
  }
  return list.length >= 3 ? list.flat() : [];
}

function smallestFaceAt(faces, x, y, filter = () => true) {
  let best = 0, bestArea = Infinity;
  for (const f of faces) {
    if (x < f.minX || x > f.maxX || y < f.minY || y > f.maxY || f.area >= bestArea) continue;
    if (!filter(f) || !pointInPolygon(f.points, x, y)) continue;
    best = f.id; bestArea = f.area;
  }
  return best;
}

/**
 * Where a light sits in the graph.
 * @returns {{face:number, containing:number[]}}  face = smallest bounded face
 *   around (x, y), 0 if none; containing = every face around it (never filled).
 */
export function locateLight(graph, x, y) {
  const containing = [];
  for (const f of graph.faces) {
    if (x < f.minX || x > f.maxX || y < f.minY || y > f.maxY) continue;
    if (pointInPolygon(f.points, x, y)) containing.push(f.id);
  }
  return { face: smallestFaceAt(graph.faces, x, y), containing };
}

/* -------------------------------------------- */
/*  CPU reference of the whole mask             */
/* -------------------------------------------- */

/**
 * Visibility (1 = fully lit, 0 = dark) at (px, py): what the light shader
 * gets from the GPU mask.
 * @param {{x:number, y:number, r:number, range:number}} light
 * @param {{face:number, containing:number[]}} loc  from locateLight
 */
export function maskVisibility(graph, light, loc, px, py) {
  if (sealedOut(graph, loc, px, py)) return 0;
  const sums = { full: 0, limited: 0 };
  for (const e of graph.edges) {
    const w = edgeWeight(e, light, loc.face);
    if (w.use) tally(sums, e, casterOcclusion({ e, mode: w.mode }, light, px, py));
  }
  return combineMask(sums.full, sums.limited);
}

/** Whether (px, py) lies outside the closed face the light stands in, or inside one the light stands outside of. */
function sealedOut(graph, loc, px, py) {
  const own = loc.face ? graph.faces[loc.face - 1] : null;
  if (own && !pointInPolygon(own.points, px, py)) return true;
  return graph.faces.some(f => faceHolds(f, px, py) && !loc.containing.includes(f.id));
}

function faceHolds(f, px, py) {
  if (px < f.minX || px > f.maxX) return false;
  if (py < f.minY || py > f.maxY) return false;
  return pointInPolygon(f.points, px, py);
}

/** How much of the light one casting edge `{ e, mode }` hides from (px, py); mode is the side it casts from (edgeWeight). */
function casterOcclusion({ e, mode }, light, px, py) {
  if (mode && cross(e.bx - e.ax, e.by - e.ay, px - e.ax, py - e.ay) * mode <= 0) return 0;
  return segmentOcclusion(px, py, light, e.ax, e.ay, e.bx, e.by, e.topA, e.topB, e.botA, e.botB);
}

function tally(sums, e, occ) {
  if (e.weight >= 1) sums.full += occ;
  else sums.limited += 0.5 * occ;
}

const casters = new WeakMap();

const CASTER_BINS = 256;
const BIN_ANGLE = 2 * Math.PI / CASTER_BINS;
/** Fewer casters than this are quicker to try than to sort by direction. */
const FEW_CASTERS = 24;

/**
 * The edges of `parts` that can cast on (px, py), each with its side rule and its bounding box, sorted once by their
 * direction from the light. A far light's rays are parallel, so its edges have no such direction and all are given.
 */
function castersOf(parts, px, py) {
  let sorted = casters.get(parts);
  if (!sorted) {
    const list = castingEdges(parts), byDirection = !parts.light.dir && list.length > FEW_CASTERS;
    casters.set(parts, sorted = { list, bins: byDirection ? directionBins(list, parts.light) : null });
  }
  if (!sorted.bins) return sorted.list;
  return sorted.bins[binAt(Math.atan2(py - parts.light.y, px - parts.light.x))];
}

const binAt = angle => ((Math.floor(angle / BIN_ANGLE) % CASTER_BINS) + CASTER_BINS) % CASTER_BINS;

/*
 * Every ray from the bulb to a point runs within the bulb's radius r of the line from its centre, so an edge at
 * distance d hides points up to asin(r / d) outside its own span. One that touches the bulb can hide any.
 */
function directionBins(list, { x, y, r }) {
  const bins = Array.from({ length: CASTER_BINS }, () => []);
  for (const c of list) {
    const { ax, ay, bx, by } = c.e, near = segDist(x, y, ax, ay, bx, by);
    if (near <= r) { for (const bin of bins) bin.push(c); continue; }
    const from = Math.atan2(ay - y, ax - x);
    const turn = Math.atan2(cross(ax - x, ay - y, bx - x, by - y), (ax - x) * (bx - x) + (ay - y) * (by - y));
    const spare = Math.asin(r / near) + BIN_ANGLE;
    const first = Math.floor((from + Math.min(0, turn) - spare) / BIN_ANGLE), last = Math.floor((from + Math.max(0, turn) + spare) / BIN_ANGLE);
    for (let k = first; k <= Math.min(last, first + CASTER_BINS - 1); k++) bins[((k % CASTER_BINS) + CASTER_BINS) % CASTER_BINS].push(c);
  }
  return bins;
}

function castingEdges(parts) {
  const list = [];
  for (const { graph, loc } of parts.walls) {
    for (const e of graph.edges) {
      const w = edgeWeight(e, parts.light, loc.face);
      if (w.use) list.push({ e, mode: w.mode, x0: Math.min(e.ax, e.bx), y0: Math.min(e.ay, e.by), x1: Math.max(e.ax, e.bx), y1: Math.max(e.ay, e.by) });
    }
  }
  return list;
}

/**
 * The share of a light that reaches (px, py), 0 to 1, from the parts its mask is drawn from: `rooms` is the graph
 * whose closed faces are filled, `walls` the graphs whose edges cast (the settled walls, then the moving ones), each
 * with where the light sits in it (locateLight). `light` is segmentOcclusion's, heights in px. On the floor the
 * answer is maskVisibility's. With `z` (px) the point is that high: a wall whose top lies under it casts nothing on it.
 * `parts` is read once: a caller with other walls or another light passes a new object.
 * @param {{light: object, rooms: {graph: object, loc: object}, walls: {graph: object, loc: object}[]}} parts
 */
export function litShare(parts, px, py, z) {
  if (sealedOut(parts.rooms.graph, parts.rooms.loc, px, py)) return 0;
  const from = parts.light;
  // segmentOcclusion takes a light at or under its floor for one with no height, so a point as high as the bulb sits just under it.
  const light = Number.isFinite(z) ? { ...from, floor: Math.min(z, (from.z ?? Infinity) - 1e-3) } : from;
  const box = reachBox(from, px, py);
  const sums = { full: 0, limited: 0 };
  for (const c of castersOf(parts, px, py)) {
    if (clearOf(c, box)) continue;
    tally(sums, c.e, casterOcclusion(c, light, px, py));
    if (sums.full >= 1) return 0;
  }
  return combineMask(sums.full, sums.limited);
}

/** The box round a point and the bulb it looks to: only a wall that meets it can stand between them. */
function reachBox(light, px, py) {
  const far = light.dir;
  const tx = far ? px + far[0] * far[2] : light.x, ty = far ? py + far[1] * far[2] : light.y;
  return { x0: Math.min(px, tx - light.r), y0: Math.min(py, ty - light.r), x1: Math.max(px, tx + light.r), y1: Math.max(py, ty + light.r) };
}

function clearOf(c, box) {
  if (c.x1 < box.x0 || c.x0 > box.x1) return true;
  return c.y1 < box.y0 || c.y0 > box.y1;
}

/** The light shader's formula: R = full occlusion, G = half the limited sum (both saturate at 1). */
export function combineMask(r, g) {
  r = Math.min(1, r); g = Math.min(1, g);
  return (1 - r) * (1 - Math.min(1, Math.max(0, 2 * g - 1)));
}

/** Whether an edge takes part for this light, and from which side (WEDGE_VERT). */
function edgeWeight(e, light, cFace) {
  const dist = segDist(light.x, light.y, e.ax, e.ay, e.bx, e.by);
  let use = e.weight > 0 && dist < light.range && dist > 1e-3, mode = 0;
  if (e.oneWay) {
    const cr = cross(e.bx - e.ax, e.by - e.ay, light.x - e.ax, light.y - e.ay);
    if (cr * e.oneWay <= 0) use = false;
  }
  if (e.left !== e.right) {
    if (e.left === cFace) mode = 1;
    else if (e.right === cFace) mode = -1;
    else use = false;
  }
  return { use, mode };
}

/**
 * Ground truth: sample the light disc and test every ray against every wall.
 * A ray is blocked by any full wall, two limited walls, or a one-way wall
 * whose blocking side holds the ray's light point. Parts of the bulb behind a
 * wall (as seen from its centre) don't emit: a light can't shine from inside
 * a wall.
 * @returns {number} visible fraction (1 = fully lit)
 */
export function bruteVisibility(segments, light, px, py, n = 1024) {
  const GOLDEN = Math.PI * (3 - Math.sqrt(5));
  let seen = 0, total = 0;
  for (let i = 0; i < n; i++) {
    const r = light.r * Math.sqrt((i + 0.5) / n), t = i * GOLDEN;
    const qx = light.x + r * Math.cos(t), qy = light.y + r * Math.sin(t);
    if (segments.some(s => (s.weight ?? 1) >= 1 && !s.oneWay && !isFinite3d(s, light)
      && segmentsCross(light.x, light.y, qx, qy, s.ax, s.ay, s.bx, s.by))) continue;
    total++;
    let limited = 0, blocked = false;
    for (const s of segments) {
      if (!segmentsCross(qx, qy, px, py, s.ax, s.ay, s.bx, s.by)) continue;
      // Finite wall: the 3D ray (floor point → bulb point at height H) only
      // hits it where it crosses below the wall's top.
      if (isFinite3d(s, light)) {
        const floor = light.floor ?? 0, H = light.z - floor;
        const [t, u] = crossParams(px, py, qx, qy, s.ax, s.ay, s.bx, s.by);
        const h = relTop(s.topA ?? Infinity, floor) * (1 - u) + relTop(s.topB ?? Infinity, floor) * u;
        const bA = Number.isFinite(s.botA ?? -Infinity) ? s.botA - floor : -Infinity;
        const bB = Number.isFinite(s.botB ?? -Infinity) ? s.botB - floor : -Infinity;
        const b = bA * (1 - u) + bB * u;
        if (!(t * H < h) || !(t * H > b || !Number.isFinite(b))) continue;
      }
      if (s.oneWay) {
        const cr = cross(s.bx - s.ax, s.by - s.ay, qx - s.ax, qy - s.ay);
        if (cr * s.oneWay <= 0) continue;
      }
      if ((s.weight ?? 1) >= 1) { blocked = true; break; }
      if (++limited >= 2) { blocked = true; break; }
    }
    if (!blocked) seen++;
  }
  return total ? seen / total : 0;
}

/** True when a segment has a top and the light is above the floor (heights apply). */
function isFinite3d(s, light) {
  const floor = light.floor ?? 0;
  return Number.isFinite(light.z) && light.z - floor > 0
    && (Number.isFinite(s.topA ?? Infinity) || Number.isFinite(s.topB ?? Infinity)
      || Number.isFinite(s.botA ?? -Infinity) || Number.isFinite(s.botB ?? -Infinity));
}

/** Parameters (t along p→q, u along a→b) of the crossing of two segments. */
function crossParams(px, py, qx, qy, ax, ay, bx, by) {
  const rx = qx - px, ry = qy - py, sx = bx - ax, sy = by - ay;
  const den = cross(rx, ry, sx, sy);
  return [cross(ax - px, ay - py, sx, sy) / den, cross(ax - px, ay - py, rx, ry) / den];
}

function segmentsCross(px, py, qx, qy, ax, ay, bx, by) {
  const d1 = cross(qx - px, qy - py, ax - px, ay - py), d2 = cross(qx - px, qy - py, bx - px, by - py);
  const d3 = cross(bx - ax, by - ay, px - ax, py - ay), d4 = cross(bx - ax, by - ay, qx - ax, qy - ay);
  return (d1 > 0) !== (d2 > 0) && (d3 > 0) !== (d4 > 0);
}

/* -------------------------------------------- */
/*  GPU buffers                                 */
/* -------------------------------------------- */

/**
 * Vertex data for the two passes, shared by every light on a level.
 * @param {ReturnType<typeof buildWallGraph>} graph
 * @param {(flat:number[]) => number[]} triangulate  e.g. PIXI.utils.earcut
 */
export function buildBuffers(graph, triangulate) {
  const n = graph.edges.length;
  const V = 6;   // vertices per wall: the light's centre + 5 on the far circle (see WEDGE_VERT)
  const aSegment = new Float32Array(n * V * 4), aInfo = new Float32Array(n * V * 4), aFaces = new Float32Array(n * V * 2);
  const aBounds = new Float32Array(n * V * 4);
  const IndexArray = n * V > 65535 ? Uint32Array : Uint16Array;
  const wIndex = new IndexArray(n * 12);
  graph.edges.forEach((e, i) => {
    for (let k = 0; k < V; k++) {
      const v = i * V + k;
      aSegment.set([e.ax, e.ay, e.bx, e.by], v * 4);
      aInfo.set([k, e.weight, e.oneWay, 0], v * 4);
      aFaces.set([e.left, e.right], v * 2);
      aBounds.set([
        Number.isFinite(e.topA) ? e.topA : NO_TOP_JS, Number.isFinite(e.topB) ? e.topB : NO_TOP_JS,
        Number.isFinite(e.botA) ? e.botA : -NO_TOP_JS, Number.isFinite(e.botB) ? e.botB : -NO_TOP_JS
      ], v * 4);
    }
    wIndex.set([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5].map(k => i * V + k), i * 12);
  });

  const pos = [], face = [], fIndex = [];
  for (const f of graph.faces) {
    const tris = triangulate(f.points);
    const base = pos.length / 2;
    for (let i = 0; i < f.points.length; i += 2) { pos.push(f.points[i], f.points[i + 1]); face.push(f.id); }
    for (const t of tris) fIndex.push(base + t);
  }
  const FIndexArray = pos.length / 2 > 65535 ? Uint32Array : Uint16Array;
  return {
    wedge: { aSegment, aInfo, aFaces, aBounds, index: wIndex, count: n },
    fill: { aPos: new Float32Array(pos), aFace: new Float32Array(face), index: new FIndexArray(fIndex), count: fIndex.length / 3 }
  };
}

/** Convex hull (monotone chain) of [x, y] points, counter-clockwise in math terms. */
function convexHull(points) {
  const pts = [...points].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  if (pts.length < 3) return pts;
  const crossO = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const p of pts) {
    while (lower.length >= 2 && crossO(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && crossO(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/**
 * Coverage polygon of one wall for a light far away (directional): every
 * point where the wall can hide part of the bulb lies behind it, on a ray
 * from a point of the wall pointing away from some bulb point. Those rays
 * leave each end within asin(R / distance) of the direction from the light's
 * centre; the hull of both ends and both extreme rays from each end (out to
 * `far` px) holds them all, whatever the wall's orientation.
 * @returns {number[][]} up to 6 [x, y] corners, convex.
 */
export function wallHull(light, ax, ay, bx, by, far) {
  const pd = light.dir;
  const dist = pd ? pd[2] : segDist(light.x, light.y, ax, ay, bx, by);
  const h = Math.asin(Math.min(1, light.r / Math.max(dist, 1e-3))) + 0.003;
  const pts = [[ax, ay], [bx, by]];
  for (const [ex, ey] of pts.slice()) {
    // Parallel rays (light.dir): every point's shadow runs straight away from the light.
    const t = pd ? Math.atan2(-pd[1], -pd[0]) : Math.atan2(ey - light.y, ex - light.x);
    for (const s of [-h, h]) pts.push([ex + far * Math.cos(t + s), ey + far * Math.sin(t + s)]);
  }
  return convexHull(pts);
}

/**
 * Wedge buffers for a far light (WEDGE_VERT_HULL): the same per-wall data as
 * buildBuffers, plus aPos, each wall's coverage polygon as a fan of 4
 * triangles over 6 corners (repeated corners make empty triangles).
 * @param {{x:number, y:number, r:number}} light  far light: centre and bulb radius (px)
 * @param {number[]} rect  the mask's world rect [x, y, w, h]
 */
export function buildHullBuffers(graph, light, rect) {
  const base = buildBuffers(graph, () => []).wedge;
  const n = graph.edges.length, V = 6;
  const aPos = new Float32Array(n * V * 2);
  const corners = [[rect[0], rect[1]], [rect[0] + rect[2], rect[1]], [rect[0], rect[1] + rect[3]], [rect[0] + rect[2], rect[1] + rect[3]]];
  graph.edges.forEach((e, i) => {
    // Far enough to pass every corner of the mask from either end of the wall.
    let far = Math.hypot(e.bx - e.ax, e.by - e.ay);
    for (const [cx, cy] of corners) far = Math.max(far, Math.hypot(cx - e.ax, cy - e.ay), Math.hypot(cx - e.bx, cy - e.by));
    const hull = wallHull(light, e.ax, e.ay, e.bx, e.by, 2 * far + 10);
    for (let k = 0; k < V; k++) {
      const p = hull[Math.min(k, hull.length - 1)];
      aPos[(i * V + k) * 2] = p[0];
      aPos[(i * V + k) * 2 + 1] = p[1];
    }
  });
  return { ...base, aPos };
}

/* -------------------------------------------- */
/*  Shaders                                     */
/* -------------------------------------------- */

/** Elevations at or above this (px) mean "none" (no wall top, light height unknown) on the GPU. */
export const NO_TOP = "1.0e29";
const NO_TOP_JS = 1e30;

/** Most faces a light can sit inside (nested rooms) that are kept unfilled. */
export const MAX_CONTAINING = 16;

const COMMON_GLSL = `
float segDist(vec2 p, vec2 a, vec2 b) {
  vec2 e = b - a;
  float t = clamp(dot(p - a, e) / max(dot(e, e), 1e-12), 0.0, 1.0);
  return length(a + e * t - p);
}
`;

/**
 * Wedge pass vertex shader, in two flavours:
 * - fan (point lights): one fan per wall from the light's centre, wide enough
 *   to cover every point where the wall can hide part of the disc;
 * - hull (lights far away, e.g. directional): each wall's coverage polygon is
 *   computed on the CPU (buildHullBuffers) and passed in aPos; a fan from a
 *   light a million px away would cover the whole mask for every wall.
 * projectionMatrix maps mask texels to clip space (PIXI's render-texture one:
 * texel row 0 at clip y = −1, so gl_FragCoord.y counts texels from the rect's top).
 */
function wedgeVert(hull) {
  return `#version 300 es
precision highp float;
in vec4 aSegment;          // ax, ay, bx, by (world px)
in vec4 aInfo;             // corner 0..5, weight, oneWay, unused
in vec2 aFaces;            // left face, right face
in vec4 aBounds;           // wall top at a, b; bottom at a, b: elevation px (|v| ≥ NO_TOP = none)
${hull ? "in vec2 aPos;              // this corner of the wall's coverage polygon (world px)" : ""}
uniform mat3 projectionMatrix;
uniform vec4 uRect;        // mask rect in world px: x, y, w, h
uniform vec2 uSize;        // mask size in texels
uniform vec4 uLight;       // x, y, bulb radius R, range
uniform float uCFace;      // face the light sits in
// flat: per-wall constants, nothing to interpolate (GLSL 300 es / WebGL2).
flat out vec4 vSeg;
flat out float vWeight;
flat out float vMode;
flat out vec4 vBounds;
${COMMON_GLSL}
void main() {
  vec2 a = aSegment.xy, b = aSegment.zw, c = uLight.xy;
  float dist = segDist(c, a, b);
  float R = max(1e-4, min(uLight.z, 0.999 * dist));
  float cr = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  bool use = aInfo.y > 0.0 && dist < uLight.w && dist > 1e-3;
  if (aInfo.z != 0.0 && cr * aInfo.z <= 0.0) use = false;
  float mode = 0.0;
  if (aFaces.x != aFaces.y) {
    if (aFaces.x == uCFace) mode = 1.0;
    else if (aFaces.y == uCFace) mode = -1.0;
    else use = false;
  }
${hull ? `  vec2 p = aPos;` : `  // Coverage: a fan from the light's centre over every direction in which the
  // wall can hide part of the bulb (its angular span from the centre, widened
  // on both sides by the bulb's half-angle at the wall's nearest point), out
  // to 2 × range. Vertex 0 is the centre, 1..5 are spread over the span on
  // that circle (≤ 90° apart, so the fan's outer edges stay outside the
  // light's range). Robust for walls pointing straight at the light; points
  // in the fan that the wall can't shade get exactly 0 in the fragment shader.
  float k = aInfo.x;
  float ta = atan(a.y - c.y, a.x - c.x), tb = atan(b.y - c.y, b.x - c.x);
  float d = tb - ta;
  if (d > 3.14159265) d -= 6.28318531;
  if (d < -3.14159265) d += 6.28318531;
  float halfA = asin(clamp(R / max(dist, 1e-4), 0.0, 1.0)) + 0.02;
  float t0 = min(ta, ta + d) - halfA, span = abs(d) + 2.0 * halfA;
  if (span > 6.2) { t0 = 0.0; span = 6.28318531; }
  vec2 p = c;
  if (k > 0.5) {
    float t = t0 + span * (k - 1.0) / 4.0;
    p = c + 2.0 * uLight.w * vec2(cos(t), sin(t));
  }`}
  if (!use) p = a;
  vSeg = aSegment;
  vBounds = aBounds;
  vWeight = aInfo.y;
  vMode = mode;
  vec2 local = (p - uRect.xy) / uRect.zw * uSize;
  gl_Position = vec4((projectionMatrix * vec3(local, 1.0)).xy, 0.0, 1.0);
}
`;
}

export const WEDGE_VERT = wedgeVert(false);
/** Wedge pass for far lights: coverage polygons from buildHullBuffers (aPos). */
export const WEDGE_VERT_HULL = wedgeVert(true);

export const WEDGE_FRAG = `#version 300 es
precision highp float;
flat in vec4 vSeg;
flat in float vWeight;
flat in float vMode;
flat in vec4 vBounds;
out vec4 fragColor;
uniform vec4 uLight;
uniform vec4 uRect;
uniform vec2 uSize;
uniform float uLightZ;     // light elevation, px (≥ NO_TOP: heights ignored)
uniform float uFloor;      // floor elevation, px
uniform float uMaxSteps;   // most strips for a finite shadow's disc area (Quality)
uniform vec3 uFar;         // a far light: unit direction to it, its distance (z = 0: an ordinary light)
${COMMON_GLSL}
float discCdf(float x) {
  x = clamp(x, -1.0, 1.0);
  return 0.5 + (x * sqrt(1.0 - x * x) + asin(x)) / 3.14159265358979;
}
// Half-planes a0 + aS·σ + aT·τ ≥ 0 in disc units (see wedgeLine, cutLine and
// clippedDiscArea in JS, which this mirrors).
vec3 wedgeLine(float lat, float dep, float lat2, float dep2, float D, float R) {
  float len = max(length(vec2(lat, dep)), 1e-9);
  float ux = lat / len, uy = dep / len;
  float side = ux * dep2 - uy * lat2 >= 0.0 ? 1.0 : -1.0;
  return vec3(side * ux * D / R, -side * uy, side * ux);
}
float outside(vec3 w) { return discCdf(-w.x / length(w.yz)); }
vec3 cutLine(float sA, float tA, float sB, float tB, float tP, bool beyond, out bool ok) {
  float mS = -(tB - tA), mT = sB - sA;
  ok = length(vec2(mS, mT)) >= 1e-9;
  float gP = mS * (0.0 - sA) + mT * (tP - tA);
  float sideP = gP >= 0.0 ? 1.0 : -1.0;
  float sgn = beyond ? -sideP : sideP;
  return vec3(sgn * (-mS * sA - mT * tA), sgn * mS, sgn * mT);
}
bool inWedge(vec3 w0, vec3 w1, float sg, float t) {
  return w0.x + w0.y * sg + w0.z * t >= -1e-5 && w1.x + w1.y * sg + w1.z * t >= -1e-5;
}
// Ends of line w's chord through the disc that lie on the other line's side.
void chordEnds(vec3 w, vec3 other, inout float lo, inout float hi, inout bool none) {
  float m = length(w.yz), dc = w.x / m;
  if (dc <= -1.0) { none = true; return; }
  if (dc >= 1.0) return;
  float fx = -dc * w.y / m, fy = -dc * w.z / m;
  float h = sqrt(1.0 - dc * dc), tx = -w.z / m, ty = w.y / m;
  for (int k = 0; k < 2; k++) {
    float sg = k == 0 ? -1.0 : 1.0;
    float s = fx + sg * h * tx, t = fy + sg * h * ty;
    if (other.x + other.y * s + other.z * t >= -1e-5) { lo = min(lo, s); hi = max(hi, s); }
  }
}
float clippedDiscArea(vec3 w0, vec3 w1, bool hasW, vec3 Wc, bool hasT, vec3 T, bool hasB, vec3 B, float n) {
  float lo = 1e9, hi = -1e9;
  bool none = false;
  chordEnds(w0, w1, lo, hi, none);
  chordEnds(w1, w0, lo, hi, none);
  if (none) return 0.0;
  if (inWedge(w0, w1, -1.0, 0.0)) lo = -1.0;
  if (inWedge(w0, w1, 1.0, 0.0)) hi = 1.0;
  if (!(hi > lo)) return 0.0;
  float step = (hi - lo) / n;
  float area = 0.0;
  for (int i = 0; i < ${FINITE_STEPS}; i++) {
    if (float(i) >= n) break;
    float sg = lo + (float(i) + 0.5) * step;
    float w = sqrt(max(0.0, 1.0 - sg * sg));
    float a = -w, b = w;
    for (int j = 0; j < 5; j++) {
      vec3 P = j == 0 ? w0 : j == 1 ? w1 : j == 2 ? Wc : j == 3 ? T : B;
      if ((j == 2 && !hasW) || (j == 3 && !hasT) || (j == 4 && !hasB)) continue;
      float v = P.x + P.y * sg;
      if (abs(P.z) < 1e-12) { if (v < 0.0) { a = 1.0; b = 0.0; } continue; }
      float t = -v / P.z;
      if (P.z > 0.0) a = max(a, t); else b = min(b, t);
    }
    area += max(0.0, b - a) * step;
  }
  return area;
}
void main() {
  // The texel's world position from gl_FragCoord, not the interpolated vWorld:
  // every wall's pentagon must see exactly the same point, or walls sharing a
  // vertex disagree about it and leave cracks in the umbra (worst with small R).
  vec2 p = uRect.xy + gl_FragCoord.xy / uSize * uRect.zw;
  float maxSteps = uMaxSteps >= 1.0 ? min(uMaxSteps, ${FINITE_STEPS}.0) : ${FINITE_STEPS}.0;
  vec2 a = vSeg.xy, b = vSeg.zw, c = uLight.xy;
  float occ = 0.0;
  float side = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  // A far light: parallel rays (as segmentOcclusion with light.dir).
  bool far = uFar.z > 0.0;
  vec2 d = far ? uFar.xy * uFar.z : c - p;
  float D = length(d);
  if ((vMode == 0.0 || side * vMode > 0.0) && D > 1e-3) {
    vec2 dir = d / D, n = vec2(-dir.y, dir.x);
    float R = max(1e-4, min(uLight.z, 0.999 * (far ? D : segDist(c, a, b))));
    float ta = dot(a - p, dir), tb = dot(b - p, dir), dt = tb - ta;
    float eps = 1e-4 * min(D, 300.0);
    float u0 = 0.0, u1 = 1.0;
    if (abs(dt) < 1e-9) {
      if (ta < eps || ta > D + R) u1 = -1.0;
    } else {
      float ue = (eps - ta) / dt;
      if (dt > 0.0) u0 = max(u0, ue);
      else u1 = min(u1, ue);
    }
    if (u1 > u0) {
      // Exact endpoints when unclipped, so walls sharing a vertex agree on it.
      vec2 e0 = u0 <= 0.0 ? a : a + (b - a) * u0;
      vec2 e1 = u1 >= 1.0 ? b : a + (b - a) * u1;
      float lat0 = dot(e0 - p, n), dep0 = dot(e0 - p, dir);
      float lat1 = dot(e1 - p, n), dep1 = dot(e1 - p, dir);
      // The wall's wedge seen from p, as two half-planes in disc units.
      vec3 w0 = wedgeLine(lat0, dep0, lat1, dep1, D, R);
      vec3 w1 = wedgeLine(lat1, dep1, lat0, dep0, D, R);
      // Only bulb points beyond the wall itself are hidden (its line, scale 1).
      bool okW;
      vec3 Wc = cutLine(lat0 / R, (dep0 - D) / R, lat1 / R, (dep1 - D) / R, -D / R, true, okW);
      float wallDc = okW ? Wc.x / length(Wc.yz) : 1.0;
      bool wallCuts = okW && wallDc < 1.0;
      float fullOcc = wallDc <= -1.0 ? 0.0
        : !wallCuts ? clamp(1.0 - outside(w0) - outside(w1), 0.0, 1.0)
        : clippedDiscArea(w0, w1, true, Wc, false, Wc, false, Wc, maxSteps) / 3.14159265358979;
      // Heights (finite shadows), as segmentOcclusion in JS.
      float H = uLightZ - uFloor;
      if (uLightZ >= ${NO_TOP} || !(H > 0.0)) {
        occ = fullOcc;
      } else {
        float hA = vBounds.x < ${NO_TOP} ? vBounds.x - uFloor : ${NO_TOP};
        float hB = vBounds.y < ${NO_TOP} ? vBounds.y - uFloor : ${NO_TOP};
        float bA = vBounds.z > -${NO_TOP} ? vBounds.z - uFloor : -${NO_TOP};
        float bB = vBounds.w > -${NO_TOP} ? vBounds.w - uFloor : -${NO_TOP};
        float h0 = mix(hA, hB, max(u0, 0.0)), h1 = mix(hA, hB, min(u1, 1.0));
        float b0 = mix(bA, bB, max(u0, 0.0)), b1 = mix(bA, bB, min(u1, 1.0));
        bool topLine = hA < ${NO_TOP} && hB < ${NO_TOP} && (h0 < H || h1 < H);
        bool botLine = bA > -${NO_TOP} && bB > -${NO_TOP} && (b0 > 0.0 || b1 > 0.0);
        if (!topLine && !botLine) occ = fullOcc;
        else if ((topLine && h0 <= 0.0 && h1 <= 0.0) || (botLine && b0 >= H && b1 >= H)) occ = 0.0;
        else {
          float kt0 = H / max(h0, 1e-6), kt1 = H / max(h1, 1e-6);
          float kb0 = H / max(b0, 1e-6), kb1 = H / max(b1, 1e-6);
          bool okT, okB;
          vec3 T = cutLine(kt0 * lat0 / R, (kt0 * dep0 - D) / R, kt1 * lat1 / R, (kt1 * dep1 - D) / R, -D / R, true, okT);
          vec3 B = cutLine(kb0 * lat0 / R, (kb0 * dep0 - D) / R, kb1 * lat1 / R, (kb1 * dep1 - D) / R, -D / R, false, okB);
          // Strips: about one per texel of this soft edge (the bulb's image on the floor through
          // the wall, stretched by how much taller the light is than the wall), 4 to uMaxSteps.
          // A narrow edge can't show finer steps than its texels.
          float dp = clamp(0.5 * (dep0 + dep1), 0.0, D), dl = max(D - dp, 1e-3);
          float stretch = min(8.0, max(1.0, max(topLine ? max(kt0, kt1) : 1.0, botLine ? max(kb0, kb1) : 1.0)));
          float edgeTexels = 2.0 * R * max(1.0, dp / dl) * stretch / max(uRect.z / uSize.x, 1e-3);
          float n = clamp(ceil(edgeTexels), min(4.0, maxSteps), maxSteps);
          occ = wallDc <= -1.0 ? 0.0 : clippedDiscArea(w0, w1, wallCuts, Wc, topLine && okT, T, botLine && okB, B, n) / 3.14159265358979;
        }
      }
    }
  }
  // R: full walls. G: limited walls at half weight (two block).
  fragColor = vWeight >= 1.0 ? vec4(occ, 0.0, 0.0, 0.0) : vec4(0.0, 0.5 * occ, 0.0, 0.0);
}
`;

/**
 * Fill passes.
 * - uOnly < 0: closed faces the light is outside of (all but uSkip) → dark.
 * - uOnly ≥ 0: only that face, drawn with an erase blend over a mask cleared
 *   to dark: the light's own closed room is the only place it can reach.
 */
export const FILL_VERT = `
precision highp float;
attribute vec2 aPos;
attribute float aFace;
uniform mat3 projectionMatrix;
uniform vec4 uRect;
uniform vec2 uSize;
uniform float uSkip[${MAX_CONTAINING}];
uniform float uOnly;
void main() {
  bool skip = false;
  if (uOnly >= 0.0) skip = aFace != uOnly;
  else for (int i = 0; i < ${MAX_CONTAINING}; i++) if (uSkip[i] == aFace) skip = true;
  vec2 local = (aPos - uRect.xy) / uRect.zw * uSize;
  vec2 clip = (projectionMatrix * vec3(local, 1.0)).xy;
  gl_Position = skip ? vec4(-2.0, -2.0, 0.0, 1.0) : vec4(clip, 0.0, 1.0);
}
`;

export const FILL_FRAG = `
precision mediump float;
// R: dark. B (0.50.34): sealed off (a closed room the light is outside of): no light at all, whatever its shadow darkness.
void main() { gl_FragColor = vec4(1.0, 0.0, 1.0, 1.0); }
`;

const MIX = /mix\(\s*computedBackgroundColor\s*,\s*finalColor\s*,\s*depth\s*\)/;

/**
 * How every reader decodes a mask texel: red is shadow, green past one half is a Limited wall's shadow, blue is a
 * closed room the light is outside of (no light at all, whatever the shadow darkness).
 */
export const MASK_DECODE_GLSL = `
float penumbraMaskLit(vec4 m) { return (1.0 - m.r) * (1.0 - clamp(2.0 * m.g - 1.0, 0.0, 1.0)); }
// The share of the light a texel lets through: a light of shadow darkness d lets (1 - d) of itself through its shadows.
float penumbraMaskShare(vec4 m, float d) { return mix(1.0, penumbraMaskLit(m), d) * (1.0 - m.b); }
`;

// PENUMBRA_SOFT / penumbraLit: for a gobo (projection.js), which only colours the lit part (not what a
// shadow lets through).
const maskGlsl = tex => `
#define PENUMBRA_SOFT 1
uniform sampler2D penumbraMask;
uniform float penumbraEnabled;   // 0 = off; else 2 - the light's shadow darkness (1 = fully dark shadows)
uniform vec4 penumbraRect;   // the mask's rect in this light's vUvs: offset xy, size zw ((0,0,1,1) = the whole square)
${MASK_DECODE_GLSL}
float penumbraLit(vec2 uv) {
  if (penumbraEnabled < 0.5) return 1.0;
  vec2 q = (uv - penumbraRect.xy) / penumbraRect.zw;
  if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) return 1.0;
  return penumbraMaskLit(${tex}(penumbraMask, q));
}
float penumbraVisibility(vec2 uv) {
  if (penumbraEnabled < 0.5) return 1.0;
  vec2 q = (uv - penumbraRect.xy) / penumbraRect.zw;
  if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) return 1.0;
  return penumbraMaskShare(${tex}(penumbraMask, q), clamp(2.0 - penumbraEnabled, 0.0, 1.0));
}
`;

// Lights adding up (0.49): Foundry's illumination ends with mix(darkness, light, depth) and keeps the brightest
// light at each point. Drawn as a light's companion (shared.js makeCompanion: penumbraAdd = how much lights add
// up), the light gives only its own part above the darkness, as a share of the room left above it, × that.
const MIX_GLSL = `
uniform float penumbraAdd;   // 0: as core; > 0: drawn as the light's companion, its share × this
uniform float penumbraLevelCut; // 0.50: the light's part above the darkness × (1 − this) (Brightness on its curve; 0 = core)
uniform float penumbraExpo;  // 0.50.32: > 0: drawn into the overexposure's sum (exposure.js): its shape × this, in every channel
vec3 penumbraMix(vec3 bg, vec3 c, float d) {
  if (penumbraExpo > 0.0) return vec3(clamp(d * max(c.r, max(c.g, c.b)), 0.0, 1.0) * penumbraExpo);
  vec3 m = bg + (mix(bg, c, d) - bg) * (1.0 - penumbraLevelCut);
  if (penumbraAdd <= 0.0) return m;
  return clamp(max(m - bg, vec3(0.0)) / max(vec3(1.0) - bg, vec3(1e-3)), 0.0, 1.0) * penumbraAdd;
}
`;

/**
 * Multiplies a light's output by the mask (host/shader-patch.js applies it). vUvs spans the source's bounding
 * square (Foundry convention), which is exactly the mask's rect.
 */
export const MASK_PATCH = {
  id: "mask",
  declare: ({ tex, body }) => `${maskGlsl(tex)}\nuniform float penumbraTintCut;${MIX.test(body) ? MIX_GLSL : ""}`,
  rewrite: body => body.replace(new RegExp(MIX, "g"), "penumbraMix(computedBackgroundColor, finalColor, depth)"),
  // penumbraTintCut (0.50): the coloration layer's tint × (1 − this): the light's level on the Brightness curve
  // (0 = core: a shader built without it, unset, is left as it was).
  // 0.50.32: drawn into the overexposure's sum, its alpha carries the same (the sum keeps the brightest there).
  leave: ({ out, body }) => `  ${out}.rgb *= 1.0 - penumbraTintCut;\n  ${out} *= penumbraVisibility(vUvs);${MIX.test(body) ? `\n  if (penumbraExpo > 0.0) ${out}.a = ${out}.r;` : ""}`
};
