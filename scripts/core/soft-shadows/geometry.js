// Every light is a disc of radius R (its bulb); the light reaching a floor point is the share of that disc it sees.
// Coordinates are canvas pixels, y down; heights are elevations in px.

import { cross, pointInPolygon, segDistance } from "../polygon.js";
import { roofOver } from "./roofs.js";

export const MIN_TEXEL = 0.25;

// The factor every mask's texel grows by so that masks wanting `wanted` bytes fit `budget` bytes; 1 while they fit.
export function texelFactor(wanted, budget) {
  return wanted > budget ? Math.sqrt(wanted / budget) : 1;
}

// A mask rect [x, y, w, h] that stays put while its area moves a little. Texel sizes step by 1, 1.25, 1.5, 1.75 × 2^n
// and the corner snaps to the texel grid, so texels keep their world positions and shadow edges hold still.
export function stableMaskRect(want, maxTexels, prevSize, minSize = 1) {
  const [x, y, w, h] = want;
  const side = Math.max(w, h, 1);
  const size = texelSize(side, Math.max(16, maxTexels), Math.max(MIN_TEXEL, minSize), prevSize);
  const eps = 1e-6;
  const x0 = Math.floor(x / size + eps) * size, y0 = Math.floor(y / size + eps) * size;
  const nx = Math.ceil((x + w - x0) / size - eps), ny = Math.ceil((y + h - y0) / size - eps);
  const tw = Math.max(64, Math.ceil(nx / 64) * 64), th = Math.max(64, Math.ceil(ny / 64) * 64);
  return { rect: [x0, y0, tw * size, th * size], size, tw, th };
}

const TEXEL_STEPS = [1, 1.25, 1.5, 1.75];

// The previous size while it still fits and fills most of the cap; otherwise the smallest step that fits.
function texelSize(side, cap, least, prevSize) {
  const fits = s => s >= least && side / s <= cap;
  const stillFits = prevSize > 0 && fits(prevSize);
  const fillsCap = prevSize === least || side / prevSize >= 0.7 * cap;
  if (stillFits && fillsCap) return prevSize;
  for (let e = MIN_TEXEL; ; e *= 2) {
    const m = TEXEL_STEPS.find(step => fits(step * e));
    if (m) return m * e;
  }
}

// Fraction of a unit disc's area with lateral coordinate below x (x in disc radii).
function discCdf(x) {
  x = Math.min(1, Math.max(-1, x));
  return 0.5 + (x * Math.sqrt(1 - x * x) + Math.asin(x)) / Math.PI;
}

// Lateral samples used to integrate a finite wall's occlusion (CPU and GPU).
export const FINITE_STEPS = 24;

// Height of a wall top above the floor; Infinity when it has none.
const relTop = (top, floor) => (Number.isFinite(top) ? top - floor : Infinity);

// Height of a wall bottom above the floor; -Infinity when it has none.
const relBottom = (bottom, floor) => (Number.isFinite(bottom) ? bottom - floor : -Infinity);

const bothFinite = (a, b) => Number.isFinite(a) && Number.isFinite(b);

// Fraction of the light disc hidden from (px, py) by one segment, whichever side the point is on. Mirrors WEDGE_FRAG.
// light.r is the bulb radius, light.z and light.floor elevations; a wall shorter than the bulb casts a finite shadow.
// seg is { ax, ay, bx, by } with optional elevations topA, topB, botA, botB.
export function segmentOcclusion(px, py, light, seg) {
  const span = frontSpan(px, py, light, seg);
  if (!span) return 0;
  const wedge = wedgeOf(span);
  if (!wedge) return 0;
  // Only bulb points beyond the wall itself are hidden: its line, as a cut with scale 1.
  const wallCut = cutLine(span, 1, 1, true);
  // Signed distance of the disc centre from the wall's line (disc radii), hidden side positive.
  const wallDc = wallCut ? wallCut.a0 / Math.hypot(wallCut.aS, wallCut.aT) : 1;
  if (wallDc <= -1) return 0;                             // the whole bulb is in front of the wall
  const lines = heightLines(span, light, seg);
  if (!lines) return shareBehindWall(wedge, wallCut, wallDc);
  if (outOfReach(lines)) return 0;
  const planes = [wedge[0], wedge[1]];
  if (wallDc < 1) planes.push(wallCut);
  appendHeightCuts(planes, span, lines);
  return clippedDiscArea(planes, wedge) / Math.PI;
}

