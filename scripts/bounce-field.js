/**
 * Bounce as a light field (0.33; lit walls rebuilt in 0.35): bounced light worked out on a coarse grid on the
 * GPU, held in by walls, instead of rooms being worked out on the CPU.
 *
 * Small render textures over the scene rect, `texelsPerSquare` texels per grid square (at most `maxSide` a side):
 * - emission E: where light lands and how much (each light's lit shape, its falloff, its colour), added up;
 * - walls W: light-blocking walls drawn as lines (1 = blocks, a low wall less), redrawn whenever edges change;
 * - the fill M, ping-ponged: each pass every texel takes
 *     M = (1 − a) · E · albedo + a · average of its open neighbours' M
 *   Walls are left out of the average (light reflects off them); past the scene's edge counts as dark. A closed
 *   room fills up to about the average light landing in it; open ground thins out within `reach` squares of
 *   where light lands. No rooms, no thresholds: everything is continuous. It's kept between updates (warm
 *   start), so a change flows in over a few frames. Drawn so it only lifts the shade (brightest wins).
 * - lit walls F (0.35): a wall face with light landing at its foot is lit, and lights the floor in front of it,
 *   lit or not (the bright glow by a wall in full light, and the shade it lifts). Each cell looks out in a ring of
 *   directions to the first wall in each (sub-cell, from the walls' smoothed texture); that face counts by the
 *   light landing at its foot on this side, × how much of the sky that much wall fills seen from here
 *   (a wall h tall, d away: h² ÷ (h² + d²)). Worked out once per feed, never spread; drawn added to the light,
 *   so it shows on lit ground too.
 *
 * Pure PIXI 7 (no Foundry): bounce.js feeds it lights and walls and draws it.
 */

export const FIELD = {
  texelsPerSquare: 2,   // two per square: a one-square doorway stays open between its jambs
  maxSide: 256,         // texels on the longest side at most (big scenes get coarser texels)
  reach: 3,             // squares: how far the fill spreads from where light lands (e-folding)
  passes: 48,           // passes per update (the field carries on from where it was)
  wallWidth: 1.2,       // texels: thick enough that light never slips diagonally through a wall line, thin enough that
                        // a one-square doorway (two texels) stays open between its jambs
  wallDirs: 16,         // lit walls: directions looked in from each cell (8–32)
  wallSpan: 4,          // lit walls: how far each look goes, × the walls' height (the glow is ~6% there)
  wallStep: 1,          // lit walls: cells per step of each look (0.36: was ½; a wall line is wider than a cell, so
                        // a whole-cell step can't skip one, and the crossing is placed between the last two steps)
  wallBlur: 4,          // lit walls: passes of the small blur after (evens out the per-cell turn; cheap next to the walk)
  keep: 0,              // the fill as drawn keeps this much of the last frame's each update (a gentle fade)
  // The room layer (0.41): the same spread on a grid `farScale` times coarser, where light only fades slowly in
  // enclosed places (walls all round within `encRadius` squares): a closed room fills evenly, as Rooms (classic)
  // did, and open ground keeps the near fill's short reach. Drawn × how enclosed a place is, added to the fill.
  farScale: 2,          // far cells are this many near cells across
  roomReach: 14,        // squares: how far the room layer spreads where it's enclosed (e-folding)
  openReach: 2.5,       // squares: and where it's open
  encRadius: 30,        // squares: how far each look goes when working out how enclosed a place is (0.43: was 14,
                        // so a big room counted as half open and a lamp's light hardly reached its far end)
  encDirs: 16,          // directions looked in for it
  farPasses: 4          // room-layer passes per fill pass (its cells are a quarter as many: about as cheap)
};

import { buildWallGraph } from "./soft-geometry.js";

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

const VERT = `
precision highp float;
attribute vec2 aVertexPosition;
attribute vec2 aTextureCoord;
uniform mat3 projectionMatrix;
uniform mat3 translationMatrix;
varying vec2 vUv;
varying vec2 vWorld;
void main() {
  vUv = aTextureCoord;
  vWorld = aVertexPosition;
  gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0);
}`;

/** The wall distance map's reading (0.44), shared by the drawing and the lit walls' strips. */
const DMAP_GLSL = `
uniform sampler2D uNear;
uniform sampler2D uSegs;
uniform vec2 uSegSize;
uniform vec2 uFieldSize;   // the field's cells across and down
float wallAt(vec2 uv) {
  vec4 t = texture2D(uNear, uv);
  return floor(t.r * 255.0 + 0.5) + 256.0 * floor(t.g * 255.0 + 0.5);
}
vec4 wallSeg(float id) {
  float i = id - 1.0;
  return texture2D(uSegs, (vec2(mod(i, uSegSize.x), floor(i / uSegSize.x)) + 0.5) / uSegSize);
}
float segDist(vec4 s, vec2 p) {
  vec2 d = s.zw - s.xy;
  float t = clamp(dot(p - s.xy, d) / max(dot(d, d), 1e-6), 0.0, 1.0);
  return length(p - (s.xy + t * d));
}
float cross2(vec2 a, vec2 b) { return a.x * b.y - a.y * b.x; }
// Does the wall cross the way from p to q (all in cells)?
bool crosses(vec4 s, vec2 p, vec2 q) {
  vec2 d = s.zw - s.xy, e = q - p;
  float s1 = cross2(d, p - s.xy), s2 = cross2(d, q - s.xy);
  float s3 = cross2(e, s.xy - p), s4 = cross2(e, s.zw - p);
  // A point on the wall's line counts as its + side, and a way through a wall's very end crosses it (0.50.4: a fine cell
  // centred on a wall, or a step through a corner, let a closed place's dark mask out: a dark blob beside a pillar).
  return (s1 >= 0.0) != (s2 >= 0.0) && s3 * s4 <= 0.0;
}
`;

/** Where one light lands: flat (directional) or a lamp's falloff (bright to dim, softened at its edge). */
/**
 * Where light lands. A light with a shape of its own inside its polygon (a spotlight's beam: its penumbra, dropoff,
 * falloff) brings that shape as Soft Shadows' potential GLSL (0.50.10): the emission follows the light as it's
 * drawn. A spotlight's pool used to land flat (× 0.8) out to the pool's edge, so where its soft edge had faded the
 * bounce still counted full light there: lit walls eased off inside the soft edge and glowed just outside it (a
 * dark ring round the pool).
 */
const emitFrag = (potential = null) => `
precision highp float;
varying vec2 vWorld;
uniform float uKind;     // 0 flat, 1 lamp
uniform vec2 uCenter;
uniform vec2 uRadii;     // bright, dim (px)
uniform float uAtten;    // the light's Attenuation (0–1)
uniform vec3 uColor;     // colour × intensity
uniform sampler2D uFloor;  // the floor's colours over the scene rect (white without one)
uniform vec4 uRect;        // the scene rect (world px): where uFloor lies
uniform vec3 uAlbedo;      // a plain floor's colour
uniform float uFloorMix;   // this light's Colour: 0 its own colour on a plain floor, 1 the floor's colours
uniform sampler2D uMask;   // Soft Shadows' mask for this light (R = how much of it is hidden), when it has one:
uniform vec4 uMaskRect;    // finite-height walls (raised walls, a sliding door's panels) shadow its emission too
uniform float uMaskOn;
${potential ? `uniform vec4 uLightRect;   // the light's bounding square, world px (its potential's uv)
${potential}` : ""}
void main() {
  float k = 1.0;
  ${potential ? "k *= clamp(penumbraPotential((vWorld - uLightRect.xy) / uLightRect.zw), 0.0, 1.0);" : ""}
  if (uMaskOn > 0.5) {
    vec2 mq = (vWorld - uMaskRect.xy) / uMaskRect.zw;
    if (mq.x >= 0.0 && mq.y >= 0.0 && mq.x <= 1.0 && mq.y <= 1.0) k *= 1.0 - clamp(texture2D(uMask, mq).r, 0.0, 1.0);
  }
  if (uKind > 0.5) {
    // As Foundry draws the light (0.44: was full to Bright, a flat half to Dim and a short fade, whatever the
    // Attenuation): Bright eases into Dim, and Dim into nothing, over a span set by Attenuation (0 hard, 1 the
    // whole radius), so the bounce starts where the light really is (no ring at Bright, no hard line at Dim).
    float d = length(vWorld - uCenter) / max(uRadii.y, 1e-3);
    float ratio = clamp(uRadii.x / max(uRadii.y, 1e-3), 0.0, 1.0);
    float a = clamp(uAtten, 0.02, 1.0);
    float toDim = smoothstep(ratio * (1.0 - a), ratio + (1.0 - ratio) * a, d);
    float edge = 1.0 - smoothstep(1.0 - a, 1.0, d);
    k *= edge * mix(1.0, 0.5, toDim);
  }
  vec3 floorCol = texture2D(uFloor, (vWorld - uRect.xy) / uRect.zw).rgb;
  // Alpha (0.48): how much of this light lands here, whatever its colour and strength (added up over lights):
  // drawing eases lit walls off where light lands by it.
  gl_FragColor = vec4(uColor * k * mix(uAlbedo, floorCol, uFloorMix), k);
}`;

/** The fine wall lines, antialiased (0.43): coverage from the distance across each line (world px). */
const LINE_VERT = `
precision highp float;
attribute vec2 aVertexPosition;
attribute float aAcross;
uniform mat3 projectionMatrix;
uniform mat3 translationMatrix;
varying float vAcross;
void main() {
  vAcross = aAcross;
  gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0);
}`;
const LINE_FRAG = `
precision highp float;
varying float vAcross;
uniform float uHalf;
uniform float uFine;
void main() {
  float a = clamp((uHalf + 0.5 * uFine - abs(vAcross)) / uFine, 0.0, 1.0);
  gl_FragColor = vec4(a, a, a, a);
}`;

