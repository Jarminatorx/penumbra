/**
 * Penumbra – Bounce, Simple method (0.51.0): each light gives an even lift to
 * every area it reaches, nothing else.
 *
 * - Areas: the scene cut apart at every wall that stops light or movement and
 *   at every doorway (open or shut), by one Clipper difference. No sightline
 *   sweeps, so no wedges behind pillars; worked out again only when walls
 *   change.
 * - A directional light: every area it lands in gets one flat lift, more the
 *   more of the area it lands on (lit share ^ SIMPLE.exp).
 * - A lamp, spotlight or token light: the same, only within its range (the
 *   area cut to its circle), fading out over its outer half.
 * - Lift = Strength × Brightness × SIMPLE.gain × share ^ exp, capped; in the
 *   light's colour (its gobo's mean colour too).
 * Drawn as one mesh in Foundry's illumination layer, blended like a light
 * (brightest wins; Lights add up adds it). Drawing only: it doesn't count as
 * light for the game's rules.
 *
 * Pure geometry here (tested in node); bounce.js finds the lights and draws.
 */

import * as geo from "./bounce-geometry.js";

export const SIMPLE = {
  gain: 0.5,        // lift at Strength 1, Brightness 0.5, an area fully lit
  exp: 0.5,         // lit share's curve: a room lit through one small window still gets some
  cap: 0.6,         // the most one light may lift (a share of full light)
  fadeFrom: 0.5,    // lamps: full lift out to this share of their range, nothing at its edge
  cutWidth: 1.5,    // px: how wide walls cut
  extend: 2,        // px: walls cut a little past their ends (closes joints)
  minShare: 0.002,  // less of an area lit than this: no lift
  circleSides: 48
};

const bboxOf = flat => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < flat.length; i += 2) {
    x0 = Math.min(x0, flat[i]); x1 = Math.max(x1, flat[i]); y0 = Math.min(y0, flat[i + 1]); y1 = Math.max(y1, flat[i + 1]);
  }
  return [x0, y0, x1, y1];
};
const overlaps = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

/**
 * The areas: the scene rect cut apart at the walls (segments {ax, ay, bx, by}).
 * Each { outer, holes, area, bbox, polys } (polys: outer and holes, even-odd).
 */
export function simpleAreas({ rect, walls, Clipper }) {
  const box = [rect.x, rect.y, rect.x + rect.width, rect.y, rect.x + rect.width, rect.y + rect.height, rect.x, rect.y + rect.height];
  const cuts = geo.wallCuts(walls ?? [], SIMPLE.cutWidth, SIMPLE.extend);
  const out = cuts.length ? geo.clip("difference", [box], cuts, Clipper, { clipFill: "nonzero" }) : [box];
  return geo.pieces(out).filter(p => p.area > 1).map(p => ({ ...p, bbox: bboxOf(p.outer), polys: [p.outer, ...p.holes] }));
}

/** Which area holds a point (or null). */
function areaAt(areas, x, y) {
  for (const a of areas) {
    if (x < a.bbox[0] || x > a.bbox[2] || y < a.bbox[1] || y > a.bbox[3]) continue;
    if (geo.pointInPolygons(a.polys, x, y)) return a;
  }
  return null;
}

/** A circle as a flat polygon. */
export function circlePoly(cx, cy, r, n = SIMPLE.circleSides) {
  const out = [];
  for (let i = 0; i < n; i++) { const t = (i / n) * Math.PI * 2; out.push(cx + Math.cos(t) * r, cy + Math.sin(t) * r); }
  return out;
}

/**
 * One light's lifts: where it lands (lit: polygons with holes, even-odd), cut
 * at the walls, each piece credited to the area holding it. Returns
 * [{ polys, share, area }]: the polygons to lift (a whole area, or the area
 * within the light's range for `circle` {x, y, r}) and how much of them it lit.
 */
