/**
 * Penumbra – Volumetrics: the shader (GLSL ES 1.0, PIXI v7 Mesh).
 * (Merged from the standalone penumbra-volumes 0.5.0, unchanged.)
 *
 * One quad per light, in scene coordinates (vWorld). Everything is
 * procedural (no textures): value-noise fbm for mist and rays, a hashed grid
 * for motes. Output is added on top of the scene (ADD blend), tinted by the
 * light's colour, so it reads as light scattering in the air.
 *
 *   rays   discrete streaks across lanes (density = share of lanes lit, scale =
 *          streak width), each brightening and fading along its length;
 *          point: 32 lanes around (seamless);
 *          spot: streaks fanning out along the beam; the beam itself is
 *          Penumbra's 3D cone seen from above (8 height samples), so it fades
 *          across the cone's penumbra like the light does;
 *          directional: long shafts along the travel direction, optionally
 *          fanning a few degrees from an apex far upstream.
 *   mist   slow drifting fbm, scaled by the falloff like the rest.
 *   motes  sparse specks drifting and twinkling, brighter inside rays.
 *
 * Each element has its own vec4 (brightness, density, scale, drift). The
 * falloff curve (uFalloff) runs from the light to uDistance: from the light
 * for a point light, along the beam for a spotlight; directional lights have
 * no source to fall off from.
 *
 * No `discard`: in some WebGL implementations it broke later stencil-masked
 * draws (seen in headless Chromium); an early transparent return is as cheap.
 *
 * Cost per pixel: ≤ 3 fbm (2–3 octaves of value noise each) + one hash cell.
 * An element at brightness 0 skips its noise entirely.
 */

import { goboGlsl, GOBO_UNIFORMS } from "./projection.js";
import { MASK_DECODE_GLSL } from "./core/soft-geometry.js";

export const VERTEX = `
precision highp float;
attribute vec2 aVertexPosition;
attribute float aDepthValue;   // 0 at a soft edge, 1 inside it, as in Foundry's own light meshes
uniform mat3 translationMatrix;
uniform mat3 projectionMatrix;
varying vec2 vWorld;
varying float vDepth;
void main() {
  vWorld = aVertexPosition;
  vDepth = aDepthValue;
  gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0);
}
`;

/**
 * The fragment shader for one part and quality: `part` "soft" (rays, mist,
 * glow: drawn at reduced resolution), "motes" (full resolution) or "all";
 * `maxSamples` caps the spotlight beam's samples (loops need a constant bound
 * in GLSL ES 1.0, so each quality compiles its own variant).
 */
/**
 * A dense core (0.29.0, replacing 0.18.1's fake depth, which lifted the thin
 * edges and so flattened the beam): lit air seen from above is thickest along
 * a beam's middle and near a lamp, so a smooth body of light is added there,
 * CORE_BODY × the core's weight (CORE_AXIS, CORE_NEAR) × the air value × the
 * stronger of the rays' and mist's brightness. No noise in it: it reads as the
 * beam's own body under the rays and mist. Spotlights only: a point light's
 * falloff curve already gives it a core (with Constant falloff a body would be
 * a flat disc), and directional lights' air is flat.
 */
export const CORE_BODY = 0.9;
/** How much a token in a beam is lit by it (0.50.27): its own colours × the light's, added over it. */
export const TOKEN_LIT = 0.35;
/** A spotlight's rays and mist follow the air value to this power: thinner at the beam's edges, the core kept. */
export const CORE_EDGE = 1.8;
/**
 * And a beam's air is graded across it (0.31): its edges at CORE_GRADE[0] and
 * its core (where CORE_AXIS and CORE_NEAR put it) at CORE_GRADE[1] of the brightness set. From the user's look: with
 * mist alone at 0.7 (the default), the core as mist 1.3 looked, the edges as
 * mist 0.5 did (1.3 / 0.7, 0.5 / 0.7).
 */
export const CORE_GRADE = [0.5 / 0.7, 1.3 / 0.7];
/**
 * Where a beam's core is (0.32.0, from the user's sketch): along its axis
 * (fading to the edges by CORE_AXIS of its half-angle) and near its lamp
 * (fading along it as exp(−CORE_NEAR × distance / reach)), not just where the
 * air is thick (a wide pool's whole middle).
 */
export const CORE_AXIS = 0.5;
export const CORE_NEAR = 2.0;

