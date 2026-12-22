/**
 * Penumbra – Soft Shadows: the mask's maths on the CPU (0.4.0, penumbra wedges). The wall graph is
 * wall-graph.js; the shaders that draw the mask, and their vertex buffers, are mask-glsl.js.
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
 * Coordinates are canvas pixels, y down. Heights (a wall's top and bottom, the
 * light's own) are elevations in px; a wall lower than the bulb casts a finite
 * shadow (segmentOcclusion).
 */

import { pointInPolygon, segDistance } from "./polygon.js";

/* -------------------------------------------- */
/*  Small helpers                               */
/* -------------------------------------------- */

const cross = (ax, ay, bx, by) => ax * by - ay * bx;

export const MIN_TEXEL = 0.25;

/** The factor every mask's texel grows by so that masks wanting `wanted` bytes fit `budget` bytes. 1 while they fit. */
export function texelFactor(wanted, budget) {
  return wanted > budget ? Math.sqrt(wanted / budget) : 1;
}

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
 * @returns {{ rect: number[], size: number, tw: number, th: number }}
 */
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

/** Fraction of a unit disc's area with lateral coordinate below x (x in disc radii). */
function discCdf(x) {
  x = Math.min(1, Math.max(-1, x));
  return 0.5 + (x * Math.sqrt(1 - x * x) + Math.asin(x)) / Math.PI;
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
  const R = Math.max(1e-4, Math.min(light.r, 0.999 * (far ? D : segDistance(cx, cy, ax, ay, bx, by))));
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
    const { ax, ay, bx, by } = c.e, near = segDistance(x, y, ax, ay, bx, by);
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
  const dist = segDistance(light.x, light.y, e.ax, e.ay, e.bx, e.by);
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