/** The wall distance map, seeded (0.44): each wall drawn as a thin strip carrying its number. */
const SEED_VERT = `
precision highp float;
attribute vec2 aVertexPosition;
attribute float aId;
uniform mat3 projectionMatrix;
uniform mat3 translationMatrix;
varying float vId;
void main() {
  vId = aId;
  gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0);
}`;
const SEED_FRAG = `
precision highp float;
varying float vId;
void main() {
  float id = floor(vId + 0.5);
  gl_FragColor = vec4(mod(id, 256.0) / 255.0, floor(id / 256.0) / 255.0, 0.0, 1.0);
}`;
/** One jump-flood pass: each fine cell keeps the nearest of the walls its neighbours uStep cells away know of. */
const JUMP_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uPrev;
uniform sampler2D uSegs;
uniform vec2 uSegSize;
uniform vec2 uFieldSize;
uniform vec2 uTexel;
uniform float uStep;
float idAt(vec2 q) { vec4 t = texture2D(uPrev, q); return floor(t.r * 255.0 + 0.5) + 256.0 * floor(t.g * 255.0 + 0.5); }
vec4 seg(float id) { float i = id - 1.0; return texture2D(uSegs, (vec2(mod(i, uSegSize.x), floor(i / uSegSize.x)) + 0.5) / uSegSize); }
float dist(vec4 s, vec2 p) { vec2 d = s.zw - s.xy; float t = clamp(dot(p - s.xy, d) / max(dot(d, d), 1e-6), 0.0, 1.0); return length(p - (s.xy + t * d)); }
void main() {
  vec2 p = vUv * uFieldSize;
  float best = 1e9, bestId = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 q = vUv + vec2(float(i), float(j)) * uStep * uTexel;
    if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) continue;
    float id = idAt(q);
    if (id < 0.5) continue;
    float dd = dist(seg(id), p);
    if (dd < best) { best = dd; bestId = id; }
  }
  if (best > 3.0) bestId = 0.0;   // only near walls matters (three cells)
  gl_FragColor = vec4(mod(bestId, 256.0) / 255.0, floor(bestId / 256.0) / 255.0, 0.0, 1.0);
}`;

/**
 * Lit walls drawn out from each wall (0.45, the user's idea; 0.35–0.44 had every cell look out for walls in a
 * ring of 8–16 directions: blobs from the few directions, teeth where light landed on the coarse grid). Each wall
 * face draws a strip on its side, uLen cells deep and past its ends. Each point in it looks back at that face in
 * uDirs directions (fixed: the hits slide along the wall as the point moves, so it's smooth), each hit counting
 * by the light landing at the wall's foot there (read 4× as fine as the fill: a sliver of light along a wall the
 * light grazes stays a sliver, not a staircase) × h² ÷ (h² + r²). Further out, the hits spread along the wall:
 * the glow is an average over more of it (it blurs with distance). Nothing through another wall: this point's
 * nearest wall (the distance map) may stand between it and the hit. Summed (added) over every face.
 */
const SPLAT_VERT = `
precision highp float;
attribute vec2 aVertexPosition;
attribute vec4 aSeg;
attribute vec2 aSide;   // side (±1), wall number
uniform mat3 projectionMatrix;
uniform mat3 translationMatrix;
uniform vec2 uOrigin;
uniform float uPx;
varying vec2 vP;
varying vec4 vSeg;
varying vec2 vSide;
void main() {
  vP = (aVertexPosition - uOrigin) / uPx;
  vSeg = aSeg;
  vSide = aSide;
  gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0);
}`;
const SPLAT_FRAG = `
precision highp float;
varying vec2 vP;
varying vec4 vSeg;
varying vec2 vSide;
uniform sampler2D uEF;
uniform float uFace;
uniform float uH;
uniform float uLen;
uniform float uDirs;
uniform float uLineScale;
${DMAP_GLSL}
void main() {
  vec2 a = vSeg.xy, ab = vSeg.zw - vSeg.xy;
  float L = length(ab);
  if (L < 1e-4 || uFace <= 0.0) discard;
  vec2 t = ab / L, n = vec2(-t.y, t.x) * vSide.x;
  vec2 p = vP;
  float d = dot(p - a, n);
  if (d <= 0.0) discard;
  float self = vSide.y;
  float pid = wallAt(p / uFieldSize);
  bool occ = pid > 0.5 && abs(pid - self) > 0.5;
  vec4 ps = occ ? wallSeg(pid) : vec4(0.0);
  // × 1.35: as tall as 0.35–0.44's glow looked (its blur carried it further out).
  float h2 = 1.8225 * uH * uH;
  // The face seen from here, as angles off its normal: its ends (cut to uLen away). Samples spread evenly over
  // exactly that span (0.45: fixed directions cut off at the wall's ends drew rays).
  float x0 = dot(a - p, t), x1 = x0 + L;
  float reach = sqrt(max(uLen * uLen - d * d, 0.0));
  x0 = max(x0, -reach); x1 = min(x1, reach);
  if (x1 <= x0) discard;
  // The span from the true distance: past a wall's end, seen end-on, it closes to nothing on both sides (no seam
  // along the wall's line).
  float f0 = atan(x0 / d), f1 = atan(x1 / d), df = (f1 - f0) / uDirs;
  vec2 foot = p - n * d;
  vec3 acc = vec3(0.0);
  for (int k = 0; k < 32; k++) {
    if (float(k) >= uDirs) break;
    float f = f0 + (float(k) + 0.5) * df;
    float x = d * tan(f);
    // Weighed as if seen from half a wall-height further: a soft plateau at the wall's foot, not a spike (as
    // 0.35–0.44's blurred glow was).
    float r = sqrt(d * d / (cos(f) * cos(f)) + 0.25 * h2);
    vec2 hit = foot + t * x;
    if (occ && crosses(ps, p, hit)) continue;
    vec3 light = texture2D(uEF, (hit + n * (1.5 / uLineScale)) / uFieldSize).rgb;
    acc += light * df * h2 / (h2 + r * r);
  }
  gl_FragColor = vec4(uFace * acc / 6.2831853, 0.0);
}`;

/** One pass of the fill's spread (see above). */
const STEP_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uM;
uniform sampler2D uE;
uniform sampler2D uW;
uniform vec2 uTexel;
uniform float uA;
float openAt(vec2 q) {
  if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) return -1.0;
  return 1.0 - texture2D(uW, q).r;
}
void main() {
  float self = 1.0 - texture2D(uW, vUv).r;
  vec3 s = vec3(0.0);
  float n = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 d = i == 0 ? vec2(1.0, 0.0) : i == 1 ? vec2(-1.0, 0.0) : i == 2 ? vec2(0.0, 1.0) : vec2(0.0, -1.0);
    vec2 q = vUv + d * uTexel;
    float o = openAt(q);
    if (o < 0.0) continue;                        // past the scene's edge: left out, as a wall is (0.50.4: it counted as
                                                  // dark, and every scene had a soft dark border a few squares wide)
    // Stored × openness: a mostly open cell (by a wall line) is read back at its full value, or every wall
    // drained the light beside it (a dark band along walls, ~0.6 squares wide at 2 cells a square). Cells half
    // covered or more stay dimmed: two straddling a wall line mustn't pass light between them.
    vec3 mq = texture2D(uM, q).rgb;
    if (o > 0.5) mq /= o;
    s += o * mq;
    n += o;                                       // a wall isn't counted at all: light reflects off it
  }
  vec3 avg = n > 0.0 ? s / n : vec3(0.0);
  vec3 e = texture2D(uE, vUv).rgb;
  gl_FragColor = vec4(self * ((1.0 - uA) * e + uA * avg), 1.0);
}`;

/**
 * Lit walls (0.35): what the lit wall faces round a cell give it. From the cell's centre, uDirs directions
 * (turned by a per-cell offset so no direction pattern shows; the blur after evens it out), each walked in
 * steps of uStep cells up to uLen cells until the walls' texture (sampled smoothly, so a slanted wall is a straight
 * line, not stair-steps) passes 0.3; the crossing is placed between the last two steps. That face counts by the
 * light landing at its foot on this side: 1.5 cells straight out from the wall (along the walls' texture's
 * gradient), so a strip of shade at a wall's foot still sees the lit face beyond it, and light on the far side
 * never counts. × h² ÷ (h² + d²): how much of the view that much wall fills (h = the walls' height in cells,
 * d the distance). Averaged over the directions: a cell at the foot of a long lit wall gets about half its
 * light, one wall-height away a quarter.
 * Only cells clear of the wall line count (open, their corners too; alpha 1, RGB = the glow); cells under it or
 * touching it are (0, 0, 0, 0).
 * Drawn as RGB ÷ alpha, both smoothed: an average of the clear cells nearby, so the glow runs right up to the wall
 * on its own side and never crosses it (a wall line is wider than the gap between the two sides' cells).
 */
const WALLS_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uE;
uniform sampler2D uW;
uniform vec2 uTexel;
uniform float uFace;   // strength
uniform float uH;      // the walls' height, in cells
uniform float uLen;    // how far to look, in cells
uniform float uDirs;   // directions (≤ 32)
uniform float uStep;   // cells per step
void main() {
  float self = 1.0 - texture2D(uW, vUv).r;
  // Clear of the wall line, corners too: walls are drawn as whole cells (a slanted one is a staircase), so two
  // cells on either side of one can touch at a corner; this keeps a cell's width between the two sides.
  float corner = max(max(texture2D(uW, vUv + 0.5 * uTexel).r, texture2D(uW, vUv - 0.5 * uTexel).r),
                     max(texture2D(uW, vUv + vec2(0.5, -0.5) * uTexel).r, texture2D(uW, vUv + vec2(-0.5, 0.5) * uTexel).r));
  if (self < 0.85 || corner > 0.4) { gl_FragColor = vec4(0.0); return; }
  if (uFace <= 0.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  float turn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float h2 = uH * uH;
  vec3 sum = vec3(0.0);
  for (int k = 0; k < 32; k++) {
    if (float(k) >= uDirs) break;
    float a = (float(k) + turn) * 6.2831853 / uDirs;
    vec2 d = vec2(cos(a), sin(a));
    float prev = 1.0 - self;
    for (int st = 1; st <= 64; st++) {
      float t = float(st) * uStep;
      if (t > uLen) break;
      vec2 q = vUv + d * t * uTexel;
      if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) break;
      float w = texture2D(uW, q).r;
      if (w > 0.3) {
        // Where it crossed 0.3, between the last two steps.
        float tc = t - uStep * clamp((w - 0.3) / max(w - prev, 1e-3), 0.0, 1.0);
        vec2 c = vUv + d * tc * uTexel;
        // Out from the wall toward this cell: down the walls' gradient (else back along the look).
        vec2 gr = vec2(texture2D(uW, c + vec2(uTexel.x, 0.0)).r - texture2D(uW, c - vec2(uTexel.x, 0.0)).r,
                       texture2D(uW, c + vec2(0.0, uTexel.y)).r - texture2D(uW, c - vec2(0.0, uTexel.y)).r);
        vec2 out_ = length(gr) > 0.05 ? -normalize(gr) : -d;
        if (dot(out_, d) > 0.0) out_ = -out_;
        vec3 face = texture2D(uE, c + out_ * 1.5 * uTexel).rgb;
        sum += face * min(1.0, w / 0.6) * h2 / (h2 + tc * tc);
        break;
      }
      prev = w;
    }
  }
  gl_FragColor = vec4(uFace * sum / uDirs, 1.0);
}`;

/**
 * A small blur (3 × 3, tent weights) over the clear cells only (alpha: see WALLS_FRAG), so it never creeps
 * through a wall: evens out the lit walls' per-cell turn.
 */
const SOFT_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uT;
uniform sampler2D uW;
uniform vec2 uTexel;
void main() {
  float self = texture2D(uT, vUv).a;
  if (self < 0.5) { gl_FragColor = vec4(0.0); return; }
  vec3 s = vec3(0.0);
  float n = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 o = vec2(float(i), float(j)) * uTexel;
    vec4 t = texture2D(uT, vUv + o);
    // Not across a wall: the way to the neighbour (its midpoint) must be clear.
    float k = (i == 0 ? 2.0 : 1.0) * (j == 0 ? 2.0 : 1.0) * step(texture2D(uW, vUv + 0.5 * o).r, 0.3);
    s += k * t.rgb;
    n += k * t.a;
  }
  gl_FragColor = vec4(n > 0.0 ? s / n : vec3(0.0), 1.0);
}`;

/**
 * The room layer's spread (0.41): STEP_FRAG with a weight per cell, by how enclosed it is (uC: 1 = walls all
 * round): enclosed cells pass light on almost without loss (a closed room fills evenly), open ones fade it fast.
 */
const FAR_STEP_FRAG = STEP_FRAG
  .replace("uniform float uA;", "uniform float uAOpen;\nuniform float uARoom;\nuniform sampler2D uC;")
  .replace("void main() {", "void main() {\n  float enc = texture2D(uC, vUv).r;\n  float uA = mix(uAOpen, uARoom, enc * enc);");

/**
 * How enclosed each far cell is (0.41): uDirs looks, each up to uLen cells, for a wall (> 0.5). R = the share of
 * looks that found one, weighted to the nearer walls a little (a wall at the end of a look counts half).
 */
const ENC_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uW;
uniform vec2 uTexel;
uniform float uLen;
uniform float uDirs;
void main() {
  float hit = 0.0;
  for (int k = 0; k < 32; k++) {
    if (float(k) >= uDirs) break;
    float a = (float(k) + 0.5) * 6.2831853 / uDirs;
    vec2 d = vec2(cos(a), sin(a));
    for (int st = 1; st <= 96; st++) {
      float t = float(st) * 0.5;
      if (t > uLen) break;
      vec2 q = vUv + d * t * uTexel;
      if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) break;
      if (texture2D(uW, q).r > 0.5) { hit += 1.0 - 0.5 * t / uLen; break; }
    }
  }
  gl_FragColor = vec4(vec3(clamp(hit / uDirs, 0.0, 1.0)), 1.0);
}`;

/**
 * The room layer brought to the fill's grid (0.41), wall-aware: each near cell takes the far cells round it (4 × 4,
 * a wide tent) it can see, the way there clear of walls (the near walls, sampled along it), leaving out far cells
 * that are mostly wall themselves (they hold both sides' average). Nothing seen: the plain sample. So the coarse
 * layer never bleeds through a wall: no halo outside a lit room, no blocks inside a dark one.
 */
const UPS_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uFar;
uniform sampler2D uFarW;
uniform sampler2D uW;
uniform vec2 uFarTexel;
uniform vec2 uFarUv;     // near uv → far uv
uniform sampler2D uDark;  // places no light reaches, closed off by walls (0.46): no room layer there either
void main() {
  if (texture2D(uW, vUv).r > 0.6) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec2 fu = vUv * uFarUv;
  vec2 base = fu / uFarTexel - 0.5;
  vec2 i0 = floor(base);
  vec3 s = vec3(0.0);
  float n = 0.0;
  // A wider, smooth (cubic) tent (0.44: was 1.6 cells, linear): the room layer's coarse cells showed as soft blobs.
  for (int j = -2; j <= 3; j++) for (int i = -2; i <= 3; i++) {
    vec2 cell = i0 + vec2(float(i), float(j));
    vec2 d = base - cell;
    vec2 tw = max(vec2(0.0), 1.0 - abs(d) / 2.4);
    float k = tw.x * tw.x * (3.0 - 2.0 * tw.x) * tw.y * tw.y * (3.0 - 2.0 * tw.y);
    if (k <= 0.0) continue;
    vec2 cu = (cell + 0.5) * uFarTexel;
    if (cu.x < 0.0 || cu.y < 0.0 || cu.x > 1.0 || cu.y > 1.0) continue;
    k *= 1.0 - smoothstep(0.3, 0.7, texture2D(uFarW, cu).r);
    if (k <= 0.0) continue;
    vec2 to = cu / uFarUv;
    float block = 0.0;
    for (int t = 1; t <= 6; t++) block = max(block, texture2D(uW, mix(vUv, to, float(t) / 6.0)).r);
    k *= 1.0 - smoothstep(0.25, 0.5, block);
    s += k * texture2D(uFar, cu).rgb;
    n += k;
  }
  gl_FragColor = vec4((n > 1e-3 ? s / n : texture2D(uFar, fu).rgb) * (1.0 - texture2D(uDark, vUv).r), 1.0);
}`;