/**
 * Walls in a spotlight's beam (0.50.13): the air past a wall the light can't reach is dark. The beam's hull mask
 * (volume-geometry.js) is drawn over walls, as the beam is in the air above them, but a wall as tall as the lamp
 * stopped none of it. Up to MAX_WALLS walls (the nearest to the lamp in the beam, volumes.js beamWalls), each its
 * segment and its bottom and top in the beam's height units (0 the lamp, −1 the floor): each air sample the wall
 * hides from the lamp counts for nothing. A low wall shades only the low air behind it, so the air past it fades
 * back in with distance as light passes over it (and under a raised one). WALL_SOFT softens the cut in height.
 */
export const MAX_WALLS = 16;
export const WALL_SOFT = 0.02;

export function fragmentSource({ part = "all", maxSamples = 16 } = {}) {
  const soft = part === "all" || part === "soft" ? 1 : 0;
  const motes = part === "all" || part === "motes" ? 1 : 0;
  return `#define PART_SOFT ${soft}\n#define PART_MOTES ${motes}\n#define MAX_SAMPLES ${Math.max(1, Math.round(maxSamples))}\n#define MAX_WALLS ${MAX_WALLS}\n#define WALL_SOFT ${WALL_SOFT.toFixed(4)}\n#define CORE_BODY ${CORE_BODY.toFixed(3)}\n#define TOKEN_LIT ${TOKEN_LIT.toFixed(3)}\n#define CORE_EDGE ${CORE_EDGE.toFixed(3)}\n#define CORE_GRADE vec2(${CORE_GRADE.map(v => v.toFixed(4)).join(", ")})\n#define CORE_AXIS ${CORE_AXIS.toFixed(3)}\n#define CORE_NEAR ${CORE_NEAR.toFixed(3)}\n${FRAGMENT_BODY}`;
}

