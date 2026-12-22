import { previewedSetting } from "../settings/values.js";
import { layerShaders } from "./shader-patch.js";

// 0 as core … 1 eased; the settings window's unsaved value first.
export function lightBlend() {
  const v = Number(previewedSetting("general.lightBlend"));
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

// A light's level from its Brightness v and the Lighting Multiplier L: 1 shows the map at its own colours, above 1 overexposes it.
// Up to 0.5: v^p, with 0.5 giving L. Above 0.5: one stop per 0.25 of Brightness, L × 4^(2v − 1).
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

// Core scales a light by min(1, 2v); this factor turns that into min(1, lightLevel(v)).
export function brightnessScale(v) {
  v = Number(v);
  if (!Number.isFinite(v)) v = 0.5;
  if (!(v > 0)) return 0;
  return Math.min(1, Math.max(0, Math.min(1, lightLevel(v)) / Math.min(1, 2 * Math.min(1, v))));
}

// How bright a light shows, 0–1: core's min(1, 2v) on Penumbra's curve.
export function lightAppears(v) {
  v = Number(v);
  if (!Number.isFinite(v)) v = 0.5;
  if (!(v > 0)) return 0;
  return Math.min(1, Math.max(0, Math.min(1, 2 * v) * brightnessScale(v)));
}

// How much of an image filter shows in a light's background layer, 0–1: full from Brightness 0.5 up, nothing at 0.
// That layer draws the map itself, so an unfaded image colours the map with no light to filter.
export function filterLevel(v) {
  const at = lightAppears(0.5);
  return at > 1e-3 ? Math.min(1, lightAppears(v) / at) : 1;
}

function isBackgroundShader(src, shader) {
  const bg = src?.layers?.background;
  if (bg && (bg.shader === shader || bg.mesh?.shader === shader)) return true;
  if (bg && (bg.shader || bg.mesh?.shader)) return false;
  return /background/i.test(shader?.constructor?.name ?? "");
}

// A light's Brightness (core's Luminosity); 0.5 when neither its source nor its document says.
export function luminosityOf(source) {
  const doc = source?.object?.document ?? source?.document;
  const v = source?.data?.luminosity ?? doc?.config?.luminosity ?? doc?.light?.luminosity ?? source?.config?.luminosity;
  return v ?? 0.5;
}

// pnGoboCut: 1 for the background's shader, 0 for the others.
export function applyFilterLevel(src, shaders) {
  if (!src) return;
  const list = shaders ?? layerShaders(src);
  for (const sh of list) {
    const u = sh?.uniforms;
    if (!u || !("pnGoboCut" in u)) continue;
    // The background layer never takes the gobo: there it paints over the scene and other lights. The light's own layers carry it.
    u.pnGoboCut = isBackgroundShader(src, sh) ? 1 : 0;
  }
}