/** A copy, sampled at the target's cell centres (the far grid from the near one: a 2 × 2 average). */
const COPY_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uT;
void main() { gl_FragColor = vec4(texture2D(uT, vUv).rgb, 1.0); }`;

/**
 * The fill as drawn (display only, never fed back): a texel under a wall line is dark in the fill (it blocks),
 * and the fill is drawn smoothed, so every wall had a dark fringe on both sides, like ambient occlusion. Here a
 * wall texel takes its open neighbours' average (8 around), and a partly covered one its own value unscaled,
 * blended toward that average.
 */
const DISP_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uM;
uniform sampler2D uW;
uniform sampler2D uPrev;   // the fill as drawn last update
uniform float uKeep;       // how much of it stays (a gentle fade; 0 = none)
uniform vec2 uTexel;
vec3 shown();
uniform sampler2D uEnc;     // the room layer: × how enclosed (white for the fill)
uniform sampler2D uDark;    // 1 where walls close off a place no light lands in (0.46): nothing shown there
void main() { gl_FragColor = vec4(mix(shown() * texture2D(uEnc, vUv).r * (1.0 - texture2D(uDark, vUv).r), texture2D(uPrev, vUv).rgb, uKeep), 1.0); }
vec3 shown() {
  float self = 1.0 - texture2D(uW, vUv).r;
  vec3 m = texture2D(uM, vUv).rgb;
  if (self > 0.999) return m;
  vec3 s = vec3(0.0);
  float n = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    if (i == 0 && j == 0) continue;
    vec2 q = vUv + vec2(float(i), float(j)) * uTexel;
    if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) continue;
    float o = 1.0 - texture2D(uW, q).r;
    o *= o;                                  // mostly the fully open ones
    s += o * texture2D(uM, q).rgb / max(o > 0.0 ? 1.0 - texture2D(uW, q).r : 1.0, 0.05);
    n += o;
  }
  vec3 avg = n > 0.0 ? s / n : m;
  vec3 own = m / max(self, 0.5);
  return mix(avg, own, smoothstep(0.5, 1.0, self));
}`;

/**
 * The lit walls as drawn: the clear cells' average nearby (RGB ÷ alpha, both smoothed; see WALLS_FRAG). By a wall,
 * where no clear cell is near, it steps away from the wall (down the walls' gradient, so to this point's own side)
 * until it has some: the glow runs right up to the wall line, and never takes the other side's.
 */

const WALLS_GLSL = `
uniform vec2 uFieldTexel;
uniform sampler2D uLines;   // the wall lines, thin and twice as fine (BounceField#lines): which side of a wall
uniform vec2 uLineTexel;
// Away from the nearest wall line, toward this point's own side (zero away from walls). Read from the fine lines:
// the field's own walls texture is only as sharp as a cell, which put the side up to half a cell wrong (a dark
// sliver outside walls, nibbled corners).
vec2 lineSlope(vec2 uv, float k) {
  vec2 e = k * 0.5 * uFieldTexel;   // k in 2×-fine texels (as tuned before 0.42), whatever the lines' own scale
  return vec2(texture2D(uLines, uv + vec2(e.x, 0.0)).r - texture2D(uLines, uv - vec2(e.x, 0.0)).r,
              texture2D(uLines, uv + vec2(0.0, e.y)).r - texture2D(uLines, uv - vec2(0.0, e.y)).r);
}
vec2 awayFromWall(vec2 uv) {
  vec2 gr = lineSlope(uv, 1.5);
  if (length(gr) < 0.02) gr = lineSlope(uv, 2.5);
  return length(gr) < 0.02 ? vec2(0.0) : -normalize(gr);
}
// Wall-aware reading (0.42): the cells round this point (3 × 3, a tent 1.5 cells wide) that it can see, the way to
// each clear of the fine wall lines (3 samples along it), leaving out cells mostly under a wall line (they hold both
// sides). A slanted wall drawn into whole cells is a staircase; read plainly (bilinear), that showed as teeth and
// rounded corners along it. Only near walls (else the plain read): RGB and alpha summed by weight, as stored.
// The wall distance map (0.44): for every fine cell, which wall is nearest (uNear: its number, 1-based, in R + 256 G;
// 0 = none within reach), and every wall's ends in field cells (uSegs). A point near a wall reads it and tests the
// real wall, exactly: no picture of a wall to follow, so slanted walls give straight edges at any zoom.
${DMAP_GLSL}
float wallDist(vec2 uv) {
  float id = wallAt(uv);
  return id > 0.5 ? segDist(wallSeg(id), uv * uFieldSize) : 1e3;
}
bool nearWall(sampler2D w, vec2 uv) { return wallDist(uv) < 2.6; }
// The cells round this point (a tent R cells wide) that it can see: the way to each clear of this point's nearest
// wall and of that cell's own (exact tests against the walls' ends; a corner's two walls are each one's nearest on
// its side), leaving out cells a wall line runs through (they hold both sides). RGB and alpha summed by weight.
vec4 seenCells(sampler2D t, sampler2D w, vec2 uv, float R, float strict) {
  vec2 p = uv * uFieldSize;
  float pid = wallAt(uv);
  vec4 ps = pid > 0.5 ? wallSeg(pid) : vec4(0.0);
  vec2 base = p - 0.5;
  vec2 i0 = floor(base + 0.5);
  vec4 sum = vec4(0.0);
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    vec2 cell = i0 + vec2(float(i), float(j));
    vec2 d = base - cell;
    float k = max(0.0, R - abs(d.x)) * max(0.0, R - abs(d.y));
    if (k <= 0.0) continue;
    vec2 c = cell + 0.5;
    vec2 cu = c / uFieldSize;
    if (pid > 0.5 && crosses(ps, p, c)) continue;
    float cid = wallAt(cu);
    if (cid > 0.5) {
      vec4 cs = wallSeg(cid);
      if (cid != pid && crosses(cs, p, c)) continue;
      // A cell a wall line runs close by holds some of the other side (the spread's walls are a cell wide).
      k *= mix(1.0, smoothstep(0.55, 0.95, segDist(cs, c)), strict);
    }
    // Round a corner the way can cross a third wall, nearest to neither end: the one nearest its middle.
    float mid = wallAt(0.5 * (uv + cu));
    if (mid > 0.5 && mid != pid && mid != cid && crosses(wallSeg(mid), p, c)) continue;
    sum += k * texture2D(t, cu);
  }
  return sum;
}
// Lit walls as drawn (0.45): drawn out from each wall into a fine texture (SPLAT_FRAG), on its own side only, so
// it's read as it is.
// A point within a fine cell and a half of a wall, moved out to that distance on its own side (0.47; 0.45–0.46:
// one fine cell, which still let the smooth read take some of the texel straddling the wall: a fine sawtooth of
// light along a slanted wall's line).
vec2 ownSide(vec2 uv) {
  float id = wallAt(uv);
  if (id < 0.5) return uv;
  vec4 s = wallSeg(id);
  vec2 p = uv * uFieldSize, ab = s.zw - s.xy;
  float L = length(ab);
  if (L < 1e-4) return uv;
  vec2 n = vec2(-ab.y, ab.x) / L;
  float sd = dot(p - s.xy, n), keep = 1.5 * uLineTexel.x / uFieldTexel.x;
  float along = dot(p - s.xy, ab) / (L * L);
  if (abs(sd) < keep && along > 0.0 && along < 1.0) uv += n * sign(sd + 1e-6) * (keep - abs(sd)) / uFieldSize;
  return uv;
}
// Nothing in a closed-off dark place (0.50.4: lit walls glowed faintly inside a pillar's black core).
uniform sampler2D uDarkFine;   // closed-off dark places, as fine as the wall lines (DARK_*)
vec3 litWalls(sampler2D t, sampler2D w, vec2 uv) { return texture2D(t, ownSide(uv)).rgb * (1.0 - texture2D(uDarkFine, uv).r); }
// The fill as drawn, from this point's own side of a wall: the cells it can see (0.42; 0.36–0.41 stepped once away
// from the wall, which followed the wall's staircase).
vec3 fillSide(sampler2D m, sampler2D w, vec2 uv, vec2 texel) {
  vec3 direct = texture2D(m, uv).rgb;
  if (!nearWall(w, uv)) return direct;
  vec4 g = seenCells(m, w, uv, 1.5, 1.0);
  if (g.a < 0.05) g = seenCells(m, w, uv, 2.5, 1.0);
  // In a corner every cell near enough lies by one wall or the other (0.45): take the ones it can see anyway.
  if (g.a < 0.02) g = seenCells(m, w, uv, 2.5, 0.0);
  // Eased into the plain read toward the edge of where walls are looked at (no seam 2.6 cells out).
  if (g.a > 0.02) return mix(g.rgb / g.a, direct, smoothstep(2.0, 2.6, wallDist(uv)));
  float t = smoothstep(0.0, 0.3, texture2D(w, uv).r);
  vec2 dir = awayFromWall(uv);
  if (t <= 0.0 || dot(dir, dir) == 0.0) return direct;
  return mix(direct, texture2D(m, uv + dir * 1.2 * texel).rgb, t);
}
// The room layer (0.41), read by the same rule.
uniform sampler2D uFar;   // the room layer, brought to the fill's grid (UPS_FRAG)
uniform float uRoom;
vec3 fillAll(sampler2D m, sampler2D w, vec2 uv) {
  vec3 near = fillSide(m, w, uv, uFieldTexel);
  return uRoom > 0.0 ? near + uRoom * fillSide(uFar, w, uv, uFieldTexel) : near;
}
// A soft knee (0.41; was a hard stop at the cap): turning the fill up eases toward the cap, so shade keeps its
// shape (a pillar's shadow) instead of going flat at the cap.
float knee(float x) { return x / pow(1.0 + x * x * x * x, 0.25); }`;

/** The bounce as a lift for Soft Shadows' overlay: R = G = its brightness (8-bit). */
/**
 * The fill as shown (0.46): near + room × far, read wall-aware (fillAll), worked out once per update as finely as
 * the wall lines (FS), instead of per screen pixel every frame. Then softened (BLUR_FRAG) before drawing.
 */
