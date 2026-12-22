import { convexHull, segDistance } from "../polygon.js";
import { FINITE_STEPS } from "./geometry.js";

/** Elevations at or above this (px) mean "none" (no wall top, light height unknown) on the GPU. */
const NO_TOP = "1.0e29";
const NO_TOP_JS = 1e30;

/** Most faces a light can sit inside (nested rooms) that are kept unfilled. */
export const MAX_CONTAINING = 16;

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

/**
 * Coverage polygon of one wall for a light far away (directional): every
 * point where the wall can hide part of the bulb lies behind it, on a ray
 * from a point of the wall pointing away from some bulb point. Those rays
 * leave each end within asin(R / distance) of the direction from the light's
 * centre; the hull of both ends and both extreme rays from each end (out to
 * `far` px) holds them all, whatever the wall's orientation.
 * @returns {number[][]} up to 6 [x, y] corners, convex.
 */
function wallHull(light, ax, ay, bx, by, far) {
  const pd = light.dir;
  const dist = pd ? pd[2] : segDistance(light.x, light.y, ax, ay, bx, by);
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

// PENUMBRA_SOFT / penumbraLit: for a gobo (light/gobo/shader.js), which only colours the lit part (not what a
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
// light at each point. Drawn as a light's companion (host/render/companion.js makeCompanion: penumbraAdd = how much lights add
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
 * Multiplies a light's output by the mask (host/render/shader-patch.js applies it). vUvs spans the source's bounding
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