// The part of a segment in front of (px, py), seen along the ray to the light: the distance D to the light, the bulb
// radius R, the kept range u0..u1 along the segment, and each end's lateral offset and depth. Null when none is left.
function frontSpan(px, py, light, seg) {
  const far = light.dir;
  // A far light (light.dir = [x, y, D]) casts parallel rays, so its soft edges meet its hard shape (parallelLitPolygon).
  const dX = far ? far[0] * far[2] : light.x - px, dY = far ? far[1] * far[2] : light.y - py, D = Math.hypot(dX, dY);
  if (D <= 1e-3) return null;
  const R = Math.max(1e-4, Math.min(light.r, 0.999 * (far ? D : segDistance(light.x, light.y, seg.ax, seg.ay, seg.bx, seg.by))));
  const ray = { px, py, dirX: dX / D, dirY: dY / D, D, R };
  const clip = frontClip(depthAt(ray, seg.ax, seg.ay), depthAt(ray, seg.bx, seg.by), ray);
  if (!clip) return null;
  return { D, R, u0: clip[0], u1: clip[1], e0: endAt(ray, seg, clip[0]), e1: endAt(ray, seg, clip[1]) };
}

const depthAt = (ray, x, y) => (x - ray.px) * ray.dirX + (y - ray.py) * ray.dirY;

// Keep only the part of the segment in front of the point (positive depth); the wall's own line decides which bulb
// points are behind it. ta and tb are the depths of the segment's ends.
function frontClip(ta, tb, { D, R }) {
  // Capped: for a far light 1e-4·D would skip walls right next to the point.
  const eps = 1e-4 * Math.min(D, 300);
  const dt = tb - ta;
  if (Math.abs(dt) < 1e-9) return ta < eps || ta > D + R ? null : [0, 1];
  const ue = (eps - ta) / dt;
  const u0 = dt > 0 ? Math.max(0, ue) : 0, u1 = dt > 0 ? 1 : Math.min(1, ue);
  return u1 > u0 ? [u0, u1] : null;
}

// An unclipped end uses its exact point and depth, so walls sharing a vertex project it alike (no cracks in umbrae).
function along(a, b, u) {
  if (u <= 0) return a;
  if (u >= 1) return b;
  return a + (b - a) * u;
}

function endAt(ray, seg, u) {
  const x = along(seg.ax, seg.bx, u), y = along(seg.ay, seg.by, u);
  return { lat: (x - ray.px) * -ray.dirY + (y - ray.py) * ray.dirX, dep: depthAt(ray, x, y) };
}

// The wall's wedge as seen from p, between the lines p→e0 and p→e1. Each line is a half-plane in disc units (σ
// across, τ along p → light, from the disc's centre): a0 + aS·σ + aT·τ ≥ 0 on the wedge side.
function wedgeOf(span) {
  const first = wedgeLine(span.e0, span.e1, span), second = wedgeLine(span.e1, span.e0, span);
  return first && second ? [first, second] : null;
}

// Exact when the whole bulb is behind the wall: the disc minus what lies outside each wedge line. Otherwise
// integrate with the wall's line as one more cut.
function shareBehindWall(wedge, wallCut, wallDc) {
  if (wallDc >= 1) return Math.min(1, Math.max(0, 1 - wedge[0].out - wedge[1].out));
  return clippedDiscArea([wedge[0], wedge[1], wallCut], wedge) / Math.PI;
}