const SHOW_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uM;
uniform sampler2D uW;
${WALLS_GLSL}
void main() { gl_FragColor = vec4(max(fillAll(uM, uW, vUv), vec3(0.0)) * (1.0 - texture2D(uDarkFine, vUv).r), 1.0); }`;

/**
 * Closed-off dark places as fine as the wall lines (0.46): a fine cell is dark if its field cell is and the way to
 * that cell's centre crosses no wall (DARK_SEED_FRAG), then grown a fine cell at a time where no wall is crossed
 * (DARK_GROW_FRAG). Reading cells wall-aware can reach past a tiny place's walls (a pillar a cell across); this
 * catches every pixel in it.
 */
const DARK_SEED_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uDarkCells;
${DMAP_GLSL}
bool crossesNear(vec2 uv, vec2 p, vec2 q) {
  vec2 qu = q / uFieldSize;
  float a = wallAt(uv), b = wallAt(qu), m = wallAt(0.5 * (uv + qu));
  return (a > 0.5 && crosses(wallSeg(a), p, q)) || (b > 0.5 && b != a && crosses(wallSeg(b), p, q))
    || (m > 0.5 && m != a && m != b && crosses(wallSeg(m), p, q));
}
void main() {
  vec2 p = vUv * uFieldSize;
  vec2 c = floor(p) + 0.5;
  float dark = texture2D(uDarkCells, c / uFieldSize).r;
  // The way to the cell's centre crosses no wall: this point's nearest, the centre's, or the one nearest the way's middle
  // (0.50.4: by a corner this point's nearest wall can be the other one, and a fine cell outside went dark).
  if (dark > 0.5 && crossesNear(vUv, p, c)) dark = 0.0;
  gl_FragColor = vec4(step(0.5, dark), 0.0, 0.0, 1.0);
}`;
const DARK_GROW_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uT;
uniform vec2 uTexel;
uniform sampler2D uDarkCells;
${DMAP_GLSL}
void main() {
  if (texture2D(uT, vUv).r > 0.5) { gl_FragColor = vec4(1.0, 0.0, 0.0, 1.0); return; }
  vec2 p = vUv * uFieldSize;
  // Only within a field cell of a dark place (0.50.4): what's grown is the part of it in cells whose centre lies
  // outside; past that, a leak (round a corner) grew into a blob.
  vec2 cc = floor(p) + 0.5;
  float nearDark = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) nearDark = max(nearDark, texture2D(uDarkCells, (cc + vec2(float(i), float(j))) / uFieldSize).r);
  if (nearDark < 0.5) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  // A fine cell centred on a wall line isn't grown into: it's on both sides, and from it the way out can run along one
  // wall and through the end of the next (a corner), which no nearest-wall test sees.
  float own = wallAt(vUv);
  if (own > 0.5 && segDist(wallSeg(own), p) < 1e-3) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  float pid = wallAt(vUv);
  vec4 ps = pid > 0.5 ? wallSeg(pid) : vec4(0.0);
  float dark = 0.0;
  for (int k = 0; k < 4; k++) {
    vec2 o = k == 0 ? vec2(1.0, 0.0) : k == 1 ? vec2(-1.0, 0.0) : k == 2 ? vec2(0.0, 1.0) : vec2(0.0, -1.0);
    vec2 q = vUv + o * uTexel;
    if (texture2D(uT, q).r < 0.5) continue;
    vec2 qc = q * uFieldSize;
    if (pid > 0.5 && crosses(ps, p, qc)) continue;
    float qid = wallAt(q);
    if (qid > 0.5 && qid != pid && crosses(wallSeg(qid), p, qc)) continue;
    float mid = wallAt(0.5 * (vUv + q));
    if (mid > 0.5 && mid != pid && mid != qid && crosses(wallSeg(mid), p, qc)) continue;
    dark = 1.0;
  }
  gl_FragColor = vec4(dark, 0.0, 0.0, 1.0);
}`;

/**
 * A small blur that never crosses a wall (0.46): 7 taps along one axis, a tap left out if this point's nearest
 * wall (the distance map) stands between them, or the tap's own. Smooths what wall-aware reading leaves (ropes
 * along a wall the light grazes, specks in corners), with the wall edge kept sharp.
 */
const BLUR_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uT;
uniform vec2 uDir;      // one fine cell along the axis (uv)
uniform sampler2D uDark;  // closed-off dark places, fine (0.50.5): kept black, whatever the taps bring in
${DMAP_GLSL}
void main() {
  vec2 p = vUv * uFieldSize;
  float pid = wallAt(vUv);
  vec4 ps = pid > 0.5 ? wallSeg(pid) : vec4(0.0);
  vec4 s = vec4(0.0);
  float n = 0.0;
  for (int i = -3; i <= 3; i++) {
    int ai = i < 0 ? -i : i;
    float k = ai == 0 ? 0.24 : ai == 1 ? 0.2 : ai == 2 ? 0.12 : 0.06;
    vec2 q = vUv + float(i) * uDir;
    if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) continue;
    vec2 qc = q * uFieldSize;
    if (pid > 0.5 && i != 0 && crosses(ps, p, qc)) continue;
    float qid = wallAt(q);
    if (qid > 0.5 && qid != pid && i != 0 && crosses(wallSeg(qid), p, qc)) continue;
    // A tap centred on a wall line is on both sides (0.50.4: it carried the light outside a pillar into its black core).
    if (qid > 0.5 && i != 0 && segDist(wallSeg(qid), qc) < 1e-3) continue;
    s += k * texture2D(uT, q);
    n += k;
  }
  gl_FragColor = (n > 0.0 ? s / n : texture2D(uT, vUv)) * (1.0 - texture2D(uDark, vUv).r);
}`;

const LUM_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uM;
uniform sampler2D uWalls;
uniform sampler2D uW;
uniform float uK;
uniform float uCap;
uniform float uLiftExp;
uniform sampler2D uShown;
${WALLS_GLSL}
void main() {
  vec3 m = litWalls(uShown, uW, vUv) * uK;
  float f = max(m.r, max(m.g, m.b));
  f = uCap * pow(knee(f / max(uCap, 1e-4)), uLiftExp);
  vec3 lw = litWalls(uWalls, uW, vUv);
  float v = min(1.0, f + max(lw.r, max(lw.g, lw.b)));
  gl_FragColor = vec4(v, v, 0.0, 1.0);
}`;

/**
 * The bounce drawn as light (Bounce's meshes in Foundry's illumination layer). Two parts, two meshes:
 * - uPart 0, the fill: from the scene's darkness colour (uDark) towards its brightest (uBright) by the fill × uGain
 *   (at most uCap, Lift's curve), in its hue (uHue). Blended like a light (the brightest wins): it lifts the
 *   shade, never lit ground.
 * - uPart 1, lit walls in the illumination: (brightest − darkness) × the glow, in its hue, blended added: it lifts
 *   the shade from the darkness colour.
 * - uPart 2, lit walls in the coloration: the glow × uGain, in its hue, added: Foundry's illumination stops at
 *   full light, so this is what brightens lit ground by a wall in full light (the strongest bounce there is).
 */
const LIGHT_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uField;
uniform sampler2D uWalls;
uniform sampler2D uWallMask;
uniform vec3 uDark;
uniform vec3 uBright;
uniform float uPart;
uniform float uGain;
uniform float uCap;
uniform float uHue;
uniform float uLiftExp;
uniform sampler2D uEmit;     // where light lands (BounceField#emission)
uniform sampler2D uShown;    // the fill as shown (BounceField#shown)
uniform float uShownOn;
uniform float uLitShade;     // how much less lit walls add where it does (0 = as much, 1 = none on full light)
uniform float uAdd;          // lights adding up (0.49): 0 as core; > 0 drawn as the fill's companion, its share × this
${WALLS_GLSL}
void main() {
  // Dither (about one 8-bit step): a dark, wide gradient doesn't band.
  float n = (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
  if (uPart > 0.5) {
    vec3 m = litWalls(uWalls, uWallMask, vUv);
    float peak = max(m.r, max(m.g, m.b));
    vec3 hue = peak > 1e-4 ? m / peak : vec3(1.0);
    // Illumination (uGain 1): from darkness toward the brightest. Coloration (uGain < 1): plain colour added.
    vec3 span = uPart > 1.5 ? vec3(uGain) : max(uBright - uDark, vec3(0.0));
    vec3 c = span * mix(vec3(1.0), hue, uHue) * min(peak, 1.0);
    // Mostly on the shade (0.43): less where light already lands (a lamp's walls glowed over its own lit floor).
    // 0.48: by how much of a light lands here (alpha), softened, from a quarter to three quarters: the glow eases off
    // across a shadow's edge no faster than the light comes in (0.47: by its brightness, hard-edged, saturated
    // half-way into the penumbra: teeth, and a dark line just inside the light).
    float cover = texture2D(uEmit, ownSide(vUv)).a;
    c *= 1.0 - uLitShade * smoothstep(0.25, 0.75, cover);
    gl_FragColor = vec4(max(c + n, vec3(0.0)), 1.0);
    return;
  }
  // The fill as shown (0.46: worked out once per update, finely; else read here as before).
  vec3 m = max((uShownOn > 0.5 ? litWalls(uShown, uWallMask, vUv) : fillAll(uField, uWallMask, vUv)) * uGain, vec3(0.0));
  float peak = max(m.r, max(m.g, m.b));
  float b = uCap * pow(knee(peak / max(uCap, 1e-4)), uLiftExp);
  vec3 hue = peak > 1e-4 ? m / peak : vec3(1.0);
  vec3 c = mix(uDark, uBright * mix(vec3(1.0), hue, uHue), b) + n;
  // Lights adding up (0.49): drawn as its companion, the fill's own share above the darkness × how much.
  if (uAdd > 0.0) c = clamp(max(c - uDark, vec3(0.0)) / max(vec3(1.0) - uDark, vec3(1e-3)), 0.0, 1.0) * uAdd;
  gl_FragColor = vec4(max(c, vec3(0.0)), 1.0);
}`;

/** A shader for the bounce drawn as light (see LIGHT_FRAG; uPart 0 the fill, 1 lit walls); a quad with aVertexPosition (world) and aTextureCoord. */
export function fieldLightShader(uniforms = {}) {
  return PIXI.Shader.from(VERT, LIGHT_FRAG, {
    uField: PIXI.Texture.WHITE, uWalls: PIXI.Texture.EMPTY, uWallMask: PIXI.Texture.EMPTY, uPart: 0, uLiftExp: 1,
    uDark: new Float32Array([0, 0, 0]), uBright: new Float32Array([1, 1, 1]), uGain: 1, uCap: 0.75, uHue: 0.7,
    uFieldTexel: new Float32Array([1 / 256, 1 / 256]), uLines: PIXI.Texture.EMPTY, uLineTexel: new Float32Array([1 / 512, 1 / 512]),
    uFar: PIXI.Texture.EMPTY, uRoom: 0, uDarkFine: PIXI.Texture.EMPTY, uEmit: PIXI.Texture.EMPTY, uLitShade: 0.7, uShown: PIXI.Texture.EMPTY, uShownOn: 0, uAdd: 0,
    uNear: PIXI.Texture.EMPTY, uSegs: PIXI.Texture.EMPTY, uSegSize: new Float32Array([1, 1]), uFieldSize: new Float32Array([1, 1]), ...uniforms
  });
}

/** Even-odd point in polygon (flat [x, y, …]). */
function inPoly(c, x, y) {
  let k = false;
  for (let i = 0, j = c.length - 2; i < c.length; j = i, i += 2) {
    if ((c[i + 1] > y) !== (c[j + 1] > y) && x < (c[j] - c[i]) * (y - c[i + 1]) / (c[j + 1] - c[i + 1]) + c[i]) k = !k;
  }
  return k;
}

/**
 * A light's lit area as outlines with their holes (0.50.6): its paths are even-odd (Clipper's difference gives a
 * finite wall's shadow, out in the open, as a hole path of its own). Each outer path with the holes directly in it,
 * for earcut. Drawn one by one, a hole was lit a second time; tested one by one, a point in a hole counted as lit.
 */
export function outlinesWithHoles(polys) {
  const list = (polys ?? []).filter(p => p?.length >= 6);
  if (list.length < 2) return list.map(p => ({ flat: p, holes: [] }));
  const depth = list.map((p, i) => list.reduce((d, q, j) => d + (j !== i && inPoly(q, p[0], p[1]) ? 1 : 0), 0));
  const out = [];
  list.forEach((p, i) => { if (depth[i] % 2 === 0) out.push({ i, flat: [...p], holes: [] }); });
  list.forEach((p, i) => {
    if (depth[i] % 2 === 0) return;
    // Its outline: the outer path at one less depth that holds it.
    const o = out.find(o => depth[o.i] === depth[i] - 1 && inPoly(list[o.i], p[0], p[1]));
    if (!o) return;
    o.holes.push(o.flat.length / 2);
    o.flat.push(...p);
  });
  return out;
}

/** The spread's step weight for a reach of `reachTexels` (e-folding length of the 4-neighbour average). */
export function stepWeight(reachTexels) {
  const L2 = Math.max(0.25, reachTexels) ** 2;
  // a / (4 (1 − a)) = L²  →  a = 4L² / (1 + 4L²)
  return (4 * L2) / (1 + 4 * L2);
}

/** The grid for a scene rect: texels across and down, and world px per texel. */
export function fieldGrid(rect, gridSize, { texelsPerSquare = FIELD.texelsPerSquare, maxSide = FIELD.maxSide } = {}) {
  let px = gridSize / texelsPerSquare;
  const longest = Math.max(rect.width, rect.height);
  if (longest / px > maxSide) px = longest / maxSide;
  return { w: Math.max(1, Math.ceil(rect.width / px)), h: Math.max(1, Math.ceil(rect.height / px)), px };
}

/**
 * How much of the view a long wall h tall fills from a point d away (as WALLS_FRAG weighs it): h² ÷ (h² + d²).
 * For tests and tuning.
 */
export const wallView = (h, d) => (h * h) / (h * h + d * d);

