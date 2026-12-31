import * as geo from "./geometry.js";
import { LINE_REACH, SIMPLE } from "./simple.js";
import { HELD_TINT_GLSL } from "./tint.js";
import { meshVert } from "../glsl.js";
import { fromPath, offset, toPath } from "../polygon.js";
import { errorOnce } from "../report.js";

// Triangles of a set of polygons, kept with it: cutting thousands of holes again per light per plan is slow.
const triCache = new WeakMap();
function trianglesOf(polys, triangulate) {
  let t = triCache.get(polys);
  if (t) return t;
  t = [];
  for (const piece of geo.pieces(polys)) {
    const flat = [...piece.outer], holes = [];
    for (const h of piece.holes) { holes.push(flat.length / 2); flat.push(...h); }
    const tri = triangulate(flat, holes.length ? holes : null);
    if (tri?.length) t.push({ flat, tri });
  }
  triCache.set(polys, t);
  return t;
}

// The areas are cut cutWidth at every wall, and Foundry's fog keeps that unseen strip as a black line. The seeing mesh
// grows back half the cut and half a pixel past the wall line; line of sight still stops at the wall.
export const SEE_GROW = SIMPLE.cutWidth / 2 + 0.5;
const grownCache = new WeakMap();
// Polygons (outer rings and holes, as Clipper gives them) grown by `by` px.
export function grownPolys(polys, by, Clipper) {
  if (!(by > 0) || !Clipper?.ClipperOffset || !polys?.length) return polys;
  let g = grownCache.get(polys);
  if (g?.by === by) return g.out;
  let out = polys;
  try {
    const paths = polys.filter(p => p?.length >= 6).map(toPath);
    // Orientation as given: pieces() takes the biggest ring's as outer; ClipperOffset wants outers positive.
    const big = paths.reduce((m, q) => (Math.abs(Clipper.Clipper.Area(q)) > Math.abs(Clipper.Clipper.Area(m)) ? q : m), paths[0]);
    if (big && !Clipper.Clipper.Orientation(big)) for (const q of paths) q.reverse();
    const res = offset(paths, by, Clipper);
    if (res.length) out = res.map(fromPath);
  } catch (err) { out = polys; errorOnce("bounce-simple.grow", "Bounce couldn't grow an area's outline; it's lit as drawn", err); }
  grownCache.set(polys, { by, out });
  return out;
}

// The square round the only ground an entry can lift, [x0, y0, x1, y1], or null for no end. It follows the two places where
// LIFT_FRAG returns 0 for distance: past a lamp's dim radius, and past a fade's end.
function reachOf({ cap = 0, own, fade }) {
  const circles = [];
  if (cap > 0 && own?.[3] > 0) circles.push([own[0], own[1], own[3]]);
  if (fade?.[2] > 0) circles.push(fade);
  if (!circles.length) return null;
  const most = (axis, side) => side * Math.min(...circles.map(c => side * c[axis] + c[2]));
  return [most(0, -1), most(1, -1), most(0, 1), most(1, 1)];
}

// Where the segment a–b meets the line `axis` = `at`. Worked out from the same end either way round, so two triangles that share
// the edge get the same point and leave no gap.
function crossing(a, b, axis, at) {
  const [p, q] = a[axis] < b[axis] ? [a, b] : [b, a], t = (at - p[axis]) / (q[axis] - p[axis]), other = 1 - axis;
  const out = [0, 0];
  out[axis] = at; out[other] = p[other] + (q[other] - p[other]) * t;
  return out;
}

// A convex ring's part on the inner side of a line.
function cutRing(ring, axis, at, side) {
  const inside = p => side * (p[axis] - at) <= 0;
  return ring.flatMap((p, i) => {
    const q = ring[(i + 1) % ring.length], cross = inside(p) !== inside(q) ? [crossing(p, q, axis, at)] : [];
    return inside(p) ? [p, ...cross] : cross;
  });
}

// Triangles cut to a rect. In a hall of forty lamps each light's mesh covered the whole hall, nearly all of it shaded to nothing.
function trianglesWithin({ flat, tri }, [x0, y0, x1, y1]) {
  const out = { flat: [], tri: [] }, kept = new Map();
  const add = p => { out.flat.push(p[0], p[1]); return out.flat.length / 2 - 1; };
  const keep = i => { let k = kept.get(i); if (k === undefined) kept.set(i, k = add([flat[2 * i], flat[2 * i + 1]])); return k; };
  for (let i = 0; i < tri.length; i += 3) {
    const at = [tri[i], tri[i + 1], tri[i + 2]], ring = at.map(k => [flat[2 * k], flat[2 * k + 1]]);
    const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
    const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
    if (right <= x0 || left >= x1 || bottom <= y0 || top >= y1) continue;
    if (left >= x0 && right <= x1 && top >= y0 && bottom <= y1) { out.tri.push(...at.map(keep)); continue; }
    const cut = cutRing(cutRing(cutRing(cutRing(ring, 0, x0, -1), 0, x1, 1), 1, y0, -1), 1, y1, 1).map(add);
    for (let k = 2; k < cut.length; k++) out.tri.push(cut[0], cut[k - 1], cut[k]);
  }
  return out;
}