// The wall's top and bottom over the span, as heights above the floor point under a bulb at height H. Null when
// neither limits the shadow.
function heightLines(span, light, seg) {
  const floor = light.floor ?? 0;
  const H = (light.z ?? Infinity) - floor;
  if (!(H > 0) || !Number.isFinite(H)) return null;
  const hA = relTop(seg.topA, floor), hB = relTop(seg.topB, floor);
  const bA = relBottom(seg.botA, floor), bB = relBottom(seg.botB, floor);
  const h0 = hA + (hB - hA) * span.u0, h1 = hA + (hB - hA) * span.u1;
  const b0 = bA + (bB - bA) * span.u0, b1 = bA + (bB - bA) * span.u1;
  // Top line: blocked only beyond it (the ray is still below the top).
  const hasTop = bothFinite(h0, h1) && Math.min(h0, h1) < H;
  // Bottom line (a wall hanging above the floor): blocked only before it (the ray has already risen above the bottom).
  const hasBottom = bothFinite(b0, b1) && Math.max(b0, b1) > 0;
  if (!hasTop && !hasBottom) return null;
  return { H, hasTop, h0, h1, hasBottom, b0, b1 };
}

// A wall with its top at the floor, or its bottom at the bulb's height, stands in no ray's way.
function outOfReach(lines) {
  if (lines.hasTop && Math.max(lines.h0, lines.h1) <= 0) return true;
  return lines.hasBottom && Math.min(lines.b0, lines.b1) >= lines.H;
}

// Each cut: the wall's edge scaled from the floor point by H / height.
const heightScale = (H, z) => H / Math.max(z, 1e-6);

function appendHeightCuts(planes, span, { H, hasTop, h0, h1, hasBottom, b0, b1 }) {
  const topCut = hasTop && cutLine(span, heightScale(H, h0), heightScale(H, h1), true);
  if (topCut) planes.push(topCut);
  const bottomCut = hasBottom && cutLine(span, heightScale(H, b0), heightScale(H, b1), false);
  if (bottomCut) planes.push(bottomCut);
}

// The half-plane on the wedge side of the line p→e (e at lateral `lat`, depth `dep` from p), in disc units, plus
// `out`: the exact fraction of the disc on the other side.
function wedgeLine(e, other, { D, R }) {
  const len = Math.hypot(e.lat, e.dep);
  if (!(len > 1e-9)) return null;
  const ux = e.lat / len, uy = e.dep / len;             // direction p→e in (across, along)
  // cross(u, v) = ux·v_along − uy·v_across; sign of the other end = wedge side.
  const side = Math.sign(ux * other.dep - uy * other.lat) || 1;
  // cross(u, q − p) for q = c + R(σ, τ): (q − p) = (Rσ, D + Rτ).
  const a0 = side * ux * D / R, aS = -side * uy, aT = side * ux;
  // Signed distance of the disc centre from the line (disc radii), wedge side positive.
  const dc = a0 / Math.hypot(aS, aT);
  return { a0, aS, aT, out: discCdf(-dc) };
}

// Half-plane of the cut line through the span's ends, each scaled from the floor point by k0 and k1: blocked side
// away from (beyond) or towards the floor point (0, −D/R).
function cutLine({ D, R, e0, e1 }, k0, k1, beyond) {
  const sA = k0 * e0.lat / R, tA = (k0 * e0.dep - D) / R, sB = k1 * e1.lat / R, tB = (k1 * e1.dep - D) / R;
  const mS = -(tB - tA), mT = sB - sA;
  if (Math.hypot(mS, mT) < 1e-9) return null;
  const sideP = Math.sign(mS * (0 - sA) + mT * (-D / R - tA)) || 1;
  const sign = beyond ? -sideP : sideP;
  return { a0: sign * (-mS * sA - mT * tA), aS: sign * mS, aT: sign * mT };
}

// Area of the unit disc inside every half-plane a0 + aS·σ + aT·τ ≥ 0, by the midpoint rule over FINITE_STEPS strips
// in σ within the wedge's σ range. Mirrors the GLSL.
function clippedDiscArea(planes, wedge) {
  const range = sigmaRange(wedge);
  if (!range) return 0;
  const step = (range.hi - range.lo) / FINITE_STEPS;
  let area = 0;
  for (let i = 0; i < FINITE_STEPS; i++) area += stripLength(planes, range.lo + (i + 0.5) * step) * step;
  return area;
}