const FRAGMENT_BODY = `
precision highp float;
varying vec2 vWorld;
varying float vDepth;

uniform vec4 uClip;       // the scene px drawn: x0, y0, x1, y1
uniform float uKind;      // 0 point, 1 spot, 2 directional
uniform vec2 uOrigin;     // light (px)
uniform vec2 uAxis;       // spot: towards the target; directional: travel direction
uniform float uLength;    // point: radius; spot: reach along the axis (px)
uniform float uSpread;    // spot: half-angle of the beam (rad)
uniform float uBeamOn;    // spot: 1 when the 3D cone below is known
uniform vec3 uBeamAxis;   // spot: unit axis, light -> target (z: down is negative)
uniform float uBeamH;     // spot: light height above the floor (px)
uniform vec2 uBeamCos;    // spot: cos(inner half-angle), cos(outer half-angle)
uniform float uBeamDrop;  // spot: dropoff (cos^dropoff towards the edge)
uniform float uBeamNorm;  // spot: column sums are divided by this (~ the cone's angular width)
uniform float uBlur;      // source blur radius (px): rays soften to an even glow inside it
uniform float uGlow;      // source glow strength
uniform vec4 uTintR;      // rays tint: rgb, w = 1 when set (else the light's colour)
uniform vec4 uTintM;      // motes tint
uniform vec4 uTintF;      // mist tint
uniform vec2 uFanApex;    // directional: where the fanned rays spread from (far upstream)
uniform float uFanDist;   // directional: apex distance (px); 0 = parallel rays
uniform float uFalloff;   // 0 constant, 1 linear, 2 smooth, 3 quadratic, 4 inverse, 5 inverse square
uniform float uDistance;  // falloff distance (px)
uniform vec3 uColor;
uniform vec4 uRays;       // brightness, density, scale, drift
uniform vec4 uMotes;
uniform vec4 uMist;
uniform float uGrid;      // px per grid square
uniform float uTime;      // seconds
uniform sampler2D uTokenCut;  // 0.50.21: tokens' silhouettes; alpha = how much of the air over them goes (tokenCut)
uniform vec4 uTokenRect;      // its rect in scene px (x, y, w, h)
uniform float uTokenOn;
uniform sampler2D uSightTex;  // 0.50.22: what the viewer sees, every place in its sight lines counted as lit
uniform vec4 uSightRect;      // its rect in scene px
uniform float uSightOn;
uniform sampler2D uShadeTex;  // the light's shadow mask (light/mask-service.js maskOf): the air is shaded as the floor is
uniform vec4 uShadeRect;      // its rect in scene px
uniform float uShadeOn;
uniform float uShadeDark;     // the light's shadow darkness
uniform float uAlpha;     // overall (brightness x strength x darkness x light intensity)
uniform float uPx;        // scene px per screen px (zoom)
uniform float uOctaves;   // noise layers for mist (2 or 3)
uniform float uSamples;   // spot: beam samples for this light (<= MAX_SAMPLES)
uniform float uMoteWide;  // 1 when motes can spill into neighbouring cells
uniform float uSeed;      // per light, so lights don't look alike
uniform vec3 uGoboRect;   // the light's square (x, y, size): its gobo (copied from the light) tints the air
uniform vec4 uWallSeg[MAX_WALLS];  // spot: walls in the beam, ends relative to the lamp (px)
uniform vec2 uWallZ[MAX_WALLS];    // their bottom, top in the beam's height units (0 the lamp, -1 the floor)
uniform float uWallCount;
${goboGlsl("texture2D")}
${MASK_DECODE_GLSL}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i), b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0)), d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < 3; i++) {
    if (float(i) >= uOctaves) break;
    v += a * vnoise(p);
    n += a;
    p = p * 2.03 + vec2(17.1, 9.7);
    a *= 0.5;
  }
  return v / n;
}

float falloff(float k) {
  float x = clamp(k, 0.0, 1.0);
  if (uFalloff < 0.5) return 1.0 - smoothstep(0.92, 1.0, x);
  if (uFalloff < 1.5) return 1.0 - x;
  if (uFalloff < 2.5) return 1.0 - x * x * (3.0 - 2.0 * x);
  if (uFalloff < 3.5) return (1.0 - x) * (1.0 - x);
  if (uFalloff < 4.5) return (1.0 / (1.0 + 8.0 * x) - 1.0 / 9.0) * 9.0 / 8.0;
  return (1.0 / (1.0 + 16.0 * x * x) - 1.0 / 17.0) * 17.0 / 16.0;
}

// Where the vertical line above q (units of the light's height, relative to
// the point below the light) runs inside the cone cos = c: (t0, t1), t the
// height relative to the light (-1 floor, 0 light); t0 >= t1 when it doesn't.
vec2 coneSpan(vec2 q, float c) {
  float az = min(uBeamAxis.z, -1e-4);
  float p = dot(q, uBeamAxis.xy);
  float A = az * az - c * c, B = 2.0 * p * az, C = p * p - c * c * dot(q, q);
  float lo = -1.0, hi = min(0.0, p / -az);
  if (hi <= lo) return vec2(1.0, 0.0);
  if (abs(A) < 1e-7) {
    if (abs(B) < 1e-12) return C < 0.0 ? vec2(1.0, 0.0) : vec2(lo, hi);
    float r = -C / B;
    return B > 0.0 ? vec2(max(lo, r), hi) : vec2(lo, min(hi, r));
  }
  float disc = B * B - 4.0 * A * C;
  if (disc < 0.0) return A < 0.0 ? vec2(1.0, 0.0) : vec2(lo, hi);
  float sq = sqrt(disc);
  float r1 = (-B - sq) / (2.0 * A), r2 = (-B + sq) / (2.0 * A);
  float a = min(r1, r2), b = max(r1, r2);
  if (A < 0.0) return vec2(max(lo, a), min(hi, b));
  // Outside [a, b]; the backward nappe lies beyond hi already.
  if (min(hi, a) > lo) return vec2(lo, min(hi, a));
  return vec2(max(lo, b), hi);
}

// The spotlight's beam seen from above: light scattered along the part of
// this column of air inside the cone. uSamples samples (at most MAX_SAMPLES,
// set per light from how long the beam looks on screen) spread over exactly
// that part, closer together towards the light where brightness changes
// fastest; each full in the inner cone, fading across the penumbra, times
// cos^dropoff, the falloff by 3D distance and 1 / distance (brightest at the
// source; capped inside the blur radius). Soft saturation.
// Where the air in this column lands on the floor (0.50.14): the light-weighted mean depth of its samples below the
// lamp (0-1 of the lamp's height). A point of air at depth k is on the ray to the floor point lamp + d / k, so a gobo
// colours the air there by the image where that ray lands (the beam carries the slide's colours from the lamp on).
float gFloorK = 1.0;
float beamColumn(vec2 d) {
  vec2 q = d / uBeamH;
  vec2 span = coneSpan(q, uBeamCos.y);
  gFloorK = 1.0;
  if (span.x >= span.y) return 0.0;
  float wsum = 0.0, ksum = 0.0;
  float n = clamp(uSamples, 1.0, float(MAX_SAMPLES));
  float ds = 1.0 / n;
  float delta = span.y - span.x;
  float rb = max(uBlur, 1.0) / uBeamH;
  // Walls between the lamp and this column: each hides the air samples whose line from the lamp crosses it
  // between its bottom and top (a range of t). Three at most per column (more is rare; the last one wins).
  vec2 h0 = vec2(1.0, 0.0), h1 = h0, h2 = h0;
  float nh = 0.0;
  for (int i = 0; i < MAX_WALLS; i++) {
    if (float(i) >= uWallCount) break;
    vec4 w = uWallSeg[i];
    vec2 e = w.zw - w.xy;
    float den = d.x * e.y - d.y * e.x;
    if (abs(den) < 1e-6) continue;
    float f = (w.x * e.y - w.y * e.x) / den;
    float g = (w.x * d.y - w.y * d.x) / den;
    if (f <= 0.0 || f >= 1.0 || g < 0.0 || g > 1.0) continue;
    vec2 iv = uWallZ[i] / f;
    if (nh < 0.5) h0 = iv; else if (nh < 1.5) h1 = iv; else h2 = iv;
    nh += 1.0;
  }
  float acc = 0.0;
  for (int i = 0; i < MAX_SAMPLES; i++) {
    if (float(i) >= n) break;
    float u = (float(i) + 0.5) * ds;
    // t = t1 - delta (u + u^2) / 2: denser near t1 (the end nearest the light).
    float t = span.y - delta * 0.5 * (u + u * u);
    float dt = delta * (0.5 + u) * ds;
    vec3 v = vec3(q, t);
    float len = length(v);
    float c = dot(v, uBeamAxis) / max(len, 1e-6);
    float s = smoothstep(uBeamCos.y, uBeamCos.x, c) * pow(max(c, 1e-4), uBeamDrop) * falloff(len * uBeamH / uDistance);
    if (nh > 0.5) {
      float hid = smoothstep(h0.x - WALL_SOFT, h0.x + WALL_SOFT, t) * (1.0 - smoothstep(h0.y - WALL_SOFT, h0.y + WALL_SOFT, t));
      if (nh > 1.5) hid = max(hid, smoothstep(h1.x - WALL_SOFT, h1.x + WALL_SOFT, t) * (1.0 - smoothstep(h1.y - WALL_SOFT, h1.y + WALL_SOFT, t)));
      if (nh > 2.5) hid = max(hid, smoothstep(h2.x - WALL_SOFT, h2.x + WALL_SOFT, t) * (1.0 - smoothstep(h2.y - WALL_SOFT, h2.y + WALL_SOFT, t)));
      s *= 1.0 - hid;
    }
    float w = s * dt / max(len, rb);
    acc += w;
    wsum += w; ksum += w * (-t);
  }
  if (wsum > 0.0) gFloorK = ksum / wsum;
  return 1.0 - exp(-2.0 * acc / uBeamNorm);
}

// Discrete streaks across "lanes" (rays). x: position across, in lane units;
// along: position along the streaks (streak-length units); wrapN: lanes
// around a circle (point lights), 0 = no wrap. Density = the share of lanes
// with a streak (how many), scale = the streak's width (how wide):
// independent. Each streak brightens and fades along its length, drifting.
float streaks(float x, float along, float wrapN, float t) {
  float occ = 1.0 - exp(-0.9 * uRays.y);
  float sigma = 0.06 + 0.12 * uRays.z;
  float lane = floor(x);
  float acc = 0.0;
  for (int k = -2; k <= 2; k++) {
    float id = lane + float(k);
    float idw = wrapN > 0.0 ? mod(id, wrapN) : id;
    vec2 h = hash22(vec2(idw, uSeed * 53.0 + 7.0));
    if (h.x > occ) continue;
    float c = id + 0.2 + 0.6 * h.y;
    float dx = (x - c) / sigma;
    float prof = exp(-dx * dx);
    float seg = vnoise(vec2(idw * 3.7 + h.y * 11.0, along - t * (0.25 + 0.5 * h.x)));
    float strength = 0.55 + 0.45 * hash12(vec2(idw, uSeed * 17.0));
    acc += prof * strength * (0.3 + 0.7 * smoothstep(0.2, 0.8, seg));
  }
  return min(acc, 1.0);
}

// How strongly the air here is lit (0–1): falloff from a point light, the
// beam column of a spotlight, flat for a directional light.
float lightFall(vec2 d, float r) {
  if (uKind < 0.5) return falloff(r / uDistance) * step(r, uLength);
  if (uKind < 1.5) {
    if (uBeamOn > 0.5) return beamColumn(d);
    // No 3D cone (Penumbra's spot data missing): the beam's outline, softened.
    float along = dot(d, uAxis), across = dot(d, vec2(-uAxis.y, uAxis.x));
    float ang = atan(across, max(along, 1e-3));
    float u = along / uLength;
    float edge = 1.0 - smoothstep(0.55, 1.0, abs(ang) / uSpread);
    return edge * step(0.0, along) * falloff(along / uDistance) * (1.0 - smoothstep(0.9, 1.15, u));
  }
  return 0.7;
}

void main() {
  if (any(lessThan(vWorld, uClip.xy)) || any(greaterThan(vWorld, uClip.zw))) { gl_FragColor = vec4(0.0); return; }
  vec2 d = vWorld - uOrigin;
  float r = length(d);
  vec2 seed = vec2(uSeed * 37.0, uSeed * 91.0);
  vec3 col = vec3(0.0);

#if PART_MOTES
  // Motes: density sets how many (cell size), scale how big (radius), independently.
  // One speck per hashed cell (some empty), drifting and twinkling. Specks
  // small enough to stay inside their cell need only that cell; bigger ones
  // (uMoteWide) need the 3 x 3 around it so they aren't cut at cell edges.
  if (uMotes.x > 0.0) {
    float tM = uTime * uMotes.w;
    float motes = 0.0;
    float cell = uGrid / (1.0 + 4.0 * uMotes.y);
    float occ = min(1.0, 0.15 + 0.6 * uMotes.y);
    vec2 p = (vWorld + vec2(sin(tM * 0.15) * uGrid * 0.3, -tM * uGrid * 0.06)) / cell;
    vec2 id0 = floor(p);
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      if (uMoteWide < 0.5 && (i != 0 || j != 0)) continue;
      vec2 id = id0 + vec2(float(i), float(j));
      vec2 h = hash22(id + seed);
      if (hash12(id * 1.7 + seed) > occ) continue;
      vec2 wob = vec2(sin(tM * (0.6 + h.x) + h.y * 6.28), cos(tM * (0.5 + h.y) + h.x * 6.28)) * 0.12;
      vec2 c = id + 0.25 + 0.5 * h + wob;
      float dist = length((p - c) * cell);
      float size = min(max(uGrid * 0.035 * uMotes.z * (0.6 + h.x), 1.5 * uPx), cell * 1.1);
      float tw = 0.45 + 0.55 * sin(tM * (1.0 + 2.5 * h.y) + h.x * 6.28);
      motes = max(motes, (1.0 - smoothstep(size * 0.35, size, dist)) * max(tw, 0.0));
    }
    // The light (and the beam's cost) only where there is a speck.
    if (motes > 0.0) col += mix(uColor, uTintM.rgb, uTintM.w) * (uMotes.x * motes * lightFall(d, r) * 0.72);
  }
#endif

#if PART_SOFT
  float air = lightFall(d, r);
  // A spotlight's beam: rays and mist thinner towards its edges (CORE_EDGE), its body solid in the core (CORE_BODY).
  bool beam = uKind > 0.5 && uKind < 1.5;
  float fall = beam && air > 0.0 ? pow(air, CORE_EDGE) : air;
  // Its core: along the beam's axis and near its lamp.
  float coreW = 0.0;
  if (beam) {
    float al = dot(d, uAxis), ac = dot(d, vec2(-uAxis.y, uAxis.x));
    float ax = abs(atan(ac, max(al, 1e-3))) / max(uSpread, 1e-3);
    coreW = (1.0 - smoothstep(0.0, CORE_AXIS, ax)) * exp(-CORE_NEAR * max(al, 0.0) / max(uLength, 1.0));
  }
  float grade = beam ? mix(CORE_GRADE.x, CORE_GRADE.y, coreW) : 1.0;
  // Source glow: a soft hot spot at the light (spot: only in front of it, within the beam's angle).
  float glow = 0.0;
  if (uGlow > 0.0 && uKind < 1.5) {
    float gr = max(uBlur, 0.35 * uGrid);
    glow = uGlow * exp(-(r * r) / (gr * gr));
    if (uKind > 0.5) {
      float along = dot(d, uAxis), across = dot(d, vec2(-uAxis.y, uAxis.x));
      glow *= 1.0 - smoothstep(0.5, 1.0, abs(atan(across, max(along, 1e-3))) / uSpread);
    }
  }
  if (fall > 0.0 || glow > 0.0) {
    // Inside the source blur radius, rays soften to their average: no razor-sharp spokes at the light.
    float sharp = uBlur > 0.0 ? smoothstep(0.0, uBlur, r) : 1.0;
    float tR = uTime * uRays.w, tF = uTime * uMist.w;
    float rays = 0.0;
    if (uRays.x > 0.0 && fall > 0.0) {
      if (uKind < 0.5) {
        // Point: 32 lanes around the light.
        float a = atan(d.y, d.x) / 6.2831853 + 0.5;
        rays = mix(0.25, streaks(a * 32.0, r / (uGrid * 2.0), 32.0, tR * 0.4), sharp);
      } else if (uKind < 1.5) {
        // Spot: 12 lanes across the beam's angle.
        float along = dot(d, uAxis), across = dot(d, vec2(-uAxis.y, uAxis.x));
        float ang = atan(across, max(along, 1e-3));
        rays = mix(0.25, streaks((ang / uSpread * 0.5 + 0.5) * 12.0, along / uLength * 3.0, 0.0, tR * 0.4), sharp);
      } else {
        // Directional: long shafts, optionally fanning from an apex far upstream through the light's arrow.
        float along, across;
        if (uFanDist > 0.0) {
          vec2 w = vWorld - uFanApex;
          along = dot(w, uAxis);
          across = atan(dot(w, vec2(-uAxis.y, uAxis.x)), along) * uFanDist;
          along -= uFanDist;
        } else {
          along = dot(vWorld, uAxis);
          across = dot(vWorld, vec2(-uAxis.y, uAxis.x));
        }
        rays = streaks(across / (uGrid * 0.6), along / (uGrid * 40.0), 0.0, tR * 0.15);
      }
    }
    // Mist: slow fbm drifting sideways, thicker where it's lit. Puff size on a curve.
    float mist = 0.0;
    if (uMist.x > 0.0 && fall > 0.0) {
      float ms = uMist.z < 1.0 ? pow(uMist.z, 1.6) : pow(uMist.z, 0.6);
      float SF = max(uGrid * ms, 0.5);
      vec2 drift = vec2(tF * 0.11, tF * 0.07) * uGrid;
      float m = fbm((vWorld + drift) / (SF * 3.5) + seed);
      // Density sets the base coverage, the noise varies it; puffs much bigger
      // than the light: less contrast (an even haze that shifts slowly).
      float cov = 0.25 + 0.3 * uMist.y;
      float contrast = 2.4 * clamp(uLength * 1.5 / (SF * 3.5), 0.2, 1.0);
      mist = clamp(cov + (m - 0.5) * contrast, 0.0, 1.0);
    }
    col += mix(uColor, uTintR.rgb, uTintR.w) * (uRays.x * rays * fall * grade * 0.3)
         + mix(uColor, uTintF.rgb, uTintF.w) * (uMist.x * mist * fall * grade * 0.35)
         + uColor * (glow * 0.5);
    // The core's smooth body (CORE_BODY): solid along a beam's middle and near its lamp, faint at the edges.
    if (beam) col += uColor * (CORE_BODY * coreW * air * clamp(max(uRays.x, uMist.x), 0.0, 2.0));
  }
#endif

  // Through a gobo: the air takes the image's colours (one texture read; the light's own map, spin and drift).
  // A spotlight's beam: its air takes the image where its light lands (gFloorK), so a single slide colours the whole
  // beam from the lamp on (0.50.14: read where the air itself was, the beam outside the pool's frame went dark).
  if (pnGoboOn > 0.0) {
    vec2 gp = uKind > 0.5 && uKind < 1.5 && uBeamOn > 0.5 ? uOrigin + d / max(gFloorK, 0.02) : vWorld;
    col *= pnGoboColour(pnGoboUv((gp - uGoboRect.xy) / uGoboRect.z));
  }
  if (uShadeOn > 0.5) {
    vec2 hq = (vWorld - uShadeRect.xy) / uShadeRect.zw;
    if (hq.x >= 0.0 && hq.y >= 0.0 && hq.x <= 1.0 && hq.y <= 1.0) col *= penumbraMaskShare(texture2D(uShadeTex, hq), uShadeDark);
  }
  col = clamp(col * uAlpha * smoothstep(0.0, 1.0, vDepth), 0.0, 1.0);
  // Only what the viewer sees (0.50.22): none where a wall's height hides the floor (Wall Profile's strips, Murals' eye shadow).
  if (uSightOn > 0.5) {
    vec2 sq = (vWorld - uSightRect.xy) / uSightRect.zw;
    vec3 sv = texture2D(uSightTex, clamp(sq, 0.0, 1.0)).rgb;
    col *= max(sv.r, max(sv.g, sv.b));
  }
  // Over a token (0.50.21): less air where it's in the air (a share of the token shows through), none where it's out
  // of a beam's height (flying over it, or under it).
  if (uTokenOn > 0.5) {
    vec2 tq = (vWorld - uTokenRect.xy) / uTokenRect.zw;
    if (tq.x > 0.0 && tq.y > 0.0 && tq.x < 1.0 && tq.y < 1.0) {
      vec4 tc = texture2D(uTokenCut, tq);
      // 0.50.27: a token in the beam is lit by it (cheap: its own colours × the light's, where this air is).
      float here = clamp(max(col.r, max(col.g, col.b)) * 4.0, 0.0, 1.0);
      col = col * (1.0 - tc.a) + (tc.rgb / max(tc.a, 0.004)) * uColor * (TOKEN_LIT * here);
    }
  }
  gl_FragColor = vec4(col, max(col.r, max(col.g, col.b)));
}
`;