export function simplePlan({ areas, lit, walls, Clipper, circle = null }) {
  if (!areas?.length || !lit?.length) return [];
  const litBox = bboxOf(lit.flat());
  // Cut where it lands at the walls (only those near it): each piece lies in one area.
  const near = walls.filter(s => overlaps(litBox, [Math.min(s.ax, s.bx), Math.min(s.ay, s.by), Math.max(s.ax, s.bx), Math.max(s.ay, s.by)]));
  const cut = near.length ? geo.clip("difference", lit, geo.wallCuts(near, SIMPLE.cutWidth, SIMPLE.extend), Clipper, { clipFill: "nonzero" }) : lit;
  const litIn = new Map();
  for (const p of geo.pieces(cut)) {
    if (!(p.area > 1)) continue;
    const q = geo.interiorPoint(p.outer, p.holes);
    const a = areaAt(areas, q.x, q.y);
    if (a) litIn.set(a, (litIn.get(a) ?? 0) + p.area);
  }
  const out = [];
  for (const [a, litArea] of litIn) {
    let polys = a.polys, total = a.area;
    if (circle) {
      polys = geo.clip("intersection", a.polys, [circlePoly(circle.x, circle.y, circle.r)], Clipper);
      total = geo.polysArea(polys);
      if (!(total > 1)) continue;
    }
    const share = Math.min(1, litArea / total);
    if (share < SIMPLE.minShare) continue;
    out.push({ polys, share, area: a });
  }
  return out;
}

/** The lift for a lit share at a light's Strength and Brightness gain. */
export function simpleLift(share, strength, gain) {
  return Math.min(SIMPLE.cap, Math.max(0, strength * gain * SIMPLE.gain * Math.pow(Math.max(0, share), SIMPLE.exp)));
}

/**
 * Triangles for the mesh: entries [{ polys, lift, tint: [r, g, b], fade: [x, y, r] (r 0: none) }] →
 * { position, tint, lift, fade, index } typed arrays. triangulate: earcut(flat, holeIndices).
 */
export function simpleBuffers(entries, triangulate) {
  const pos = [], tint = [], lift = [], fade = [], index = [];
  for (const e of entries) {
    for (const piece of geo.pieces(e.polys)) {
      const flat = [...piece.outer], holes = [];
      for (const h of piece.holes) { holes.push(flat.length / 2); flat.push(...h); }
      const tri = triangulate(flat, holes.length ? holes : null);
      if (!tri?.length) continue;
      const base = pos.length / 2;
      for (let i = 0; i < flat.length; i += 2) {
        pos.push(flat[i], flat[i + 1]);
        tint.push(...e.tint);
        lift.push(e.lift);
        fade.push(...(e.fade ?? [0, 0, 0]));
      }
      for (const t of tri) index.push(base + t);
    }
  }
  const big = pos.length / 2 > 65535;
  return {
    position: new Float32Array(pos), tint: new Float32Array(tint), lift: new Float32Array(lift), fade: new Float32Array(fade),
    index: big ? new Uint32Array(index) : new Uint16Array(index)
  };
}

export const SIMPLE_VERT = `
precision highp float;
attribute vec2 aVertexPosition;
attribute vec3 aTint;
attribute float aLift;
attribute vec3 aFade;
uniform mat3 projectionMatrix;
uniform mat3 translationMatrix;
varying vec2 vWorld;
varying vec3 vTint;
varying float vLift;
varying vec3 vFade;
void main() {
  vWorld = aVertexPosition; vTint = aTint; vLift = aLift; vFade = aFade;
  gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0);
}`;

export const SIMPLE_FRAG = `
precision highp float;
varying vec2 vWorld;
varying vec3 vTint;
varying float vLift;
varying vec3 vFade;
uniform vec3 uDark;
uniform vec3 uBright;
uniform float uAdd;        // lights adding up: drawn again as the companion, its share x this
uniform float uFadeFrom;
void main() {
  float b = vLift;
  if (vFade.z > 0.0) b *= 1.0 - smoothstep(uFadeFrom, 1.0, distance(vWorld, vFade.xy) / vFade.z);
  vec3 c = mix(uDark, uBright * vTint, b);
  if (uAdd > 0.0) c = clamp(max(c - uDark, vec3(0.0)) / max(vec3(1.0) - uDark, vec3(1e-3)), 0.0, 1.0) * uAdd;
  gl_FragColor = vec4(max(c, vec3(0.0)), 1.0);
}`;

/**
 * Seeing (0.51.1): the same triangles drawn into Foundry's vision (its `vision.light`, brightest wins, under the
 * sight mask so walls still hide): a lifted area counts as lit for what players see and explore, fully from a
 * lift of 1/8 up, fading out with a lamp's lift. Only lights with Dim light on.
 */
export const SIMPLE_SEE_FRAG = `
precision highp float;
varying vec2 vWorld;
varying vec3 vTint;
varying float vLift;
varying vec3 vFade;
uniform float uFadeFrom;
void main() {
  float b = vLift;
  if (vFade.z > 0.0) b *= 1.0 - smoothstep(uFadeFrom, 1.0, distance(vWorld, vFade.xy) / vFade.z);
  gl_FragColor = vec4(clamp(b * 8.0, 0.0, 1.0), 0.0, 0.0, 1.0);
}`;