// entries: [{ polys, lift, tint: [r, g, b], fade: [x, y, r, from] (r 0: none), near }] → typed arrays and each
// entry's vertex range, for easing its lift without rebuilding. `seen` (0–1, 1 when left out): how much of it a viewer sees. triangulate: earcut(flat, holeIndices).
export function simpleBuffers(entries, triangulate, { grow = 0, Clipper = null } = {}) {
  const pos = [], tint = [], lift = [], fade = [], flags = [], own = [], cap = [], index = [], ranges = [];
  for (const e of entries) {
    const start = pos.length / 2;
    const f = e.fade ?? [0, 0, 0];
    const f4 = [f[0], f[1], f[2], f[3] ?? SIMPLE.fadeFrom];
    const o4 = e.own ?? [0, 0, 0, 0], c1 = e.cap ?? 0;
    const reach = reachOf(e);
    for (const whole of trianglesOf(grow > 0 ? grownPolys(e.polys, grow, Clipper) : e.polys, triangulate)) {
      const { flat, tri } = reach ? trianglesWithin(whole, reach) : whole;
      const base = pos.length / 2;
      for (let i = 0; i < flat.length; i += 2) {
        pos.push(flat[i], flat[i + 1]);
        tint.push(...e.tint);
        lift.push(e.lift);
        fade.push(...f4);
        flags.push(e.near > 0 ? e.near : 0, e.seen ?? 1, e.areaId ? ((e.areaId - 1) % 255) + 1 : 0, e.tile ?? 0);
        own.push(...o4); cap.push(c1);
      }
      for (const t of tri) index.push(base + t);
    }
    ranges.push({ start, count: pos.length / 2 - start });
  }
  const big = pos.length / 2 > 65535;
  return {
    position: new Float32Array(pos), tint: new Float32Array(tint), lift: new Float32Array(lift), fade: new Float32Array(fade), flags: new Float32Array(flags),
    own: new Float32Array(own), cap: new Float32Array(cap),
    index: big ? new Uint32Array(index) : new Uint16Array(index), ranges
  };
}

export const EASE_MS = 300;
// A lift that comes or goes while the walls stand still: Bounce switched on or off, a hole covered.
export const SWITCH_MS = 100;

// One linear step from `cur` towards `target`, `step` being the share of `span` to cover; tiny changes still finish.
function glide(cur, target, span, step) {
  const d = target - cur, k = Math.max(Math.abs(span ?? d), 0.02) * step;
  return Math.abs(d) <= k ? target : cur + Math.sign(d) * k;
}

// Steps shown lifts (key → { cur, target, span, seen, seenTarget, seenSpan, ms }) towards their targets, `ms` for a full
// change. Returns whether anything moved.
export function easeLifts(shown, dt) {
  let moved = false;
  for (const s of shown.values()) {
    const step = Math.max(0, dt) / (s.ms ?? EASE_MS);
    if (s.cur !== s.target) { s.cur = glide(s.cur, s.target, s.span, step); moved = true; }
    if (s.seen !== s.seenTarget) { s.seen = glide(s.seen, s.seenTarget, s.seenSpan, step); moved = true; }
  }
  return moved;
}

// Sends a shown lift to a new value, at once with `now`. Its seen share goes to 1, or to 0 with a lift that leaves:
// SEE_GAIN holds a fading lift fully seen until its last frames, and the fog would then close over the shade in one pop.
// `quick`: a lift that comes or goes takes SWITCH_MS. A new plan with the same target lets the change under way run on,
// since starting it afresh each time drew it out.
export function aimLift(s, target, now = false, quick = false) {
  if (!now && s.target === target) return;
  s.ms = quick && (target <= 0 || !(s.cur > 0)) ? SWITCH_MS : EASE_MS;
  s.target = target; s.seenTarget = target > 0 ? 1 : 0;
  if (now) { s.cur = s.target; s.seen = s.seenTarget; }
  s.span = s.target - s.cur; s.seenSpan = s.seenTarget - s.seen;
}

export const SIMPLE_VERT = meshVert([
  ["vec3", "aTint", "vTint"], ["float", "aLift", "vLift"], ["vec4", "aFade", "vFade"],
  ["vec4", "aFlags", "vFlags"], ["vec4", "aOwn", "vOwn"], ["float", "aCap", "vCap"],
]);