const TOL = 1e-5;
const onWedgeSide = (w, sg, t) => w.a0 + w.aS * sg + w.aT * t >= -TOL;
const inWedge = (wedge, sg, t) => onWedgeSide(wedge[0], sg, t) && onWedgeSide(wedge[1], sg, t);

// σ extent of (wedge ∩ disc): the ends of each wedge line's chord, plus the disc's own extremes (σ = ±1) when
// they're inside the wedge. Null when the two share nothing.
function sigmaRange(wedge) {
  const range = { lo: Infinity, hi: -Infinity };
  if (!widenByChord(range, wedge[0], wedge[1]) || !widenByChord(range, wedge[1], wedge[0])) return null;
  if (inWedge(wedge, -1, 0)) range.lo = -1;
  if (inWedge(wedge, 1, 0)) range.hi = 1;
  return range.hi > range.lo ? range : null;
}

// Widens the range by the ends of w's chord of the disc; false when the disc lies wholly outside w.
function widenByChord(range, w, other) {
  const m = Math.hypot(w.aS, w.aT), dc = w.a0 / m;        // centre's distance, wedge side +
  if (dc <= -1) return false;                             // disc entirely outside this line
  if (dc >= 1) return true;                               // line misses the disc
  const fx = -dc * w.aS / m, fy = -dc * w.aT / m;         // foot of the centre on the line
  const h = Math.sqrt(1 - dc * dc), tx = -w.aT / m, ty = w.aS / m;
  for (const sgn of [-1, 1]) {
    const sg = fx + sgn * h * tx, t = fy + sgn * h * ty;
    // On its own line by construction: test only the other one.
    if (onWedgeSide(other, sg, t)) { range.lo = Math.min(range.lo, sg); range.hi = Math.max(range.hi, sg); }
  }
  return true;
}

// Length of the strip at σ = sg that lies inside the disc and every plane.
function stripLength(planes, sg) {
  const w = Math.sqrt(Math.max(0, 1 - sg * sg));
  let a = -w, b = w;
  for (const P of planes) {
    const v = P.a0 + P.aS * sg;
    if (Math.abs(P.aT) < 1e-12) { if (v < 0) { a = 1; b = 0; } }
    else if (P.aT > 0) a = Math.max(a, -v / P.aT);
    else b = Math.min(b, -v / P.aT);
  }
  return Math.max(0, b - a);
}

// Visibility (1 = fully lit, 0 = dark) at (px, py): what the light shader gets from the GPU mask. `graph` and `loc`
// are the wall graph and the light's place in it.
export function maskVisibility({ graph, loc }, light, px, py) {
  if (sealedOut(graph, loc, px, py)) return 0;
  const sums = { full: 0, limited: 0 };
  for (const e of graph.edges) {
    const w = edgeWeight(e, light, loc.face);
    if (w.use) tally(sums, e, casterOcclusion({ e, mode: w.mode }, light, px, py));
  }
  return combineMask(sums.full, sums.limited);
}

// Whether (px, py) lies outside the closed face the light stands in, or inside one the light stands outside of.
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

// How much of the light one casting edge hides from (px, py); mode is the side it casts from (edgeWeight).
function casterOcclusion({ e, mode }, light, px, py) {
  if (mode && cross(e.bx - e.ax, e.by - e.ay, px - e.ax, py - e.ay) * mode <= 0) return 0;
  return segmentOcclusion(px, py, light, e);
}

function tally(sums, e, occ) {
  if (e.weight >= 1) sums.full += occ;
  else sums.limited += 0.5 * occ;
}

const casters = new WeakMap();

const CASTER_BINS = 256;
const BIN_ANGLE = 2 * Math.PI / CASTER_BINS;
// Fewer casters than this are quicker to try than to sort by direction.
const FEW_CASTERS = 24;

// The edges that can cast on (px, py), sorted once by direction from the light. A far light's rays are parallel, so
// its edges have no such direction and all are given.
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

