import * as geo from "./bounce-geometry.js";
import { LINE_REACH, SIMPLE } from "./bounce-simple.js";
import { errorOnce } from "./report.js";

/** Triangles of a set of polygons, kept with it (0.51.9: an area with thousands of holes, cut again per light per plan, was slow). */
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

/**
 * How far what tokens see of the bounce reaches back out to the walls (0.52.5): the areas are cut cutWidth (2 px) at
 * every wall, so a strip along each wall was never seen, never explored, and Foundry's fog kept it as a black line
 * (thinner than a screen pixel, so it came and went as the view panned). Grown back by half the cut and half a pixel
 * past the wall line; Foundry's line of sight still stops at the wall, so nothing beyond it is seen.
 */
export const SEE_GROW = SIMPLE.cutWidth / 2 + 0.5;
const grownCache = new WeakMap();
/** Polygons (outer rings and holes, as Clipper gives them) grown by `by` px; themselves without ClipperLib. */
export function grownPolys(polys, by, Clipper) {
  if (!(by > 0) || !Clipper?.ClipperOffset || !polys?.length) return polys;
  let g = grownCache.get(polys);
  if (g?.by === by) return g.out;
  let out = polys;
  try {
    const S = 100, co = new Clipper.ClipperOffset(2, 0.25 * S);
    const paths = polys.filter(p => p?.length >= 6).map(f => { const q = []; for (let i = 0; i + 1 < f.length; i += 2) q.push({ X: Math.round(f[i] * S), Y: Math.round(f[i + 1] * S) }); return q; });
    // Orientation as given: pieces() takes the biggest ring's as outer; ClipperOffset wants outers positive.
    const big = paths.reduce((m, q) => (Math.abs(Clipper.Clipper.Area(q)) > Math.abs(Clipper.Clipper.Area(m)) ? q : m), paths[0]);
    if (big && !Clipper.Clipper.Orientation(big)) for (const q of paths) q.reverse();
    co.AddPaths(paths, Clipper.JoinType.jtMiter, Clipper.EndType.etClosedPolygon);
    const res = new Clipper.Paths();
    co.Execute(res, by * S);
    if (res.length) out = res.map(q => q.flatMap(v => [v.X / S, v.Y / S]));
  } catch (err) { out = polys; errorOnce("bounce-simple.grow", "Bounce couldn't grow an area's outline; it's lit as drawn", err); }
  grownCache.set(polys, { by, out });
  return out;
}

/**
 * Triangles for the mesh: entries [{ polys, lift, tint: [r, g, b], fade: [x, y, r, from] (r 0: none), near (1: fades
 * with distance from lit ground), see (1: counts for what players see) }] → typed arrays, and each entry's vertex
 * range ({ start, count }, for easing its lift without rebuilding). triangulate: earcut(flat, holeIndices).
 * grow (px): each entry's polygons grown (the seeing mesh, SEE_GROW), by the Clipper passed in.
 */
