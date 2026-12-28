import { SLOPE_SHARE } from "../light-mix.js";

// A Shadow Tint shows in the light's shadows alone, so it is held under the light's own light at each point: what the
// light's shader draws there, as a share of the way from the dark to full brightness. An entry carries it as
//   fade: [x, y, radius (0: no circle), where the light's edge starts to fade]
//   own:  [Bright radius ÷ the light's, attenuation as the shader has it, the Dim level, what the dark takes off]
//   cap:  minus the light's level, which marks the entry as a tint (a bounce's cap is above 0)

const clamp01 = v => Math.min(1, Math.max(0, v));
const smooth = (a, b, v) => { const t = clamp01((v - a) / Math.max(b - a, 1e-4)); return t * t * (3 - 2 * t); };

/** Foundry's Attenuation, as its light shaders use it. */
export const shaderAttenuation = v => (1 - Math.cos(Math.PI * Math.pow(clamp01(Number(v) || 0), 1.5))) / 2;

/** Full light on every side of a doorway: a glow is far below the light it comes from. */
export const NO_LIMIT = { own: [1, 0, 1, 0], cap: -1 };

/**
 * scale: Foundry's own dimming below Brightness 0.5, which darkens the lit floor whole; level: Penumbra's Brightness
 * curve on top of it, which leaves the dark as it is; dark: the scene's darkness colour, 0 to 1.
 */
export function lightLimit({ ratio, attenuation, dim, scale, level, dark }) {
  const d = Math.min(0.99, clamp01(dark));
  return { own: [clamp01(ratio), attenuation, dim, level * (1 - scale) * d / (1 - d)], cap: -Math.max(1e-4, scale * level) };
}

/** What a beam at `strength` (0 to 1) leaves of that limit, as a share of it: the beam darkens the lit floor whole, as `scale` does. */
export function beamShare(strength, { scale, dark, z = 1 }) {
  const d = Math.min(0.99, clamp01(dark)), shown = k => Math.max(0, k * z - (1 - k) * d / (1 - d)), full = shown(scale);
  return full > 0 ? shown(scale * strength) / full : 0;
}

/** Each cell's lowest value among itself and its neighbours: blended between cells, the result stays under the original. */
export function lowestNearby(values, w, h) {
  const out = new Float32Array(values.length);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    let low = 1;
    for (let y = Math.max(0, j - 1); y <= Math.min(h - 1, j + 1); y++) for (let x = Math.max(0, i - 1); x <= Math.min(w - 1, i + 1); x++) low = Math.min(low, values[y * w + x]);
    out[j * w + i] = low;
  }
  return out;
}

// The light's step from Bright to Dim at `d`, a share of its radius: Foundry's switchColor with core/light-mix.js's slope.
function zoneAt([ratio, att, dim], d) {
  const sw = smooth(ratio * (0.99 - 0.7 * att), Math.min(1, Math.max(1e-4, ratio * (1.01 + 0.7 * att))), d);
  const from = ratio * (1 - 0.7 * att), to = Math.max(1 - 0.5 * att, Math.min(1, ratio * (1 + 0.7 * att)));
  const slope = clamp01((d - from) / Math.max(to - from, 1e-3)), share = SLOPE_SHARE * Math.min(1, 4 * ratio);
  return 1 + (dim - 1) * (sw + (slope - sw) * share);
}

/** A tint's lift at a point before its fade: its own, or the light's where that is less. */
export function heldTint(entry, x, y) {
  const [fx, fy, r] = entry.fade, d = r > 0 ? Math.hypot(x - fx, y - fy) / r : 0;
  return Math.min(entry.lift, Math.max(0, -entry.cap * zoneAt(entry.own, d) - entry.own[3]));
}

export const HELD_TINT_GLSL = `
float tintLimit() {
  float d = vFade.z > 0.0 ? distance(vWorld, vFade.xy) / vFade.z : 0.0, ratio = vOwn.x, att = vOwn.y;
  float a = ratio * (0.99 - 0.7 * att), b = max(clamp(ratio * (1.01 + 0.7 * att), 0.0001, 1.0), a + 1e-4);
  float from = ratio * (1.0 - 0.7 * att), to = max(1.0 - 0.5 * att, min(1.0, ratio * (1.0 + 0.7 * att)));
  float slope = clamp((d - from) / max(to - from, 1e-3), 0.0, 1.0);
  float zone = mix(1.0, vOwn.z, mix(smoothstep(a, b, d), slope, ${SLOPE_SHARE.toFixed(3)} * min(1.0, 4.0 * ratio)));
  return max(0.0, -vCap * zone - vOwn.w);
}
`;