// Every ray from the bulb to a point runs within r of the line from its centre, so an edge at distance d hides
// points up to asin(r / d) outside its own span. One that touches the bulb can hide any.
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

// The share of a light reaching (px, py), 0 to 1. `rooms` is the graph whose closed faces are filled; `walls` the graphs
// whose edges cast; `roofs` ({ surfaces, openings }) what stands over them, if anything. With `z` (px) the point is that
// high. `parts` is read once: other walls or lights need a new object.
export function litShare(parts, px, py, z) {
  const over = parts.roofs ? roofOver(parts.roofs.surfaces, parts.light, px, py, Number.isFinite(z) ? z : undefined) : null;
  if (over?.clear === 0) return 0;
  if (over && over.cap > -Infinity) return shareUnderRoof(parts, over, px, py, z);
  if (sealedOut(parts.rooms.graph, parts.rooms.loc, px, py)) return 0;
  const from = parts.light;
  // segmentOcclusion takes a light at or under its floor for one with no height, so a point as high as the bulb sits just under it.
  const light = Number.isFinite(z) ? { ...from, floor: Math.min(z, (from.z ?? Infinity) - 1e-3) } : from;
  const box = reachBox(from, px, py);
  const sums = { full: over?.cover ?? 0, limited: 0 };
  for (const c of castersOf(parts, px, py)) {
    if (clearOf(c, box)) continue;
    tally(sums, c.e, casterOcclusion(c, light, px, py));
    if (sums.full >= 1) return 0;
  }
  return combineMask(sums.full, sums.limited);
}

// In a patch of light under a roof's hole, the walls below that roof alone cast.
function shareUnderRoof({ light, roofs }, { clear, cap }, px, py, z) {
  const sums = { full: 0, limited: 0 }, rims = { full: 0, limited: 0 }, opening = roofs.openings.find(o => o.cap === cap);
  if (!opening) return clear;
  const at = { ...light, z: opening.lightZ, floor: Number.isFinite(z) ? Math.min(z, opening.lightZ - 1e-3) : light.floor };
  for (const e of opening.walls) if (edgeWeight(e, light, 0).use) tally(e.part === "adds" ? rims : sums, e, casterOcclusion({ e, mode: 0 }, at, px, py));
  // As the mask is drawn (effects/soft-shadows/roofs.js): the roof takes its share of what the walls leave, and a wall on a rim adds.
  return combineMask(1 - (1 - Math.min(1, sums.full)) * clear + rims.full, sums.limited + rims.limited);
}

// The box round a point and the bulb it looks to: only a wall that meets it can stand between them.
function reachBox(light, px, py) {
  const far = light.dir;
  const tx = far ? px + far[0] * far[2] : light.x, ty = far ? py + far[1] * far[2] : light.y;
  return { x0: Math.min(px, tx - light.r), y0: Math.min(py, ty - light.r), x1: Math.max(px, tx + light.r), y1: Math.max(py, ty + light.r) };
}

function clearOf(c, box) {
  if (c.x1 < box.x0 || c.x0 > box.x1) return true;
  return c.y1 < box.y0 || c.y0 > box.y1;
}

// The light shader's formula: R = full occlusion, G = half the limited sum (both saturate at 1).
export function combineMask(r, g) {
  r = Math.min(1, r); g = Math.min(1, g);
  return (1 - r) * (1 - Math.min(1, Math.max(0, 2 * g - 1)));
}

// Whether an edge takes part for this light, and from which side (WEDGE_VERT).
function edgeWeight(e, light, cFace) {
  const mode = castSide(e, cFace);
  if (mode === null) return { use: false, mode: 0 };
  return { use: withinReach(e, light) && opensTowards(e, light), mode };
}

// The side an edge casts from for a light in face cFace: 0 for either, null when the edge borders another face.
function castSide(e, cFace) {
  if (e.left === e.right) return 0;
  if (e.left === cFace) return 1;
  return e.right === cFace ? -1 : null;
}

