/**
 * Projected animations: Foundry's light animations (Torch, Pulse, Wave, Fog,
 * ...) draw in the light's own square (vUvs: 0.5, 0.5 is the light, ±0.5 its
 * radius). Penumbra's spotlights and directional lights have squares that
 * don't match what they light: a spotlight's is centred below the lamp while
 * its pool is off to one side, a directional light's spans the whole scene.
 * So for those two, while the light has an animation, the animation is fed a
 * projected position instead:
 * - spotlight: its pool (the oval where the cone meets the floor) maps to the
 *   animation's whole disc, aligned with the beam: a pulse ripples out from
 *   the middle of the pool, and the pattern grows, stretches and moves with
 *   the pool as the lamp rises, tilts or turns (a slide projector);
 * - directional light: a disc of PATTERN_SQUARES grid squares round the
 *   light's arrow, turned with the light's direction (the pattern's size on
 *   the floor stays the same, whatever the scene's size).
 *
 * How: in Foundry's own fragment source every use of vUvs is renamed to pnUvs,
 * a global set at the start of main() from vUvs by an affine map (uniforms
 * pnProjA, pnProjB; pnProjOn 0 = no change). The projection is first in
 * PATCH_ORDER (host/shader-patch.js), so Penumbra's other patches (the spot's
 * cone, Soft Shadows' mask, the gobo) go in after it and read the real vUvs.
 */

/** Grid squares from a directional light's arrow to the edge of its animation's disc. */
export const PATTERN_SQUARES = 8;

import { registerPatch, layerShaders } from "../host/shader-patch.js";
import { setGoboUniforms } from "./gobo/glsl.js";

registerPatch({
  id: "projection",
  uniforms: () => ({ pnProjOn: 0, pnProjA: new Float32Array([1, 0, 0, 1]), pnProjB: new Float32Array([0, 0]) }),
  transform(src, { declEnd }) {
    let rest = src.slice(declEnd).replace(/\bvUvs\b/g, "pnUvs");
    const open = rest.indexOf("{", rest.search(/void\s+main\s*\(\s*(?:void)?\s*\)\s*\{/)) + 1;
    rest = `${rest.slice(0, open)}\n  pnUvs = pnProjOn > 0.5 ? vec2(dot(pnProjA.xy, vUvs), dot(pnProjA.zw, vUvs)) + pnProjB : vUvs;${rest.slice(open)}`;
    return `${src.slice(0, declEnd)}
uniform float pnProjOn;
uniform vec4 pnProjA;
uniform vec2 pnProjB;
vec2 pnUvs;
${rest}`;
  }
});


/**
 * The affine map from a light's square (centre x, y, radius r: vUvs) to a
 * frame's disc (centre cx, cy; unit axis ux, uy; half extents a along it, b
 * across): { pnProjA: [row0, row1], pnProjB }.
 */
export function projMap({ x, y, r }, { cx, cy, ux, uy, a, b }) {
  const vx = -uy, vy = ux;
  const x0 = x - r - cx, y0 = y - r - cy;
  return {
    pnProjA: new Float32Array([r * ux / a, r * uy / a, r * vx / b, r * vy / b]),
    pnProjB: new Float32Array([0.5 + 0.5 * (ux * x0 + uy * y0) / a, 0.5 + 0.5 * (vx * x0 + vy * y0) / b])
  };
}

/** A spotlight's pool as a frame: its oval's middle, the beam's direction on the floor, its half length and width. */
export function poolFrame(pts, lx, ly, tx, ty) {
  let ux = tx - lx, uy = ty - ly;
  const L = Math.hypot(ux, uy);
  if (L > 1e-6) { ux /= L; uy /= L; } else { ux = 1; uy = 0; }
  const vx = -uy, vy = ux;
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const [px, py] of pts) {
    const u = px * ux + py * uy, v = px * vx + py * vy;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  if (!Number.isFinite(u0)) return null;
  const um = (u0 + u1) / 2, vm = (v0 + v1) / 2;
  return { cx: um * ux + vm * vx, cy: um * uy + vm * vy, ux, uy, a: Math.max(1, (u1 - u0) / 2), b: Math.max(1, (v1 - v0) / 2) };
}

/** Is an animation set on this source? */
export const isAnimated = src => !!(src?.data?.animation?.type ?? src?.animation?.type);

/** Push projection values into `shaders` (default: every layer shader of the source). Off: identity. */
export function applyProjection(src, values, shaders = layerShaders(src)) {
  const v = values ?? { pnProjOn: 0 };
  for (const shader of shaders) {
    const u = shader?.uniforms;
    if (!u || !("pnProjOn" in u)) continue;
    u.pnProjOn = v.pnProjOn ?? 0;
    if (v.pnProjA) { if (u.pnProjA instanceof Float32Array) u.pnProjA.set(v.pnProjA); else u.pnProjA = new Float32Array(v.pnProjA); }
    if (v.pnProjB) { if (u.pnProjB instanceof Float32Array) u.pnProjB.set(v.pnProjB); else u.pnProjB = new Float32Array(v.pnProjB); }
    setGoboUniforms(u, v);
  }
}
