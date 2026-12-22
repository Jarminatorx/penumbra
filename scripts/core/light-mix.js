const MIX = /mix\(\s*computedBackgroundColor\s*,\s*finalColor\s*,\s*depth\s*\)/;

const MIX_GLSL = `
uniform float penumbraAdd;   // 0: as core; > 0: drawn as the light's companion, its share × this
uniform float penumbraLevelCut; // the light's part above the darkness × (1 − this) (Brightness on its curve; 0 = core)
uniform float penumbraExpo;  // > 0: drawn into the overexposure's sum (exposure.js): its shape × this, in every channel
vec3 penumbraMix(vec3 bg, vec3 c, float d) {
  if (penumbraExpo > 0.0) return vec3(clamp(d * max(c.r, max(c.g, c.b)), 0.0, 1.0) * penumbraExpo);
  vec3 m = bg + (mix(bg, c, d) - bg) * (1.0 - penumbraLevelCut);
  if (penumbraAdd <= 0.0) return m;
  return clamp(max(m - bg, vec3(0.0)) / max(vec3(1.0) - bg, vec3(1e-3)), 0.0, 1.0) * penumbraAdd;
}
`;

// Core's mix of a light over the background becomes penumbraMix, which carries the Brightness curve, the companion draw
// that adds lights up, and the overexposure sum. A shader without that mix (coloration, background) takes the tint cut alone.
export const BLEND_PATCH = {
  id: "blend",
  declare: ({ body }) => `uniform float penumbraTintCut;${MIX.test(body) ? MIX_GLSL : ""}`,
  rewrite: body => body.replace(new RegExp(MIX, "g"), "penumbraMix(computedBackgroundColor, finalColor, depth)"),
  // The alpha carries the level into the overexposure's sum; later patches scale it with the colour.
  leave: ({ out, body }) => `  ${out}.rgb *= 1.0 - penumbraTintCut;${MIX.test(body) ? `\n  if (penumbraExpo > 0.0) ${out}.a = ${out}.r;` : ""}`
};