export class BounceField {
  /**
   * @param {PIXI.Renderer} renderer
   * @param {{x,y,width,height}} rect  the scene rect (world px)
   * @param {number} gridSize          px per grid square
   */
  constructor(renderer, rect, gridSize, options = {}) {
    this.renderer = renderer;
    this.rect = rect;
    this.opts = { ...FIELD, ...options };
    const { w, h, px } = fieldGrid(rect, gridSize, this.opts);
    this.w = w; this.h = h; this.px = px;
    this.reachTexels = (this.opts.reach * gridSize) / px;
    this.gridSize = gridSize;
    const type = this.floatType();
    const make = t => PIXI.RenderTexture.create({ width: w, height: h, scaleMode: PIXI.SCALE_MODES.LINEAR, ...(t ? { type: t } : {}) });
    this.E = make(type);
    this.F = make(type);    // lit walls (WALLS_FRAG), × openness
    this.F2 = make(type);   // its blur's other half
    this.W = make(null);
    this.M = [make(type), make(type)];
    this.D = [make(type), make(type)];   // the fill as drawn (DISP_FRAG), ping-ponged (it blends with the last)
    this.dcur = 0;
    this.cur = 0;
    this.precise = !!type;
    // World → texture: everything drawn into the textures sits in this container.
    this.world = new PIXI.Container();
    this.world.scale.set(1 / px);
    this.world.position.set(-rect.x / px, -rect.y / px);
    this.quad = new PIXI.Geometry()
      .addAttribute("aVertexPosition", new Float32Array([0, 0, w, 0, w, h, 0, h]), 2)
      .addAttribute("aTextureCoord", new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2)
      .addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
    const texel = new Float32Array([1 / w, 1 / h]);
    this.stepShader = PIXI.Shader.from(VERT, STEP_FRAG, { uM: this.M[0], uE: this.E, uW: this.W, uTexel: texel, uA: stepWeight(this.reachTexels) });
    this.stepMesh = new PIXI.Mesh(this.quad, this.stepShader);
    this.emitProgram = PIXI.Program.from(VERT, emitFrag());
    this.emitPrograms = new Map();   // by potential key (a spotlight's beam)
    this.albedo = new Float32Array([0.5, 0.5, 0.5]);
    this.floor = PIXI.Texture.WHITE;
    this.wallsShader = PIXI.Shader.from(VERT, WALLS_FRAG, { uE: this.E, uW: this.W, uTexel: texel, uFace: 0, uH: 2, uLen: 8, uDirs: this.opts.wallDirs, uStep: this.opts.wallStep });
    this.wallsMesh = new PIXI.Mesh(this.quad, this.wallsShader);
    this.softShader = PIXI.Shader.from(VERT, SOFT_FRAG, { uT: this.F, uW: this.W, uTexel: texel });
    this.softMesh = new PIXI.Mesh(this.quad, this.softShader);
    this.dispShader = PIXI.Shader.from(VERT, DISP_FRAG, { uM: this.M[0], uW: this.W, uPrev: this.D[1], uKeep: this.opts.keep, uTexel: texel, uEnc: PIXI.Texture.WHITE, uDark: PIXI.Texture.EMPTY });
    this.dispMesh = new PIXI.Mesh(this.quad, this.dispShader);
    this.lum = null;   // made with the fine lines (below): as fine as they are
    this.texel = texel;
    // The wall lines again, thin (one fine cell) and twice as fine: only for telling which side of a wall a drawn
    // point is on (WALLS_GLSL).
    // 0.42: up to 4× as fine (was 2×): the wall-aware reading tells sides apart by them, and a slanted line drawn
    // 2× as fine still showed its own staircase along the bounce's edge. At most 2048 a side.
    this.lineScale = Math.max(2, Math.min(4, Math.floor(2048 / Math.max(w, h))));
    this.L = PIXI.RenderTexture.create({ width: this.lineScale * w, height: this.lineScale * h, scaleMode: PIXI.SCALE_MODES.LINEAR });
    this.lineTexel = new Float32Array([1 / (this.lineScale * w), 1 / (this.lineScale * h)]);
    // The wall distance map (0.44): nearest wall per fine cell, ping-ponged by the jump flood, read NEAREST.
    const nearTex = () => PIXI.RenderTexture.create({ width: this.lineScale * w, height: this.lineScale * h, scaleMode: PIXI.SCALE_MODES.NEAREST });
    this.N = [nearTex(), nearTex()];
    this.ncur = 0;
    this.fieldSize = new Float32Array([w, h]);
    this.segs = PIXI.Texture.EMPTY;
    this.segSize = new Float32Array([1, 1]);
    const lw0 = this.lineScale * w, lh0 = this.lineScale * h;
    this.nearQuad = new PIXI.Geometry()
      .addAttribute("aVertexPosition", new Float32Array([0, 0, lw0, 0, lw0, lh0, 0, lh0]), 2)
      .addAttribute("aTextureCoord", new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2)
      .addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
    this.jumpShader = PIXI.Shader.from(VERT, JUMP_FRAG, { uPrev: this.N[0], uSegs: this.segs, uSegSize: this.segSize, uFieldSize: this.fieldSize, uTexel: this.lineTexel, uStep: 1 });
    this.jumpMesh = new PIXI.Mesh(this.nearQuad, this.jumpShader);
    // Lit walls (0.45): where light lands, 4× as fine (EF), and the glow drawn out from the walls (F, as fine).
    const fineMake = () => PIXI.RenderTexture.create({ width: this.lineScale * w, height: this.lineScale * h, scaleMode: PIXI.SCALE_MODES.LINEAR, ...(type ? { type } : {}) });
    this.EF = fineMake();
    this.F.destroy(true);
    this.F = fineMake();
    this.splatShader = PIXI.Shader.from(SPLAT_VERT, SPLAT_FRAG, { uEF: this.EF, uFace: 0, uH: 2, uLen: 8, uDirs: this.opts.wallDirs, uLineScale: this.lineScale,
      uOrigin: new Float32Array([rect.x, rect.y]), uPx: px, uNear: this.N[0], uSegs: PIXI.Texture.EMPTY, uSegSize: this.segSize, uFieldSize: this.fieldSize });
    this.splatMesh = null;
    // The room layer (0.41): its own grid, farScale near cells a side.
    const fs = Math.max(1, this.opts.farScale);
    this.fw = Math.max(1, Math.ceil(w / fs)); this.fh = Math.max(1, Math.ceil(h / fs)); this.fpx = px * fs;
    const makeFar = t => PIXI.RenderTexture.create({ width: this.fw, height: this.fh, scaleMode: PIXI.SCALE_MODES.LINEAR, ...(t ? { type: t } : {}) });
    this.FU = make(type);   // the room layer on the fill's grid (UPS_FRAG)
    this.FE = makeFar(type); this.FW = makeFar(null); this.FC = makeFar(null); this.FG = [makeFar(type), makeFar(type)]; this.FD = makeFar(type);
    this.fcur = 0;
    this.farTexel = new Float32Array([1 / this.fw, 1 / this.fh]);
    this.farUv = new Float32Array([w / (this.fw * fs), h / (this.fh * fs)]);
    // The far grid covers fw × fs near cells (a little past the scene's edge when w isn't a multiple of fs).
    this.farQuad = new PIXI.Geometry()
      .addAttribute("aVertexPosition", new Float32Array([0, 0, this.fw, 0, this.fw, this.fh, 0, this.fh]), 2)
      .addAttribute("aTextureCoord", new Float32Array([0, 0, (this.fw * fs) / w, 0, (this.fw * fs) / w, (this.fh * fs) / h, 0, (this.fh * fs) / h]), 2)
      .addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
    this.farUnit = new PIXI.Geometry()
      .addAttribute("aVertexPosition", new Float32Array([0, 0, this.fw, 0, this.fw, this.fh, 0, this.fh]), 2)
      .addAttribute("aTextureCoord", new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2)
      .addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
    this.copyShader = PIXI.Shader.from(VERT, COPY_FRAG, { uT: this.E });
    this.copyMesh = new PIXI.Mesh(this.farQuad, this.copyShader);
    this.encShader = PIXI.Shader.from(VERT, ENC_FRAG, { uW: this.FW, uTexel: this.farTexel, uLen: 14, uDirs: this.opts.encDirs });
    this.encMesh = new PIXI.Mesh(this.farUnit, this.encShader);
    this.farStepShader = PIXI.Shader.from(VERT, FAR_STEP_FRAG, { uM: this.FG[0], uE: this.FE, uW: this.FW, uC: this.FC, uTexel: this.farTexel, uAOpen: 0.5, uARoom: 0.99 });
    this.farStepMesh = new PIXI.Mesh(this.farUnit, this.farStepShader);
    this.farDispShader = PIXI.Shader.from(VERT, DISP_FRAG, { uM: this.FG[0], uW: this.FW, uPrev: this.FE, uKeep: 0, uTexel: this.farTexel, uEnc: this.FC, uDark: PIXI.Texture.EMPTY });
    this.farDispMesh = new PIXI.Mesh(this.farUnit, this.farDispShader);
    this.encStale = true;
    this.setRoomReach(this.opts.roomReach, this.opts.openReach);
    this.lumShader = PIXI.Shader.from(VERT, LUM_FRAG, { uM: this.D[0], uWalls: this.F, uW: this.W, uK: 1, uCap: 0.75, uDarkFine: PIXI.Texture.EMPTY, uLiftExp: 1, uFieldTexel: texel, uLines: this.L, uLineTexel: this.lineTexel,
      uFar: this.FU, uRoom: 0, uNear: this.N[0], uSegs: this.segs, uSegSize: this.segSize, uFieldSize: this.fieldSize });
    this.upsShader = PIXI.Shader.from(VERT, UPS_FRAG, { uFar: this.FD, uFarW: this.FW, uW: this.W, uFarTexel: this.farTexel, uFarUv: this.farUv, uDark: PIXI.Texture.EMPTY });
    // The fill as shown, as fine as the wall lines (0.46): SHOW_FRAG then BLUR_FRAG across and down.
    this.FS = [fineMake(), fineMake()];
    const fineRead = { uFieldTexel: texel, uLines: this.L, uLineTexel: this.lineTexel, uNear: this.N[0], uSegs: PIXI.Texture.EMPTY, uSegSize: this.segSize, uFieldSize: this.fieldSize };
    this.showShader = PIXI.Shader.from(VERT, SHOW_FRAG, { uM: this.D[0], uW: this.W, uFar: this.FU, uRoom: 0, uDarkFine: PIXI.Texture.EMPTY, ...fineRead });
    const darkTex = () => PIXI.RenderTexture.create({ width: this.lineScale * w, height: this.lineScale * h, scaleMode: PIXI.SCALE_MODES.NEAREST });
    this.DF = [darkTex(), darkTex()];
    this.darkSeedShader = PIXI.Shader.from(VERT, DARK_SEED_FRAG, { uDarkCells: PIXI.Texture.EMPTY, ...fineRead });
    this.darkSeedMesh = new PIXI.Mesh(this.nearQuad, this.darkSeedShader);
    this.darkGrowShader = PIXI.Shader.from(VERT, DARK_GROW_FRAG, { uT: this.DF[0], uTexel: this.lineTexel, uDarkCells: PIXI.Texture.EMPTY, ...fineRead });
    this.darkGrowMesh = new PIXI.Mesh(this.nearQuad, this.darkGrowShader);
    this.showMesh = new PIXI.Mesh(this.nearQuad, this.showShader);
    this.blurShader = PIXI.Shader.from(VERT, BLUR_FRAG, { uT: this.FS[0], uDir: new Float32Array([this.lineTexel[0], 0]), uDark: PIXI.Texture.EMPTY, ...fineRead });
    this.blurMesh = new PIXI.Mesh(this.nearQuad, this.blurShader);
    // Where light lands, fine and softened without crossing walls (0.48): EF is drawn without antialiasing, a
    // staircase along every shadow edge, which lit walls' shading (less glow where light lands) showed as teeth;
    // softened, the glow eases off across a shadow's edge as the light itself does. (The foot light stays EF: the
    // blur's taps can reach into a pillar's core.)
    this.ES = [fineMake(), fineMake()];
    this.dark = null;   // the closed-off dark places (setEmission), a field-sized texture
    this.upsMesh = new PIXI.Mesh(this.quad, this.upsShader);
    // The overlay's lift as fine as the wall lines (0.43): at the field's own grid its edge along a slanted wall was
    // a staircase in Soft Shadows' overlay, whatever the bounce's own drawing did.
    const lw = this.lineScale * w, lh = this.lineScale * h;
    this.lum = PIXI.RenderTexture.create({ width: lw, height: lh, scaleMode: PIXI.SCALE_MODES.LINEAR });
    this.lumQuad = new PIXI.Geometry()
      .addAttribute("aVertexPosition", new Float32Array([0, 0, lw, 0, lw, lh, 0, lh]), 2)
      .addAttribute("aTextureCoord", new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2)
      .addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
    this.lumMesh = new PIXI.Mesh(this.lumQuad, this.lumShader);
    // The same lift drawn straight into Soft Shadows' overlay (0.48): worked out per overlay pixel, so reads stay off
    // the wall line there too (the lum texture, read plainly, showed its texels' staircase along slanted walls).
    this.liftQuad = new PIXI.Geometry()
      .addAttribute("aVertexPosition", new Float32Array([rect.x, rect.y, rect.x + rect.width, rect.y, rect.x + rect.width, rect.y + rect.height, rect.x, rect.y + rect.height]), 2)
      .addAttribute("aTextureCoord", new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2)
      .addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
    this.liftMesh = new PIXI.Mesh(this.liftQuad, this.lumShader);
    this.liftMesh.eventMode = "none";
    this.clear();
  }