export function simpleBuffers(entries, triangulate, { grow = 0, Clipper = null } = {}) {
  const pos = [], tint = [], lift = [], fade = [], flags = [], own = [], cap = [], index = [], ranges = [];
  for (const e of entries) {
    const start = pos.length / 2;
    const f = e.fade ?? [0, 0, 0];
    const f4 = [f[0], f[1], f[2], f[3] ?? SIMPLE.fadeFrom];
    const o4 = e.own ?? [0, 0, 0, 0], c1 = e.cap ?? 0;
    for (const { flat, tri } of trianglesOf(grow > 0 ? grownPolys(e.polys, grow, Clipper) : e.polys, triangulate)) {
      const base = pos.length / 2;
      for (let i = 0; i < flat.length; i += 2) {
        pos.push(flat[i], flat[i + 1]);
        tint.push(...e.tint);
        lift.push(e.lift);
        fade.push(...f4);
        flags.push(e.near > 0 ? e.near : 0, e.see === false ? 0 : 1, e.areaId ? ((e.areaId - 1) % 255) + 1 : 0, e.tile ?? 0);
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

/* ---- Easing (0.51.2): lifts glide to their new values ---- */

export const EASE_MS = 300;

/**
 * Step shown lifts toward their targets: shown Map key → { cur, target }. Linear, EASE_MS for a full change
 * (at least 1/8 of the way per second's step so tiny changes finish). Returns whether anything moved.
 */
export function easeLifts(shown, dt) {
  let moved = false;
  const step = Math.max(0, dt) / EASE_MS;
  for (const s of shown.values()) {
    if (s.cur === s.target) continue;
    const d = s.target - s.cur, k = Math.max(Math.abs(s.span ?? d), 0.02) * step;
    s.cur = Math.abs(d) <= k ? s.target : s.cur + Math.sign(d) * k;
    moved = true;
  }
  return moved;
}

export const SIMPLE_VERT = `
precision highp float;
attribute vec2 aVertexPosition;
attribute vec3 aTint;
attribute float aLift;
attribute vec4 aFade;
attribute vec4 aFlags;
attribute vec4 aOwn;
attribute float aCap;
uniform mat3 projectionMatrix;
uniform mat3 translationMatrix;
varying vec2 vWorld;
varying vec3 vTint;
varying float vLift;
varying vec4 vFade;
varying vec4 vFlags;
varying vec4 vOwn;
varying float vCap;
void main() {
  vWorld = aVertexPosition; vTint = aTint; vLift = aLift; vFade = aFade; vFlags = aFlags; vOwn = aOwn; vCap = aCap;
  gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0);
}`;

export const SIMPLE_FRAG = `
precision highp float;
varying vec2 vWorld;
varying vec3 vTint;
varying float vLift;
varying vec4 vFade;
varying vec4 vFlags;
varying vec4 vOwn;      // 0.53.4: a lamp's own light: its middle, bright and dim radius (px; dim 0: even, a directional light)
varying float vCap;     // 0.53.4: the most its bounce may lift there, × its own light (0: no cap)
// A light's own light at this point, 0-1 of its bright zone: 1 there, half in its dim zone, fading at its edge.
float ownLight() {
  if (vOwn.w <= 0.0) return 1.0;
  float d = distance(vWorld, vOwn.xy), br = min(vOwn.z, vOwn.w);
  float l = br > 0.0 ? mix(1.0, 0.5, smoothstep(br * 0.85, br * 1.15 + 1.0, d)) : 0.5;
  return l * (1.0 - smoothstep(vOwn.w * 0.8, vOwn.w, d));
}
uniform sampler2D uNear;   // each light's reach map, a tile each (R near, G walls, B area); NEAREST
uniform vec4 uNearRect;    // a tile's world rect
uniform vec2 uNearSize;    // a tile's cells
uniform vec3 uNearAtlas;   // the atlas's texels (w, h) and tiles per row
// Nearness blended from the four cells round this point, only those of this area (z: its index + 1, mod 255) that
// can be reached from the point's own cell without crossing a wall (0.51.4: per area; 0.51.6: per side of a wall).
vec4 nearTexel(vec2 c) {
  float tile = vFlags.w, col = mod(tile, uNearAtlas.z), row = floor(tile / uNearAtlas.z);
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
  float b = vLift;
  if (vFade.z > 0.0) b *= 1.0 - smoothstep(vFade.w, 1.0, distance(vWorld, vFade.xy) / vFade.z);
  // Reach: this light's own map (its Spread already in it).
  if (vFlags.x > 0.0) b *= pow(max(nearAt(vWorld, vFlags.z), 0.0), vFlags.x);
  // 0.53.4: never brighter than a share of the light's own light here.
  if (vCap > 0.0) b = min(b, vCap * ownLight());
  return b;
}
uniform vec3 uDark;
uniform vec3 uBright;
uniform float uAdd;        // lights adding up: drawn again as the companion, its share x this
void main() {
  float b = simpleLift();
  vec3 c = mix(uDark, uBright * vTint, b);
  if (uAdd > 0.0) c = clamp(max(c - uDark, vec3(0.0)) / max(vec3(1.0) - uDark, vec3(1e-3)), 0.0, 1.0) * uAdd;
  gl_FragColor = vec4(max(c, vec3(0.0)), 1.0);
}`;

/**
 * Seeing (0.51.1): the same triangles drawn into Foundry's vision (its `vision.light`, brightest wins, under the
 * sight mask so walls still hide): a lifted area counts as lit for what players see and explore, fully from a
 * lift of 1/8 up, fading out with a lamp's lift. Every light and Shadow Tint, whatever its Dim light box says.
 */
export const SIMPLE_SEE_FRAG = `
precision highp float;
varying vec2 vWorld;
varying vec3 vTint;
varying float vLift;
varying vec4 vFade;
varying vec4 vFlags;
varying vec4 vOwn;      // 0.53.4: a lamp's own light: its middle, bright and dim radius (px; dim 0: even, a directional light)
varying float vCap;     // 0.53.4: the most its bounce may lift there, × its own light (0: no cap)
// A light's own light at this point, 0-1 of its bright zone: 1 there, half in its dim zone, fading at its edge.
float ownLight() {
  if (vOwn.w <= 0.0) return 1.0;
  float d = distance(vWorld, vOwn.xy), br = min(vOwn.z, vOwn.w);
  float l = br > 0.0 ? mix(1.0, 0.5, smoothstep(br * 0.85, br * 1.15 + 1.0, d)) : 0.5;
  return l * (1.0 - smoothstep(vOwn.w * 0.8, vOwn.w, d));
}
uniform sampler2D uNear;   // each light's reach map, a tile each (R near, G walls, B area); NEAREST
uniform vec4 uNearRect;    // a tile's world rect
uniform vec2 uNearSize;    // a tile's cells
uniform vec3 uNearAtlas;   // the atlas's texels (w, h) and tiles per row
// Nearness blended from the four cells round this point, only those of this area (z: its index + 1, mod 255) that
// can be reached from the point's own cell without crossing a wall (0.51.4: per area; 0.51.6: per side of a wall).
vec4 nearTexel(vec2 c) {
  float tile = vFlags.w, col = mod(tile, uNearAtlas.z), row = floor(tile / uNearAtlas.z);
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
  float b = vLift;
  if (vFade.z > 0.0) b *= 1.0 - smoothstep(vFade.w, 1.0, distance(vWorld, vFade.xy) / vFade.z);
  // Reach: this light's own map (its Spread already in it).
  if (vFlags.x > 0.0) b *= pow(max(nearAt(vWorld, vFlags.z), 0.0), vFlags.x);
  // 0.53.4: never brighter than a share of the light's own light here.
  if (vCap > 0.0) b = min(b, vCap * ownLight());
  return b;
}
void main() {
  float b = simpleLift() * vFlags.y;
  // Fully seen until the lift is almost nothing (0.51.5: from 1/8 before; Foundry's fog ends where seeing does, a
  // hard, blobby edge in dim shade): the shade has faded to black by the time the fog takes over.
  gl_FragColor = vec4(clamp(b * 40.0, 0.0, 1.0), 0.0, 0.0, 1.0);
}`;
