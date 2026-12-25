import { FLAGS } from "../../core/flag-schema.js";
import { FLAT_SQUARES } from "../../core/gobo/frame.js";
import { readFlag } from "../../host/scene/flags.js";
import { typeInForce } from "../../host/scene/lights.js";
import * as fx from "../../../node_modules/panel-kit/lib/motion.js";

const GOBO_DEFAULTS = FLAGS.gobo.defaults;

// The Tile of a gobo with none saved: a spotlight throws one slide, every other light repeats its image.
export const defaultTile = lightType => (lightType === "spot" || lightType === "target" ? "off" : "repeat");

// A directional light and an Omni lamp have no edge for an image to end at.
export const alwaysTiles = (g, lightType) => lightType === "directional" || (lightType === "point" && g?.projection !== "flat");

// The one answer to a light's Tile: "off", "repeat" or "mirror".
// Only the word "off" switches tiling off: a blank, or the `false` older versions saved, was never a choice.
export function tileFor(g, lightType) {
  const saved = fx.tileOf(g?.tile);
  const mode = saved === "off" && typeof g?.tile !== "string" ? defaultTile(lightType) : saved;
  return mode === "off" && alwaysTiles(g, lightType) ? "repeat" : mode;
}

// A blank Scale falls back to zoom (spotlight) or scale (others); 0 is refused because the sign flips the image.
export function scaleOf(g, lightType) {
  const spot = lightType === "spot" || lightType === "target";
  // A Flat point light's Scale 1 is FLAT_SQUARES squares, and its saved `scale` (squares) converts to those units.
  const flat = lightType === "point" && g?.projection === "flat";
  const lo = spot ? 0.05 : flat ? 0.25 / FLAT_SQUARES : 0.25, hi = spot ? 8 : flat ? 80 / FLAT_SQUARES : 80;
  const old = spot ? Math.min(8, Math.max(0.1, Number(g?.zoom) || 1))
    : flat ? (g?.scale != null && Number(g.scale) > 0 ? Math.max(0.25, Number(g.scale)) / FLAT_SQUARES : 1)
    : Math.max(0.25, Number(g?.scale) || GOBO_DEFAULTS.scale);
  const one = v => {
    const n = v === null || v === undefined || v === "" ? NaN : Number(v);
    if (!Number.isFinite(n) || n === 0) return old;
    return Math.sign(n) * Math.min(hi, Math.max(lo, Math.abs(n)));
  };
  return { scaleX: one(g?.scaleX), scaleY: one(g?.scaleY) };
}

export function goboConfig(doc) {
  const g = readFlag(doc, FLAGS.gobo);
  if (!g || typeof g !== "object") return null;
  const cfg = { ...GOBO_DEFAULTS, ...g };
  if (!cfg.image || cfg.image === "none") return null;
  if (cfg.image === "custom" && !cfg.path) return null;
  cfg.scale = Math.max(0.25, Number(cfg.scale) || GOBO_DEFAULTS.scale);
  cfg.strength = Math.min(1, Math.max(0, Number(cfg.strength ?? 1)));
  cfg.zoom = Math.min(8, Math.max(0.1, Number(cfg.zoom) || 1));
  cfg.blur = Math.min(1, Math.max(0, Number(cfg.blur) || 0));
  // bulbBlur multiplies the Bulb Size at the light's edge; coreOffset is in scene units.
  const bb = Number(cfg.bulbBlur);
  cfg.bulbBlur = Number.isFinite(bb) ? Math.min(4, Math.max(0, bb)) : 1;
  cfg.coreOffset = Math.min(500, Math.max(-500, Number(cfg.coreOffset) || 0));
  const gain = Number(cfg.gain);
  cfg.gain = Number.isFinite(gain) ? Math.min(4, Math.max(0, gain)) : 1;
  cfg.projection = cfg.projection === "flat" ? "flat" : "omni";
  cfg.copies = Math.min(48, Math.max(1, Math.round(Number(cfg.copies) || GOBO_DEFAULTS.copies)));
  // Motion values are clamped to fx.js's ranges.
  const look = fx.fxLook({ ...g, tile: tileFor(g, typeInForce(doc)) });
  cfg.fx = look;
  cfg.tile = look.tile;
  cfg.spin = look.spin; cfg.drift = look.drift; cfg.driftAngle = look.driftAngle;
  // Offsets are shares of one image; rotation is degrees.
  const off = v => Math.min(4, Math.max(-4, Number(v) || 0));
  cfg.offsetX = off(cfg.offsetX); cfg.offsetY = off(cfg.offsetY);
  cfg.rotation = ((Number(cfg.rotation) || 0) % 360 + 540) % 360 - 180;
  Object.assign(cfg, scaleOf(g, typeInForce(doc)));
  cfg.fit = ["fit", "cover"].includes(cfg.fit) ? cfg.fit : "stretch";
  // The light's own Saturation and Contrast apply to the image too.
  const adj = v => Math.min(1, Math.max(-1, Number(v) || 0));
  cfg.saturation = adj(doc?.config?.saturation);
  cfg.contrast = adj(doc?.config?.contrast);
  if (!(cfg.strength > 0)) return null;
  return cfg;
}
