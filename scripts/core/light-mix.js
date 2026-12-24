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

// Core steps from the Bright colour to the Dim one round the Bright radius, then holds the Dim one until the light fades
// out. The eye reads the start of that level part as a dark ring, so a share of the step is spread out to the fade.
export const SLOPE_SHARE = 0.55;
const SWITCH = /\bswitchColor\s*\(/;
// A light with a tiny Bright circle takes less, and one with none keeps core's shape.
const SWITCH_GLSL = `
vec3 penumbraSwitch(vec3 inner, vec3 outer, float d) {
  float from = ratio * (1.0 - 0.7 * attenuation), to = max(1.0 - 0.5 * attenuation, min(1.0, ratio * (1.0 + 0.7 * attenuation)));
  float t = clamp((d - from) / max(to - from, 1e-3), 0.0, 1.0);
  return mix(switchColor(inner, outer, d), mix(inner, outer, t), ${SLOPE_SHARE.toFixed(3)} * min(1.0, 4.0 * ratio));
}
`;

const slopes = body => MIX.test(body) && SWITCH.test(body);

// Core's mix of a light over the background becomes penumbraMix, which carries the Brightness curve, the companion draw
// that adds lights up, and the overexposure sum. A shader without that mix (coloration, background) takes the tint cut alone.
export const BLEND_PATCH = {
  id: "blend",
  declare: ({ body }) => `uniform float penumbraTintCut;${MIX.test(body) ? MIX_GLSL : ""}${slopes(body) ? SWITCH_GLSL : ""}`,
  rewrite: body => (slopes(body) ? body.replace(new RegExp(SWITCH, "g"), "penumbraSwitch(") : body).replace(new RegExp(MIX, "g"), "penumbraMix(computedBackgroundColor, finalColor, depth)"),
  // The alpha carries the level into the overexposure's sum; later patches scale it with the colour.
  leave: ({ out, body }) => `  ${out}.rgb *= 1.0 - penumbraTintCut;${MIX.test(body) ? `\n  if (penumbraExpo > 0.0) ${out}.a = ${out}.r;` : ""}`
};