// How much a light lifts this point: what both fragments below start from.
const LIFT_FRAG = `
precision highp float;
varying vec2 vWorld;
varying vec3 vTint;
varying float vLift;
varying vec4 vFade;
varying vec4 vFlags;
varying vec4 vOwn;      // 0.53.4: a lamp's own light: its middle, bright and dim radius (px; dim 0: even, a directional light)
varying float vCap;     // 0.53.4: the most its bounce may lift there, × its own light (0: no cap; below 0: a Shadow Tint, and vOwn is tint.js's)
// A light's own light at this point, 0-1 of its bright zone: 1 there, half in its dim zone, fading at its edge.
float ownLight() {
  if (vOwn.w <= 0.0) return 1.0;
  float d = distance(vWorld, vOwn.xy), br = min(vOwn.z, vOwn.w);
  float l = br > 0.0 ? mix(1.0, 0.5, smoothstep(br * 0.85, br * 1.15 + 1.0, d)) : 0.5;
  return l * (1.0 - smoothstep(vOwn.w * 0.8, vOwn.w, d));
}
${HELD_TINT_GLSL}uniform sampler2D uNear;   // each light's reach map, a tile each (R near, G walls, B area); NEAREST
uniform vec4 uNearRect;    // a tile's world rect
uniform vec2 uNearSize;    // a tile's cells
uniform vec3 uNearAtlas;   // the atlas's texels (w, h) and tiles per row
// Nearness blended from the four cells round this point, only those of this area (z: its index + 1, mod 255) that
// can be reached from the point's own cell without crossing a wall (0.51.4: per area; 0.51.6: per side of a wall).
vec4 nearTexel(vec2 c) {
  // Whole-number maths: some graphics cards put 3.0 / 3.0 just under 1, which read the wrong light's tile.
  float tile = floor(vFlags.w + 0.5), row = floor((tile + 0.5) / uNearAtlas.z), col = tile - row * uNearAtlas.z;
  return texture2D(uNear, (clamp(c, vec2(0.0), uNearSize - 1.0) + vec2(col, row) * uNearSize + 0.5) / uNearAtlas.xy);
}
// 1 if a point (d: the cell's middle minus the point, in cells) is on the same side of the cell's wall line as its
// middle (or it has none). Line: G's low 6 bits its normal's angle (63 none), A its offset (±LINE_REACH cells).
float onSide(vec4 s, vec2 d) {
  float a = mod(floor(s.g * 255.0 + 0.5), 64.0);
  if (a > 62.5) return 1.0;
  float th = a / 63.0 * 3.14159265, off = (floor(s.a * 255.0 + 0.5) / 254.0 - 0.5) * 2.0 * ${LINE_REACH.toFixed(1)};
  vec2 n = vec2(cos(th), sin(th));
  float sp = dot(-d, n) - off, sc = -off;
  return sp * sc >= 0.0 ? 1.0 : 0.0;
}
float nearAt(vec2 world, float id) {
  vec2 t = (world - uNearRect.xy) / uNearRect.zw * uNearSize - 0.5;
  vec2 b0 = floor(t), f = t - b0;
  vec4 s0 = nearTexel(b0), s1 = nearTexel(b0 + vec2(1.0, 0.0)), s2 = nearTexel(b0 + vec2(0.0, 1.0)), s3 = nearTexel(b0 + vec2(1.0));
  // Walls: G × 255 = 64 (on its right) + 128 (below).
  float g0 = floor(s0.g * 255.0 + 0.5), g1 = floor(s1.g * 255.0 + 0.5), g2 = floor(s2.g * 255.0 + 0.5);
  float e01 = 1.0 - step(0.5, mod(floor(g0 / 64.0), 2.0)), e23 = 1.0 - step(0.5, mod(floor(g2 / 64.0), 2.0));
  float e02 = 1.0 - step(0.5, floor(g0 / 128.0)), e13 = 1.0 - step(0.5, floor(g1 / 128.0));
  // Which cells the point's own cell (the nearest) reaches round the 2 x 2 block.
  float ox = step(0.5, f.x), oy = step(0.5, f.y);
  float c0 = (1.0 - ox) * (1.0 - oy), c1 = ox * (1.0 - oy), c2 = (1.0 - ox) * oy, c3 = ox * oy;
  for (int k = 0; k < 2; k++) {
    c0 = max(c0, max(c1 * e01, c2 * e02));
    c1 = max(c1, max(c0 * e01, c3 * e13));
    c2 = max(c2, max(c0 * e02, c3 * e23));
    c3 = max(c3, max(c1 * e13, c2 * e23));
  }
  vec4 ids = floor(vec4(s0.b, s1.b, s2.b, s3.b) * 255.0 + 0.5);
  vec4 same = id < 0.5 ? vec4(1.0) : (vec4(1.0) - step(vec4(0.5), abs(ids - id)));
  // 0.52.2: and on this point's side of each cell's wall line (a slanted wall through the block).
  vec4 keep = same * vec4(onSide(s0, -f), onSide(s1, vec2(1.0, 0.0) - f), onSide(s2, vec2(0.0, 1.0) - f), onSide(s3, vec2(1.0) - f));
  // The own cell (the nearest kept one) and the cells it reaches round the block without crossing a wall.
  vec4 nearest = vec4((1.0 - ox) * (1.0 - oy), ox * (1.0 - oy), (1.0 - ox) * oy, ox * oy);
  float ownKept = dot(keep, nearest * vec4(c0, c1, c2, c3));
  vec4 use = ownKept > 0.5 ? keep * vec4(c0, c1, c2, c3) : keep;
  vec4 w = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y) * use;
  float ws = w.x + w.y + w.z + w.w;
  if (ws > 1e-4) return dot(w, vec4(s0.r, s1.r, s2.r, s3.r)) / ws;
  // 0.52.2: none of the 4 cells is in this point's area (a thin strip along a slanted wall): the nearest of its own
  // cells a step further out (a 4 x 4 block), by distance. It was 0 there: a sawtooth of dark steps along the wall.
  float acc = 0.0, wsum = 0.0;
  for (int dj = -1; dj <= 2; dj++) for (int di = -1; di <= 2; di++) {
    vec4 s = nearTexel(b0 + vec2(float(di), float(dj)));
    if (abs(floor(s.b * 255.0 + 0.5) - id) > 0.5 && id > 0.5) continue;
    vec2 d = vec2(float(di), float(dj)) - f;
    if (onSide(s, d) < 0.5) continue;
    float k = 1.0 / (0.05 + dot(d, d));
    acc += k * s.r; wsum += k;
  }
  return wsum > 0.0 ? acc / wsum : 0.0;
}
float simpleLift() {
  // Nothing past a lamp's dim radius (its cap is 0 there) or a fade's end. The mesh is cut to
  // the square round that circle (reachOf), and leaving before the texture reads saves its corners.
  if (vCap > 0.0 && vOwn.w > 0.0 && distance(vWorld, vOwn.xy) >= vOwn.w) return 0.0;
  if (vFade.z > 0.0 && distance(vWorld, vFade.xy) >= vFade.z) return 0.0;
  float b = vCap < 0.0 ? min(vLift, tintLimit()) : vLift;
  if (vFade.z > 0.0) b *= 1.0 - smoothstep(vFade.w, 1.0, distance(vWorld, vFade.xy) / vFade.z);
  // Reach: this light's own map (its Spread already in it).
  if (vFlags.x > 0.0) b *= pow(max(nearAt(vWorld, vFlags.z), 0.0), vFlags.x);
  // 0.53.4: never brighter than a share of the light's own light here.
  if (vCap > 0.0) b = min(b, vCap * ownLight());
  return b;
}
`;

