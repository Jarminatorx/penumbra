// The one texel layout a shade may have: premultiplied, rgb = what passes × a, a = 1 − solid / 2, solid being the share stopped as by a wall.
export const SHADE_FORMAT = "penumbra-mural-v1";

const GLOW_CAP = 4, GLOW_FLOOR = 0.15;

// The Lighting Multiplier shows a dim light far below its Brightness, which leaves coloured glass duller than its picture.
// appears is how bright the light shows, 0 to 1; the cap and floor bound the gain for very dim lights.
export const glowGain = (appears, glow) => Math.min(GLOW_CAP, Math.max(0, glow) / Math.max(GLOW_FLOOR, appears));

const shadeGlsl = tex => `
uniform sampler2D pnShade;
uniform vec4 pnShadeRect;     // in this light's vUvs: offset xy, size zw
uniform float pnShadeOn;
uniform float pnShadeGain;    // glowGain: raises the coloured part of what passes and leaves grey as it is
uniform float pnShadeLevel;   // how much of the shade this layer shows
uniform float pnShadeFloorOn; // 1 in the illumination layer
uniform vec3 pnShadeFloor;    // the scene's darkness colour
vec3 pnShadeAt(vec2 uv) {
  if (pnShadeOn < 0.5) return vec3(1.0);
  vec2 q = (uv - pnShadeRect.xy) / pnShadeRect.zw;
  if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) return vec3(1.0);
  vec4 m = ${tex}(pnShade, q);
  vec3 t = m.a > 1e-4 ? clamp(m.rgb / m.a, 0.0, 1.0) : vec3(0.0);
  float hi = max(t.r, max(t.g, t.b)), lo = min(t.r, min(t.g, t.b));
  t *= 1.0 + (pnShadeGain - 1.0) * (hi > 1e-4 ? 1.0 - lo / hi : 0.0);
  return mix(vec3(1.0), t, pnShadeLevel);
}
`;

const takeAway = out => `{ ${out}.rgb = min(${out}.rgb * pnT, vec3(1.0)); ${out}.a *= min(1.0, max(pnT.r, max(pnT.g, pnT.b))); }`;
const towardsFloor = out => `${out}.rgb = min(mix(pnShadeFloor * ${out}.a, ${out}.rgb, pnT), vec3(${out}.a));`;

// The brightest of light and darkness wins in the illumination layer, so scaling its light towards black creases it where the two meet:
// it scales towards the darkness. Beside the shadow mask, which takes light away, the darkness colour would lie grey over the dark.
// A companion or an overexposure draw holds the light's own share alone, with no darkness in it.
function leave({ out, body }) {
  if (body.includes("penumbraVisibility(")) return `  { vec3 pnT = pnShadeAt(vUvs); ${takeAway(out)} }`;
  const whole = body.includes("penumbraMix(") ? " && penumbraAdd <= 0.0 && penumbraExpo <= 0.0" : "";
  return `  { vec3 pnT = pnShadeAt(vUvs);
    if (pnShadeFloorOn > 0.5${whole}) ${towardsFloor(out)}
    else ${takeAway(out)} }`;
}

export const SHADE_PATCH = { id: "shade", declare: ({ tex }) => shadeGlsl(tex), leave };