  /** Half floats where the GPU can draw into them (the field goes past 1 and wants fine steps), else 8-bit. */
  floatType() {
    const r = this.renderer, ext = r?.context?.extensions ?? {};
    if (r?.context?.webGLVersion === 2 && (ext.colorBufferFloat || r.gl?.getExtension?.("EXT_color_buffer_float"))) return PIXI.TYPES.HALF_FLOAT;
    return null;
  }

  clear() {
    const empty = new PIXI.Container();
    for (const t of [this.E, this.EF, this.F, this.F2, this.W, this.L, ...this.M, ...(this.D ?? []), this.lum, this.FE, this.FW, this.FC, ...(this.FG ?? []), this.FD, this.FU].filter(Boolean)) this.renderer.render(empty, { renderTexture: t, clear: true });
  }

  /** The floor's colour (0–1 each): how much of the light landing on it bounces, and in what colour. */
  setAlbedo(rgb) { this.albedo = new Float32Array(rgb); }

  /**
   * The floor's own colours (a texture over the scene rect, or null). Each light mixes them in by its own
   * Colour (`floorMix` in setEmission); without a floor, every light bounces off a plain grey one.
   */
  setFloor(texture) { this.floor = texture ?? null; }

  /**
   * Lit walls: how strongly (0 = none) and how tall walls count as, in squares (the glow halves that far out).
   * `dirs`: directions looked in (by Quality). Worked out again at once.
   */
  setWallGlow(k, heightSquares = 1, dirs = this.opts.wallDirs) {
    const perSquare = this.gridSize / this.px;
    const u = this.splatShader.uniforms;
    u.uFace = Math.max(0, k);
    u.uH = Math.max(0.25, heightSquares * perSquare);
    const len = Math.min(48, u.uH * this.opts.wallSpan);
    if (len !== u.uLen) { u.uLen = len; this.splatStale = true; }
    // Samples over the face's span: twice the Quality's directions (16–32), the strips are only drawn near walls.
    u.uDirs = Math.min(32, Math.max(8, Math.round(2 * dirs)));
    this.wallsStale = true;
  }

  /** How much of the last update the fill as drawn keeps (0–0.98): a gentle fade when something changes. */
  setKeep(k) { this.dispShader.uniforms.uKeep = Math.min(0.98, Math.max(0, Number(k) || 0)); }

  /**
   * The room layer (0.41): how far it spreads where enclosed and where open (squares), and how far a look goes
   * when working out how enclosed a place is (squares; default the room reach).
   */
  setRoomReach(roomSquares = this.opts.roomReach, openSquares = this.opts.openReach, lookSquares = this.opts.encRadius) {
    const perSquare = this.gridSize / this.fpx;
    const u = this.farStepShader.uniforms;
    u.uARoom = stepWeight(roomSquares * perSquare);
    u.uAOpen = stepWeight(openSquares * perSquare);
    const len = Math.min(48, Math.max(2, lookSquares * perSquare));
    if (this.encShader.uniforms.uLen !== len) { this.encShader.uniforms.uLen = len; this.encStale = true; }
  }

  /** How enclosed each place is, for the room layer (R, far grid; worked out when the walls change). */
  get enclosure() { if (this.encStale) this.enclose(); return this.FC; }
  enclose() {
    this.encStale = false;
    this.renderer.render(this.encMesh, { renderTexture: this.FC, clear: true });
  }

  /** The room layer as drawn: × how enclosed, on the fill's grid (same mapping as `drawn`). */
  get far() { return this.FU; }

  /** How far the fill spreads (squares). */
  setReach(squares, gridSize) {
    this.reachTexels = (squares * gridSize) / this.px;
    this.stepShader.uniforms.uA = stepWeight(this.reachTexels);
  }