export const SIMPLE_FRAG = `${LIFT_FRAG}uniform vec3 uDark;
uniform vec3 uBright;
uniform float uAdd;        // lights adding up: drawn again as the companion, its share x this
void main() {
  float b = simpleLift();
  // A Shadow Tint is no light: added over the others, it would colour the lit floor.
  if (uAdd > 0.0 && vCap < 0.0) b = 0.0;
  vec3 c = mix(uDark, uBright * vTint, b);
  if (uAdd > 0.0) c = clamp(max(c - uDark, vec3(0.0)) / max(vec3(1.0) - uDark, vec3(1e-3)), 0.0, 1.0) * uAdd;
  gl_FragColor = vec4(max(c, vec3(0.0)), 1.0);
}`;

// How seen a lifted point is: its lift × this, so fully seen from a lift of 1 / SEE_GAIN up.
export const SEE_GAIN = 40;

// The same triangles drawn into Foundry's vision.light, under the sight mask so walls still hide: a lifted area counts
// as lit for what players see and explore.
export const SIMPLE_SEE_FRAG = `${LIFT_FRAG}void main() {
  float b = simpleLift(), seen = clamp(b * ${SEE_GAIN.toFixed(1)}, 0.0, 1.0);
  // A Shadow Tint is seen out to where its light's edge fades: held fully seen to its end, it left a ring of bare floor.
  // A spotlight's has no circle: its beam dims it far inside the pool, where the floor is still seen.
  if (vCap < 0.0) seen = min(seen, b / max(min(vLift, tintLimit()), 1e-4) * (vFade.z > 0.0 ? 1.0 : 4.0));
  // Fully seen until the lift is almost nothing (0.51.5: from 1/8 before; Foundry's fog ends where seeing does, a
  // hard, blobby edge in dim shade): the shade has faded to black by the time the fog takes over.
  // Times the lift's seen share, which fades with a lift that comes or goes.
  gl_FragColor = vec4(seen * vFlags.y, 0.0, 0.0, 1.0);
}`;
