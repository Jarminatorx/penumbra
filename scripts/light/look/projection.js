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
 * PATCH_ORDER (host/render/shader-patch.js), so Penumbra's other patches (the spot's
 * cone, Soft Shadows' mask, the gobo) go in after it and read the real vUvs.
 */

/** Grid squares from a directional light's arrow to the edge of its animation's disc. */
export const PATTERN_SQUARES = 8;

import { registerPatch, layerShaders } from "../../host/render/shader-patch.js";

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
  }
}