  /**
   * Walls that block light: [{ ax, ay, bx, by, block = 1 }] (block 0–1: a low
   * wall lets some bounce over it). Redraw whenever edges change.
   */
  setWalls(segments) {
    const g = new PIXI.Graphics();
    const width = this.opts.wallWidth * this.px;
    for (const s of segments) {
      const b = Math.min(1, Math.max(0, s.block ?? 1));
      if (!(b > 0)) continue;
      g.lineStyle({ width, color: 0xffffff, alpha: b, cap: PIXI.LINE_CAP.BUTT });
      g.moveTo(s.ax, s.ay).lineTo(s.bx, s.by);
    }
    this.world.removeChildren();
    this.world.addChild(g);
    this.renderer.render(this.world, { renderTexture: this.W, clear: true });
    // The room layer's walls (0.41): as wide as a far cell (so light can't slip through diagonally at its scale; a
    // one-square doorway closes there, which only keeps a room's own fill in it).
    g.clear();
    for (const s of segments) {
      const b = Math.min(1, Math.max(0, s.block ?? 1));
      if (!(b > 0)) continue;
      g.lineStyle({ width: this.opts.wallWidth * this.fpx, color: 0xffffff, alpha: b, cap: PIXI.LINE_CAP.BUTT });
      g.moveTo(s.ax, s.ay).lineTo(s.bx, s.by);
    }
    this.world.scale.set(1 / this.fpx);
    this.world.position.set(-this.rect.x / this.fpx, -this.rect.y / this.fpx);
    this.renderer.render(this.world, { renderTexture: this.FW, clear: true });
    this.world.scale.set(1 / this.px);
    this.world.position.set(-this.rect.x / this.px, -this.rect.y / this.px);
    this.encStale = true;
    // The fine lines (0.43: antialiased): the same walls, a quarter square wide, every wall that blocks at all. Each a
    // quad a fine cell wider each side, its coverage worked out from the distance across it (LINE_FRAG): drawn
    // plainly a slanted line was a staircase of fine cells, and the bounce's edge along it came out with teeth.
    g.clear();
    const fine = this.px / this.lineScale, half = this.px / 4, pad = half + fine;
    const pos = [], across = [], idx = [];
    for (const s of segments) {
      if (!((s.block ?? 1) > 0)) continue;
      const dx = s.bx - s.ax, dy = s.by - s.ay, len = Math.hypot(dx, dy);
      if (!(len > 0)) continue;
      const nx = -dy / len * pad, ny = dx / len * pad, k = pos.length / 2;
      pos.push(s.ax + nx, s.ay + ny, s.bx + nx, s.by + ny, s.bx - nx, s.by - ny, s.ax - nx, s.ay - ny);
      across.push(pad, pad, -pad, -pad);
      idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
    }
    let lineMesh = null, geom = null;
    if (idx.length) {
      geom = new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array(pos), 2)
        .addAttribute("aAcross", new Float32Array(across), 1).addIndex(idx.length > 65535 ? new Uint32Array(idx) : new Uint16Array(idx));
      lineMesh = new PIXI.Mesh(geom, PIXI.Shader.from(LINE_VERT, LINE_FRAG, { uHalf: half, uFine: fine }));
      this.world.removeChildren();
      this.world.addChild(lineMesh);
    } else this.world.removeChildren();
    this.world.scale.set(this.lineScale / this.px);
    this.world.position.set(-this.lineScale * this.rect.x / this.px, -this.lineScale * this.rect.y / this.px);
    this.renderer.render(this.world, { renderTexture: this.L, clear: true });
    if (lineMesh) { this.world.removeChildren(); lineMesh.shader.destroy?.(); lineMesh.destroy(); geom.destroy(); }
    this.nearestWalls(segments);
    this.closedPlaces(segments);
    // Which of the new places light reaches (0.50.3): the lights are fed before the walls each update, so without
    // this a scene's walls set after its lights (on load, after any wall change) kept no dark places until a light
    // changed: a still scene's pillar was never kept black.
    if (this.lastLights) this.darkPlaces(this.lastLights);
    this.softEmission();
    this.world.scale.set(1 / this.px);
    this.world.position.set(-this.rect.x / this.px, -this.rect.y / this.px);
    this.world.removeChildren();
    g.destroy();
    this.wallsStale = true;
  }

  /**
   * The wall distance map (0.44): every wall's ends in field cells into a float texture (uSegs), each wall seeded as a
   * thin strip of its number, then a jump flood (steps 16, 8, 4, 2, 1, 1 fine cells) so every fine cell within
   * three field cells of a wall knows the nearest one. Run when walls change.
   */
  nearestWalls(segments) {
    const list = segments.filter(s => (s.block ?? 1) > 0 && (s.ax !== s.bx || s.ay !== s.by)).slice(0, 65535);
    const n = Math.max(1, list.length), sw = Math.min(1024, n), sh = Math.ceil(n / sw);
    const data = new Float32Array(sw * sh * 4);
    const cx = x => (x - this.rect.x) / this.px, cy = y => (y - this.rect.y) / this.px;
    list.forEach((s, i) => data.set([cx(s.ax), cy(s.ay), cx(s.bx), cy(s.by)], i * 4));
    // The lit walls' strips: walls that block fully, numbered as in the map (a lower wall lets light past it).
    this.splatWalls = list.map((s, i) => ({ s, id: i + 1 })).filter(({ s }) => (s.block ?? 1) >= 0.99);
    this.splatStale = true;
    if (this.segs !== PIXI.Texture.EMPTY) this.segs.destroy(true);
    this.segs = PIXI.Texture.fromBuffer(data, sw, sh, { format: PIXI.FORMATS.RGBA, type: PIXI.TYPES.FLOAT, scaleMode: PIXI.SCALE_MODES.NEAREST });
    this.segSize[0] = sw; this.segSize[1] = sh;
    // Seeds: a strip a fine cell and a half wide along each wall, carrying its number (1-based).
    const fine = this.px / this.lineScale, pad = 0.75 * fine;
    const pos = [], ids = [], idx = [];
    list.forEach((s, i) => {
      const dx = s.bx - s.ax, dy = s.by - s.ay, len = Math.hypot(dx, dy);
      const nx = -dy / len * pad, ny = dx / len * pad, ex = dx / len * pad, ey = dy / len * pad, k = pos.length / 2;
      pos.push(s.ax - ex + nx, s.ay - ey + ny, s.bx + ex + nx, s.by + ey + ny, s.bx + ex - nx, s.by + ey - ny, s.ax - ex - nx, s.ay - ey - ny);
      ids.push(i + 1, i + 1, i + 1, i + 1);
      idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
    });
    this.world.removeChildren();
    this.world.scale.set(this.lineScale / this.px);
    this.world.position.set(-this.lineScale * this.rect.x / this.px, -this.lineScale * this.rect.y / this.px);
    let mesh = null, geom = null;
    if (idx.length) {
      geom = new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array(pos), 2).addAttribute("aId", new Float32Array(ids), 1)
        .addIndex(idx.length > 65535 ? new Uint32Array(idx) : new Uint16Array(idx));
      mesh = new PIXI.Mesh(geom, PIXI.Shader.from(SEED_VERT, SEED_FRAG, {}));
      mesh.blendMode = PIXI.BLEND_MODES.NONE;
      this.world.addChild(mesh);
    }
    this.renderer.render(this.world, { renderTexture: this.N[0], clear: true });
    if (mesh) { this.world.removeChildren(); mesh.shader.destroy?.(); mesh.destroy(); geom.destroy(); }
    this.world.scale.set(1 / this.px);
    this.world.position.set(-this.rect.x / this.px, -this.rect.y / this.px);
    this.ncur = 0;
    const u = this.jumpShader.uniforms;
    u.uSegs = this.segs;
    for (const step of [16, 8, 4, 2, 1, 1]) {
      u.uPrev = this.N[this.ncur]; u.uStep = step;
      this.renderer.render(this.jumpMesh, { renderTexture: this.N[1 - this.ncur], clear: true });
      this.ncur = 1 - this.ncur;
    }
    const lu = this.lumShader.uniforms;
    lu.uNear = this.N[this.ncur]; lu.uSegs = this.segs;
  }

  /** What the drawing shaders need to read walls exactly (the wall distance map, 0.44): spread into their uniforms. */
  get wallReading() {
    return { uDarkFine: this.showShader.uniforms.uDarkFine, uNear: this.N[this.ncur], uSegs: this.segs, uSegSize: this.segSize, uFieldSize: this.fieldSize, uLines: this.L, uLineTexel: this.lineTexel };
  }

  /**
   * Where light lands: [{ polygons: [flat px arrays], kind: "flat" | "lamp",
   * x, y, bright, dim (px), color: [r, g, b] (× intensity), floorMix (0–1: how much of the floor's
   * colour it takes) }]. Added up.
   */
  setEmission(lights) {
    const meshes = [];
    for (const l of lights) {
      for (const { flat: poly, holes } of outlinesWithHoles(l.polygons)) {
        const idx = PIXI.utils.earcut(poly, holes.length ? holes : null);
        if (!idx.length) continue;
        const uvs = new Float32Array(poly.length);
        const geom = new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array(poly), 2)
          .addAttribute("aTextureCoord", uvs, 2).addIndex(poly.length / 2 > 65535 ? new Uint32Array(idx) : new Uint16Array(idx));
        const pot = l.potential?.glsl ? l.potential : null;
        let program = this.emitProgram;
        if (pot) {
          program = this.emitPrograms.get(pot.key);
          if (!program) { program = PIXI.Program.from(VERT, emitFrag(pot.glsl)); this.emitPrograms.set(pot.key, program); }
        }
        const shader = new PIXI.Shader(program, {
          ...(pot ? { ...(pot.uniforms ?? {}), uLightRect: new Float32Array(pot.rect) } : {}),
          uKind: l.kind === "lamp" ? 1 : 0, uCenter: new Float32Array([l.x ?? 0, l.y ?? 0]),
          uRadii: new Float32Array([l.bright ?? 0, l.dim ?? 0]), uAtten: Number.isFinite(l.attenuation) ? l.attenuation : 0.5, uColor: new Float32Array(l.color ?? [1, 1, 1]),
          uFloor: this.floor ?? PIXI.Texture.WHITE, uRect: new Float32Array([this.rect.x, this.rect.y, this.rect.width, this.rect.height]),
          uAlbedo: this.albedo, uFloorMix: this.floor ? Math.min(1, Math.max(0, l.floorMix ?? 1)) : 0,
          uMask: l.mask?.texture ?? PIXI.Texture.WHITE, uMaskRect: new Float32Array(l.mask?.rect ?? [0, 0, 1, 1]), uMaskOn: l.mask?.texture ? 1 : 0
        });
        const mesh = new PIXI.Mesh(geom, shader);
        mesh.blendMode = PIXI.BLEND_MODES.ADD;
        meshes.push(mesh);
      }
    }
    this.world.removeChildren();
    if (meshes.length) this.world.addChild(...meshes);
    this.renderer.render(this.world, { renderTexture: this.E, clear: true });
    // 4× as fine, for the lit walls (0.45).
    this.world.scale.set(this.lineScale / this.px);
    this.world.position.set(-this.lineScale * this.rect.x / this.px, -this.lineScale * this.rect.y / this.px);
    this.renderer.render(this.world, { renderTexture: this.EF, clear: true });
    this.world.scale.set(1 / this.px);
    this.world.position.set(-this.rect.x / this.px, -this.rect.y / this.px);
    this.world.removeChildren();
    for (const m of meshes) m.destroy({ children: true });
    this.softEmission();
    this.lastLights = lights;
    this.darkPlaces(lights);
    // The room layer's emission: the same, on its coarser grid.
    this.renderer.render(this.copyMesh, { renderTexture: this.FE, clear: true });
    this.wallsStale = true;
  }

  /** Spread the fill for `n` passes (from where it was). */
  step(n = this.opts.passes) {
    for (let i = 0; i < n; i++) {
      const from = this.M[this.cur], to = this.M[1 - this.cur];
      this.stepShader.uniforms.uM = from;
      this.renderer.render(this.stepMesh, { renderTexture: to, clear: false });
      this.cur = 1 - this.cur;
    }
    // As drawn: wall texels filled from their open neighbours (no dark fringe along walls), blended with the last.
    const u = this.dispShader.uniforms;
    u.uM = this.M[this.cur];
    u.uPrev = this.D[this.dcur];
    this.dcur = 1 - this.dcur;
    this.renderer.render(this.dispMesh, { renderTexture: this.D[this.dcur], clear: false });
    // The room layer: farPasses as many passes on its coarser grid, then drawn × how enclosed.
    if (this.encStale) this.enclose();
    const fu = this.farStepShader.uniforms;
    for (let i = 0; i < n * this.opts.farPasses; i++) {
      fu.uM = this.FG[this.fcur];
      this.renderer.render(this.farStepMesh, { renderTexture: this.FG[1 - this.fcur], clear: false });
      this.fcur = 1 - this.fcur;
    }
    this.farDispShader.uniforms.uM = this.FG[this.fcur];
    this.renderer.render(this.farDispMesh, { renderTexture: this.FD, clear: false });
    this.renderer.render(this.upsMesh, { renderTexture: this.FU, clear: false });
    return this.texture;
  }

  /**
   * Lit walls: WALLS_FRAG, then twice through the small blur. Cleared first: cells under a wall line are written
   * with alpha 0, which a blended draw would leave as they were. The emission, walls and glow settings only mark
   * it stale (`wallsStale`): the caller runs it (bounce.js spaces it out while things keep moving), or the
   * `walls` getter does when it's read stale.
   */
  litWalls() {
    this.wallsStale = false;
    if (this.splatStale) this.buildSplat();
    const empty = new PIXI.Container();
    if (!this.splatMesh) { this.renderer.render(empty, { renderTexture: this.F, clear: true }); return; }
    const u = this.splatShader.uniforms;
    u.uNear = this.N[this.ncur]; u.uSegs = this.segs; u.uEF = this.EF;
    this.world.removeChildren();
    this.world.addChild(this.splatMesh);
    this.world.scale.set(this.lineScale / this.px);
    this.world.position.set(-this.lineScale * this.rect.x / this.px, -this.lineScale * this.rect.y / this.px);
    this.renderer.render(this.world, { renderTexture: this.F, clear: true });
    this.world.removeChildren();
    this.world.scale.set(1 / this.px);
    this.world.position.set(-this.rect.x / this.px, -this.rect.y / this.px);
  }

  /** Each wall's two strips (both sides), uLen cells out and past its ends (SPLAT_*). Built when walls or the reach change. */
  buildSplat() {
    this.splatStale = false;
    if (this.splatMesh) { this.splatMesh.destroy(); this.splatGeom?.destroy(); this.splatMesh = null; this.splatGeom = null; }
    const list = this.splatWalls ?? [];
    if (!list.length) return;
    const ext = (this.splatShader.uniforms.uLen + 1) * this.px;
    const pos = [], seg = [], side = [], idx = [];
    const cx = x => (x - this.rect.x) / this.px, cy = y => (y - this.rect.y) / this.px;
    for (const { s, id } of list) {
      const dx = s.bx - s.ax, dy = s.by - s.ay, len = Math.hypot(dx, dy);
      const tx = dx / len, ty = dy / len, nx = -ty, ny = tx;
      for (const sd of [1, -1]) {
        const k = pos.length / 2, ox = nx * sd * ext, oy = ny * sd * ext, ex = tx * ext, ey = ty * ext;
        pos.push(s.ax - ex, s.ay - ey, s.bx + ex, s.by + ey, s.bx + ex + ox, s.by + ey + oy, s.ax - ex + ox, s.ay - ey + oy);
        for (let q = 0; q < 4; q++) { seg.push(cx(s.ax), cy(s.ay), cx(s.bx), cy(s.by)); side.push(sd, id); }
        idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
      }
    }
    this.splatGeom = new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array(pos), 2)
      .addAttribute("aSeg", new Float32Array(seg), 4).addAttribute("aSide", new Float32Array(side), 2)
      .addIndex(idx.length > 65535 ? new Uint32Array(idx) : new Uint16Array(idx));
    this.splatMesh = new PIXI.Mesh(this.splatGeom, this.splatShader);
    this.splatMesh.blendMode = PIXI.BLEND_MODES.ADD;
  }

  /** Lit walls as stored (RGB the glow, alpha which cells count; drawn as RGB ÷ alpha, see WALLS_GLSL); same mapping as the fill. */
  get walls() { if (this.wallsStale) this.litWalls(); return this.F; }

  /** Lit walls as they are (stale or not: nothing worked out). */
  get wallsTexture() { return this.F; }

  /** The walls texture (1 = blocks). */
  get wallMask() { return this.W; }

  /** The thin, fine wall lines (which side of a wall; drawing only) and their texel size. */
  get lines() { return this.L; }

  /** The bounce's brightness into `lum` (R = G, 8-bit): what Soft Shadows' overlay is lifted by. */
  resolve(k = 1, cap = 0.75, liftExp = 1, room = 0) {
    // The fill as shown, finely, then softened without crossing walls (0.46).
    const su = this.showShader.uniforms;
    su.uM = this.drawn; su.uFar = this.FU; su.uRoom = room; su.uNear = this.N[this.ncur]; su.uSegs = this.segs;
    this.renderer.render(this.showMesh, { renderTexture: this.FS[0], clear: false });
    const bu = this.blurShader.uniforms;
    bu.uNear = this.N[this.ncur]; bu.uSegs = this.segs; bu.uDark = this.showShader.uniforms.uDarkFine;
    bu.uT = this.FS[0]; bu.uDir[0] = this.lineTexel[0]; bu.uDir[1] = 0;
    this.renderer.render(this.blurMesh, { renderTexture: this.FS[1], clear: false });
    bu.uT = this.FS[1]; bu.uDir[0] = 0; bu.uDir[1] = this.lineTexel[1];
    this.renderer.render(this.blurMesh, { renderTexture: this.FS[0], clear: false });
    const u = this.lumShader.uniforms;
    u.uM = this.drawn; u.uK = k; u.uCap = cap; u.uLiftExp = liftExp; u.uRoom = room; u.uShown = this.FS[0]; u.uDarkFine = this.showShader.uniforms.uDarkFine;
    this.renderer.render(this.lumMesh, { renderTexture: this.lum, clear: false });
    return this.lum;
  }

  /** The fill as shown (after resolve): near + room × far, finely, softened without crossing walls. Drawn × gain. */
  get shown() { return this.FS[0]; }

  /**
   * Places walls close off (0.46): the field's cells joined wherever the way between neighbours crosses no fully
   * blocking wall. Worked out when walls change; which of them light reaches, when light changes (darkPlaces).
   */
  closedPlaces(segments) {
    const { w, h, px, rect } = this;
    const walls = segments.filter(s => (s.block ?? 1) >= 0.99).map(s => [(s.ax - rect.x) / px, (s.ay - rect.y) / px, (s.bx - rect.x) / px, (s.by - rect.y) / px]);
    // Walls by the cells their box covers (cells are 1 apart, centres at i + 0.5).
    const buckets = new Map();
    walls.forEach((q, n) => {
      const i0 = Math.max(0, Math.floor(Math.min(q[0], q[2]) - 1)), i1 = Math.min(w - 1, Math.floor(Math.max(q[0], q[2]) + 1));
      const j0 = Math.max(0, Math.floor(Math.min(q[1], q[3]) - 1)), j1 = Math.min(h - 1, Math.floor(Math.max(q[1], q[3]) + 1));
      if ((i1 - i0 + 1) * (j1 - j0 + 1) > 20000) {
        // A long slanted wall: walk along it instead of its whole box.
        const len = Math.hypot(q[2] - q[0], q[3] - q[1]), steps = Math.ceil(len * 2) + 1;
        for (let k = 0; k <= steps; k++) {
          const x = q[0] + (q[2] - q[0]) * k / steps, y = q[1] + (q[3] - q[1]) * k / steps;
          for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
            const i = Math.floor(x) + di, j = Math.floor(y) + dj;
            if (i < 0 || j < 0 || i >= w || j >= h) continue;
            const key = j * w + i; if (!buckets.has(key)) buckets.set(key, new Set()); buckets.get(key).add(n);
          }
        }
        return;
      }
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const key = j * w + i; if (!buckets.has(key)) buckets.set(key, new Set()); buckets.get(key).add(n); }
    });
    const cr = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    // Which side of the wall each end is on, a point on its line counting as the + side (0.50.4: `d1 * d2 <= 0` blocked
    // every way out of a cell whose centre lies on a wall, which cut it off as a place of its own: dark blobs by slanted
    // walls at 2.5 or 3 cells a square).
    const side = v => (v >= 0 ? 1 : -1);
    const crosses = (q, px0, py0, px1, py1) => {
      const d1 = cr(q[0], q[1], q[2], q[3], px0, py0), d2 = cr(q[0], q[1], q[2], q[3], px1, py1);
      const d3 = cr(px0, py0, px1, py1, q[0], q[1]), d4 = cr(px0, py0, px1, py1, q[2], q[3]);
      return side(d1) !== side(d2) && d3 * d4 < 0;
    };
    const blocked = (a, b) => {
      const ax = a % w + 0.5, ay = Math.floor(a / w) + 0.5, bx = b % w + 0.5, by = Math.floor(b / w) + 0.5;
      const seen = new Set([...(buckets.get(a) ?? []), ...(buckets.get(b) ?? [])]);
      for (const n of seen) if (crosses(walls[n], ax, ay, bx, by)) return true;
      return false;
    };
    // Union-find over the cells.
    const parent = new Int32Array(w * h).map((_, i) => i);
    const find = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const a = j * w + i;
      if (i + 1 < w && !blocked(a, a + 1)) { const x = find(a), y = find(a + 1); if (x !== y) parent[x] = y; }
      if (j + 1 < h && !blocked(a, a + w)) { const x = find(a), y = find(a + w); if (x !== y) parent[x] = y; }
    }
    const comp = new Int32Array(w * h), members = new Map();
    for (let a = 0; a < w * h; a++) { const r = find(a); comp[a] = r; if (!members.has(r)) members.set(r, []); members.get(r).push(a); }
    // Kept for darkPlaces: a sample point only counts for a cell if no wall stands between it and the cell's centre.
    this.places = { comp, members, walls, buckets, crosses };
    // The closed shapes the fully blocking walls make (0.50.6): a dark place is drawn as its shape, exactly, into the
    // fine dark mask (the mask grown on the GPU from the cells stepped round corners on some GPUs: dark squares
    // outside a pillar, a grey one in its core).
    try {
      // 0.50.31: walls cut where they cross or one ends on another (a "#", a wall run past a corner): those closed
      // places had no shape, and were grown on the GPU instead (dark blobs past a pillar's walls on some GPUs).
      this.placeFaces = buildWallGraph(splitAtCrossings(segments.filter(s => (s.block ?? 1) >= 0.99).map(s => ({ ax: s.ax, ay: s.ay, bx: s.bx, by: s.by })))).faces;
    } catch { this.placeFaces = []; }
    this.darkKey = null;
  }

  /**
   * Which closed places no light reaches (0.46): a place is dark unless some light's lit shape covers one of its
   * cells (the centre or a point near a corner). Dark places show no bounce at all (a pillar's core, a sealed room),
   * where the spread, a cell or two wide at its walls, leaked some in.
   */
  darkPlaces(lights) {
    if (!this.places) return;
    const { w, h, px, rect } = this, { comp, members, walls, buckets, crosses } = this.places;
    // A point near a corner of a cell a wall cuts through can lie on the wall's other side (a pillar whose walls
    // don't sit on cell lines: the light outside counted for the inside, 0.50.3). It counts only from the centre's side.
    // 0.50.7: a point on (or within a hair of) a wall counts for neither side: a lit area's edge runs along the wall,
    // and a sample there (a pillar's wall exactly 0.85 of a cell in, at Quality 5) found the light outside lit the core.
    const nearLine = (q, x, y) => {
      const dx = q[2] - q[0], dy = q[3] - q[1], L2 = dx * dx + dy * dy;
      const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - q[0]) * dx + (y - q[1]) * dy) / L2)) : 0;
      return Math.hypot(x - q[0] - t * dx, y - q[1] - t * dy) < 0.02;
    };
    const ownSide = (a, x, y) => {
      const cx = a % w + 0.5, cy = Math.floor(a / w) + 0.5;
      for (const n of buckets.get(a) ?? []) if (nearLine(walls[n], x, y) || crosses(walls[n], cx, cy, x, y)) return false;
      return true;
    };
    // Each light's paths together, even-odd (0.50.6): a hole (a finite wall's shadow) isn't lit.
    const polys = [];
    lights.forEach((l, li) => {
      const paths = [];
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const poly of l.polygons ?? []) {
        if (!(poly?.length >= 6)) continue;
        const c = new Float64Array(poly.length);
        for (let i = 0; i < poly.length; i += 2) {
          c[i] = (poly[i] - rect.x) / px; c[i + 1] = (poly[i + 1] - rect.y) / px;
          x0 = Math.min(x0, c[i]); x1 = Math.max(x1, c[i]); y0 = Math.min(y0, c[i + 1]); y1 = Math.max(y1, c[i + 1]);
        }
        paths.push(c);
      }
      if (paths.length) polys.push({ paths, x0, y0, x1, y1, li });
    });
    const inside = (p, x, y) => p.paths.reduce((k, c) => (inPoly(c, x, y) ? !k : k), false);
    const pts = [[0.5, 0.5], [0.15, 0.15], [0.85, 0.15], [0.15, 0.85], [0.85, 0.85]];
    const lit = new Set(), litBy = new Map();
    for (const [root, cells] of members) {
      // Spread out over the place (a stride), so a big lit place is found lit after a few tests.
      const n = cells.length, stride = [7919, 7927, 7933].find(p => n % p !== 0);
      search: for (let q = 0; q < n; q++) {
        const a = cells[(q * stride) % n];
        const ci = a % w, cj = Math.floor(a / w);
        for (const p of polys) {
          if (ci + 1 < p.x0 || ci > p.x1 || cj + 1 < p.y0 || cj > p.y1) continue;
          for (const [ox, oy] of pts) if (inside(p, ci + ox, cj + oy) && ownSide(a, ci + ox, cj + oy)) { lit.add(root); litBy.set(root, { light: lights[p.li]?.sourceId ?? lights[p.li]?.kind ?? p.li, at: [Math.round(rect.x + (ci + ox) * px), Math.round(rect.y + (cj + oy) * px)] }); break search; }
        }
      }
    }
    const data = new Uint8Array(w * h * 4);
    let any = false;
    for (let a = 0; a < w * h; a++) if (!lit.has(comp[a])) { data[a * 4] = 255; data[a * 4 + 3] = 255; any = true; } else data[a * 4 + 3] = 255;
    const key = any ? [...members.keys()].filter(r => !lit.has(r)).join(",") : "";
    if (key === this.darkKey) return;
    this.darkKey = key;
    this.dark?.destroy(true);
    this.dark = any ? PIXI.Texture.fromBuffer(data, w, h, { scaleMode: PIXI.SCALE_MODES.NEAREST }) : null;
    this.dispShader.uniforms.uDark = this.dark ?? PIXI.Texture.EMPTY;
    this.upsShader.uniforms.uDark = this.dark ?? PIXI.Texture.EMPTY;
    // Each dark place's own shape (0.50.6): the smallest closed shape round one of its cells, about its size.
    const faces = this.placeFaces ?? [], shapes = [];
    let faceless = false;
    // 0.50.31: only places with no shape of their own are grown on the GPU (one such place, walls crossing, made every
    // pillar's mask grow from its cells: the dark blobs outside pillars at most Qualities).
    const seed = new Uint8Array(w * h * 4);
    this.darkInfo = [];
    for (const [root, cells] of members) {
      const isLit = lit.has(root);
      let face = null;
      if (!isLit || cells.length <= 64) {
        const a = cells[0], x = rect.x + (a % w + 0.5) * px, y = rect.y + (Math.floor(a / w) + 0.5) * px;
        for (const f of faces) {
          if (x < f.minX || x > f.maxX || y < f.minY || y > f.maxY || (face && f.area >= face.area)) continue;
          if (inPoly(f.points, x, y)) face = f;
        }
        if (face && face.area > 1.5 * cells.length * px * px + 4 * px * px) face = null;
      }
      if (!isLit) {
        if (face) shapes.push(face.points);
        else { faceless = true; for (const a of cells) { seed[a * 4] = 255; seed[a * 4 + 3] = 255; } }
      }
      if (cells.length <= 64) this.darkInfo.push({ cells: cells.length, dark: !isLit, shape: face ? Math.round(face.area / (this.gridSize * this.gridSize) * 100) / 100 : null, litBy: litBy.get(root) ?? null });
    }
    if (!this.dark) { this.showShader.uniforms.uDarkFine = PIXI.Texture.EMPTY; return; }
    const drawShapes = target => {
      const gr = new PIXI.Graphics();
      gr.beginFill(0xffffff, 1);
      for (const pts of shapes) gr.drawPolygon(pts);
      gr.endFill();
      this.world.removeChildren();
      this.world.addChild(gr);
      this.world.scale.set(this.lineScale / this.px);
      this.world.position.set(-this.lineScale * this.rect.x / this.px, -this.lineScale * this.rect.y / this.px);
      this.renderer.render(this.world, { renderTexture: target, clear: !faceless });
      this.world.removeChildren();
      this.world.scale.set(1 / this.px);
      this.world.position.set(-this.rect.x / this.px, -this.rect.y / this.px);
      gr.destroy();
    };
    if (!faceless) { drawShapes(this.DF[0]); this.showShader.uniforms.uDarkFine = this.DF[0]; return; }
    // A dark place walls close off without making a shape of their own (walls crossing, not meeting): as before, seeded
    // from the cells and grown a fine cell at a time (a cell across: lineScale + 2); the shapes on top.
    this.darkSeed?.destroy(true);
    this.darkSeed = PIXI.Texture.fromBuffer(seed, w, h, { scaleMode: PIXI.SCALE_MODES.NEAREST });
    const ds = this.darkSeedShader.uniforms;
    ds.uDarkCells = this.darkSeed; ds.uNear = this.N[this.ncur]; ds.uSegs = this.segs;
    this.renderer.render(this.darkSeedMesh, { renderTexture: this.DF[0], clear: true });
    const dg = this.darkGrowShader.uniforms;
    dg.uNear = this.N[this.ncur]; dg.uSegs = this.segs; dg.uDarkCells = this.darkSeed;
    let cur = 0;
    for (let i = 0; i < this.lineScale + 2; i++) {
      dg.uT = this.DF[cur];
      this.renderer.render(this.darkGrowMesh, { renderTexture: this.DF[1 - cur], clear: true });
      cur = 1 - cur;
    }
    if (shapes.length) drawShapes(this.DF[cur]);
    this.showShader.uniforms.uDarkFine = this.DF[cur];
  }

  /** Where light lands (E): drawing reads it to put lit walls mostly on the shade. */
  get emission() { return this.E; }

  /** EF softened (0.48): across then down, a 7-tap blur that never crosses a wall (BLUR_FRAG). */
  softEmission() {
    if (!this.ES) return;
    const bu = this.blurShader.uniforms;
    bu.uNear = this.N[this.ncur]; bu.uSegs = this.segs; bu.uDark = PIXI.Texture.EMPTY;
    // Taps a fine cell and a half apart: about as wide as a shadow's soft edge a few squares from its wall.
    bu.uT = this.EF; bu.uDir[0] = 1.5 * this.lineTexel[0]; bu.uDir[1] = 0;
    this.renderer.render(this.blurMesh, { renderTexture: this.ES[1], clear: true });
    bu.uT = this.ES[1]; bu.uDir[0] = 0; bu.uDir[1] = 1.5 * this.lineTexel[1];
    this.renderer.render(this.blurMesh, { renderTexture: this.ES[0], clear: true });
    this.wallsStale = true;
  }

  /** The overlay's lift as a mesh in world coordinates (after resolve): drawn per pixel of whatever it's drawn into. */
  get liftDisplay() { return this.liftMesh; }

  /** Where light lands, as fine as the wall lines, softened (0.45: the lit walls' foot light; 0.47: drawing too; 0.48: softened). */
  get emissionFine() { return this.ES[0]; }

  /** The fill (world mapping: this.rect, w × h texels). */
  get texture() { return this.M[this.cur]; }

  /** The fill as drawn (after the last step: wall texels filled in; see DISP_FRAG). */
  get drawn() { return this.D[this.dcur]; }

  destroy() {
    for (const t of [this.E, this.F, this.F2, this.W, this.L, ...this.M, ...this.D, this.lum, this.FE, this.FW, this.FC, ...this.FG, this.FD, this.FU, ...this.N]) t.destroy(true);
    if (this.segs !== PIXI.Texture.EMPTY) this.segs.destroy(true);
    this.jumpMesh.destroy(); this.nearQuad.destroy(); this.EF.destroy(true); this.FS.forEach(t => t.destroy(true)); this.DF.forEach(t => t.destroy(true)); this.dark?.destroy(true); this.darkSeed?.destroy(true); this.darkSeedMesh.destroy(); this.darkGrowMesh.destroy();
    this.showMesh.destroy(); this.blurMesh.destroy(); this.ES.forEach(t => t.destroy(true)); this.liftMesh.destroy(); this.liftQuad.destroy();
    if (this.splatMesh) { this.splatMesh.destroy(); this.splatGeom?.destroy(); }
    for (const m of [this.softMesh, this.stepMesh, this.wallsMesh, this.dispMesh, this.lumMesh, this.copyMesh, this.encMesh, this.farStepMesh, this.farDispMesh, this.upsMesh]) m.destroy();
    this.quad.destroy(); this.farQuad.destroy(); this.farUnit.destroy(); this.lumQuad.destroy();
  }
}