function withinReach(e, light) {
  if (!(e.weight > 0)) return false;
  const dist = segDistance(light.x, light.y, e.ax, e.ay, e.bx, e.by);
  return dist < light.range && dist > 1e-3;
}

// A one-way wall blocks only what stands on its marked side.
function opensTowards(e, from) {
  if (!e.oneWay) return true;
  const cr = cross(e.bx - e.ax, e.by - e.ay, from.x - e.ax, from.y - e.ay);
  return !(cr * e.oneWay <= 0);
}

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

// Ground truth: samples the light disc and tests every ray against every wall. Two limited walls block; bulb parts
// behind a wall, seen from the bulb's centre, emit nothing. `p` is the floor point { x, y }.
export function bruteVisibility(segments, light, p, n = 1024) {
  let seen = 0, total = 0;
  for (let i = 0; i < n; i++) {
    const r = light.r * Math.sqrt((i + 0.5) / n), t = i * GOLDEN;
    const q = { x: light.x + r * Math.cos(t), y: light.y + r * Math.sin(t) };
    if (segments.some(s => isOpaque(s, light) && segmentsCross(light, q, s))) continue;
    total++;
    if (!rayBlocked(segments, light, p, q)) seen++;
  }
  return total ? seen / total : 0;
}

// A full-weight, two-way wall with no top or bottom.
function isOpaque(s, light) {
  if (s.oneWay || isFinite3d(s, light)) return false;
  return (s.weight ?? 1) >= 1;
}

function rayBlocked(segments, light, p, q) {
  let limited = 0;
  for (const s of segments) {
    if (!stopsRay(s, light, p, q)) continue;
    if ((s.weight ?? 1) >= 1) return true;
    if (++limited >= 2) return true;
  }
  return false;
}

function stopsRay(s, light, p, q) {
  if (!segmentsCross(q, p, s)) return false;
  if (isFinite3d(s, light) && !hitsWithinHeight(s, light, p, q)) return false;
  return opensTowards(s, q);
}

// Finite wall: the 3D ray (floor point → bulb point at height H) only hits it where it crosses below the wall's top.
function hitsWithinHeight(s, light, p, q) {
  const floor = light.floor ?? 0, H = light.z - floor;
  const [t, u] = crossParams(p, q, s);
  const h = relTop(s.topA, floor) * (1 - u) + relTop(s.topB, floor) * u;
  const b = relBottom(s.botA, floor) * (1 - u) + relBottom(s.botB, floor) * u;
  if (!(t * H < h)) return false;
  return t * H > b || !Number.isFinite(b);
}

// True when a segment has a top and the light is above the floor (heights apply).
function isFinite3d(s, light) {
  const floor = light.floor ?? 0;
  const raised = Number.isFinite(light.z) && light.z - floor > 0;
  return raised && hasHeights(s);
}

function hasHeights(s) {
  if (Number.isFinite(s.topA) || Number.isFinite(s.topB)) return true;
  return Number.isFinite(s.botA) || Number.isFinite(s.botB);
}

// Parameters (t along p→q, u along a→b) of the crossing of two segments.
function crossParams(p, q, s) {
  const rx = q.x - p.x, ry = q.y - p.y, sx = s.bx - s.ax, sy = s.by - s.ay;
  const den = cross(rx, ry, sx, sy);
  return [cross(s.ax - p.x, s.ay - p.y, sx, sy) / den, cross(s.ax - p.x, s.ay - p.y, rx, ry) / den];
}

function segmentsCross(p, q, s) {
  const d1 = cross(q.x - p.x, q.y - p.y, s.ax - p.x, s.ay - p.y), d2 = cross(q.x - p.x, q.y - p.y, s.bx - p.x, s.by - p.y);
  const d3 = cross(s.bx - s.ax, s.by - s.ay, p.x - s.ax, p.y - s.ay), d4 = cross(s.bx - s.ax, s.by - s.ay, q.x - s.ax, q.y - s.ay);
  return (d1 > 0) !== (d2 > 0) && (d3 > 0) !== (d4 > 0);
}
