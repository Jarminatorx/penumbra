import { previewedSetting } from "./settings.js";

/** How much lights add up (general.lightBlend, the settings window's unsaved value first): 0 core … 1 eased. */
export function lightBlend() {
  const v = Number(previewedSetting("general.lightBlend"));
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

/**
 * A light's level (0.50.32), from its Brightness (Luminosity) v and Lighting Multiplier (general.brightnessAt = L):
 * how much light it gives, where 1 shows the map at its own colours and above 1 overexposes it (exposure.js).
 * Up to 0.5 as before: v^p, with 0.5 giving L (L 1: core's 2v). Above 0.5 one stop (×2) per 0.25 of Brightness:
 * L × 4^(2v − 1), so Brightness 1 gives 4 × L (Multiplier 0.5: 2, twice the map's colours; 0.25: the map itself).
 */
export function lightLevel(v) {
  let L = Number(previewedSetting("general.brightnessAt"));
  if (!(L > 0)) L = 1;
  L = Math.min(1, L);
  v = Number(v);
  if (!Number.isFinite(v)) v = 0.5;
  v = Math.min(1, v);
  if (!(v > 0)) return 0;
  if (v <= 0.5) return L >= 1 ? 2 * v : Math.pow(v, Math.log(L) / Math.log(0.5));
  return L * Math.pow(4, 2 * v - 1);
}

/**
 * A light's brightness on the curve (0.50; 0.50.32 from lightLevel): the share of its light above the darkness it
 * shows, × this. Core gives min(1, 2v); this makes it min(1, lightLevel(v)). Never past 1 (what's past full is
 * Penumbra's overexposure, exposure.js).
 */
export function brightnessScale(v) {
  v = Number(v);
  if (!Number.isFinite(v)) v = 0.5;
  if (!(v > 0)) return 0;
  return Math.min(1, Math.max(0, Math.min(1, lightLevel(v)) / Math.min(1, 2 * Math.min(1, v))));
}

/**
 * How bright a light shows (0.50.2), 0–1: core's min(1, 2v) for Brightness v, on Penumbra's curve
 * (brightnessScale). Brightness 0 shows nothing; 0.5 shows the Brightness at 0.5 setting; 1 is full. (Wall Murals'
 * glass glow reads it through the API.)
 */
export function lightAppears(v) {
  v = Number(v);
  if (!Number.isFinite(v)) v = 0.5;
  if (!(v > 0)) return 0;
  return Math.min(1, Math.max(0, Math.min(1, 2 * v) * brightnessScale(v)));
}

/**
 * How much of an image filter (a gobo; Wall Murals' glass, through api.filterLevel) shows in a light's background
 * layer (0.50.13), 0–1. That layer draws the map itself under the light, so an image multiplied into it coloured the
 * map even at Brightness 0, with no light to filter. It follows how bright the light shows (lightAppears), full from
 * Brightness 0.5 up (so gobos look as before at 0.5 and above), fading to nothing at 0. The illumination and
 * coloration layers keep the full image: they already fade with Brightness.
 */
export function filterLevel(v) {
  const at = lightAppears(0.5);
  return at > 1e-3 ? Math.min(1, lightAppears(v) / at) : 1;
}

/** Is this shader the background layer of a light source? */
function isBackgroundShader(src, shader) {
  const bg = src?.layers?.background;
  if (bg && (bg.shader === shader || bg.mesh?.shader === shader)) return true;
  if (bg && (bg.shader || bg.mesh?.shader)) return false;
  return /background/i.test(shader?.constructor?.name ?? "");
}

/** A light's Brightness (core's Luminosity): from its source's data, else its document; 0.5 when neither says. */
export function luminosityOf(source) {
  const doc = source?.object?.document ?? source?.document;
  const v = source?.data?.luminosity ?? doc?.config?.luminosity ?? doc?.light?.luminosity ?? source?.config?.luminosity;
  return v ?? 0.5;
}

/** Write pnGoboCut into a source's layer shaders (or just `shaders`): the background's by its Brightness (1 − level), others 0. */
export function applyFilterLevel(src, shaders) {
  if (!src) return;
  const level = filterLevel(luminosityOf(src));
  const list = shaders ?? Object.values(src.layers ?? {}).map(l => l?.shader ?? l?.mesh?.shader);
  for (const sh of list) {
    const u = sh?.uniforms;
    if (!u || !("pnGoboCut" in u)) continue;
    // 0.50.31: the background layer never takes the gobo (it painted the image over the scene, other lights
    // included: dark parts of the image darkened them, its colours laid on top). The light's own layers carry it,
    // so a gobo is light: it blends with other lights (Lights add up, Lighting Multiplier) and its dark parts only
    // take away this light. `level` kept for readers (api.filterLevel).
    void level;
    u.pnGoboCut = isBackgroundShader(src, sh) ? 1 : 0;
  }
}
