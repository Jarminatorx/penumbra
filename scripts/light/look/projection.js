// Grid squares from a directional light's arrow to the edge of its animation's disc.
export const PATTERN_SQUARES = 8;

import { registerPatch, layerShaders } from "../../host/render/shader-patch.js";

// Foundry's animations draw in the light's own square, which a spotlight's pool and a directional light's scene don't match.
// Every vUvs becomes pnUvs, an affine map of it; the patch is first in PATCH_ORDER, so later patches read the real vUvs.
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

export const isAnimated = src => !!(src?.data?.animation?.type ?? src?.animation?.type);

// Defaults to every layer shader of the source; null values switch the projection off.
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