/** Everything in one pass, 16 samples (the raw WebGL render test uses this). */
export const FRAGMENT = fragmentSource({ part: "all", maxSamples: 16 });


/** Uniform defaults (PIXI.Shader.from(VERTEX, FRAGMENT, defaultUniforms())). */
export function defaultUniforms() {
  return {
    uClip: new Float32Array([-1e9, -1e9, 1e9, 1e9]), uKind: 0, uOrigin: new Float32Array([0, 0]), uAxis: new Float32Array([1, 0]),
    uLength: 100, uSpread: 0.3, uBeamOn: 0, uBeamAxis: new Float32Array([0, 0, -1]), uBeamH: 1, uBeamCos: new Float32Array([0.95, 0.9]), uBeamDrop: 0, uBeamNorm: 1, uBlur: 50, uGlow: 0.5, uTintR: new Float32Array([1, 1, 1, 0]), uTintM: new Float32Array([1, 1, 1, 0]), uTintF: new Float32Array([1, 1, 1, 0]), uFanApex: new Float32Array([0, 0]), uFanDist: 0, uFalloff: 3, uDistance: 100, uColor: new Float32Array([1, 1, 1]),
    uRays: new Float32Array([1, 0.5, 1, 1]), uMotes: new Float32Array([0.8, 0.5, 1, 1]), uMist: new Float32Array([0.7, 0.5, 1, 1]),
    uGrid: 100, uTime: 0, uAlpha: 1, uPx: 1, uOctaves: 3, uSeed: 0, uSamples: 8, uMoteWide: 1,
    uSightOn: 0, uSightTex: globalThis.PIXI?.Texture?.WHITE ?? null, uSightRect: new Float32Array([0, 0, 1, 1]),
    uTokenOn: 0, uTokenCut: globalThis.PIXI?.Texture?.WHITE ?? null, uTokenRect: new Float32Array([0, 0, 1, 1]),
    uShadeOn: 0, uShadeTex: globalThis.PIXI?.Texture?.WHITE ?? null, uShadeRect: new Float32Array([0, 0, 1, 1]), uShadeDark: 1,
    uGoboRect: new Float32Array([0, 0, 1]), uWallSeg: new Float32Array(4 * MAX_WALLS), uWallZ: new Float32Array(2 * MAX_WALLS), uWallCount: 0,
    ...GOBO_UNIFORMS()
  };
}
