import { FLAGS } from "../../core/flag-schema.js";
import { FLAT_SQUARES } from "../../core/gobo/frame.js";
import { readFlag } from "../../host/scene/flags.js";
import { typeInForce } from "../../host/scene/lights.js";
import * as fx from "../../../node_modules/panel-kit/fx.js";

const GOBO_DEFAULTS = FLAGS.gobo.defaults;

/**
 * A gobo's Tile on this type of light: directional lights and Omni always tile (Off reads as Repeat); a Flat point
 * light always did until 0.50.26, so one never set to Off (no string saved) still repeats; a spotlight as saved.
 */
export function tileFor(g, lightType) {
  const t = fx.tileOf(g?.tile);
  if (lightType === "directional" || (lightType === "point" && g?.projection !== "flat")) return t === "off" ? "repeat" : t;
  if (lightType === "point" && typeof g?.tile !== "string") return "repeat";
  return t;
}

/**
 * Scale X / Y as the light shows them (0.50.26): each the field's value, else the old Size (a spotlight's `zoom`,
 * × its pool; the others' `scale`, squares per copy). Kept off 0 (its sign flips the image).
 */
export function scaleOf(g, lightType) {
  const spot = lightType === "spot" || lightType === "target";
  // A Flat point light (0.50.28, kit 1.10.0): Scale 1 = FLAT_SQUARES squares (its default); an older one's `scale`
  // (squares) is read in those units. Directional lights keep squares.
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

/** A light's gobo settings, or null when it has none. */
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
  // 0.53.0: the bulb's blur (× the Bulb Size at the light's edge) and the sharp core's offset (scene units).
  const bb = Number(cfg.bulbBlur);
  cfg.bulbBlur = Number.isFinite(bb) ? Math.min(4, Math.max(0, bb)) : 1;
  cfg.coreOffset = Math.min(500, Math.max(-500, Number(cfg.coreOffset) || 0));
  const gain = Number(cfg.gain);
  cfg.gain = Number.isFinite(gain) ? Math.min(4, Math.max(0, gain)) : 1;
  cfg.projection = cfg.projection === "flat" ? "flat" : "omni";
  cfg.copies = Math.min(48, Math.max(1, Math.round(Number(cfg.copies) || GOBO_DEFAULTS.copies)));
  // Motion (0.50.25, kit fx.js): Pulse, Spin, Drift (+ Direction), Swirl, Ripple and Tile (off / repeat / mirror),
  // clamped to fx.js's ranges. Directional lights and point lights always repeat: their Off reads as Repeat.
  // 0.50.26: a Flat point light may have Tile off (one image, untiled); Omni's copies always go round.
  const look = fx.fxLook({ ...g, tile: tileFor(g, typeInForce(doc)) });
  cfg.fx = look;
  cfg.tile = look.tile;
  cfg.spin = look.spin; cfg.drift = look.drift; cfg.driftAngle = look.driftAngle;
  // Placement (0.50.23): Offset X / Y in shares of one image (1 = a whole image's width / height), Rotation in degrees.
  const off = v => Math.min(4, Math.max(-4, Number(v) || 0));
  cfg.offsetX = off(cfg.offsetX); cfg.offsetY = off(cfg.offsetY);
  cfg.rotation = ((Number(cfg.rotation) || 0) % 360 + 540) % 360 - 180;
  // Scale X / Y (0.50.26): blank reads the old Size (a spotlight's `zoom`, the others' `scale`).
  Object.assign(cfg, scaleOf(g, typeInForce(doc)));
  cfg.fit = ["fit", "cover"].includes(cfg.fit) ? cfg.fit : "stretch";
  // The light's own Saturation and Contrast (Advanced Options) apply to the image too.
  const adj = v => Math.min(1, Math.max(-1, Number(v) || 0));
  cfg.saturation = adj(doc?.config?.saturation);
  cfg.contrast = adj(doc?.config?.contrast);
  if (!(cfg.strength > 0)) return null;
  return cfg;
}
