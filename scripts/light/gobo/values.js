import { FLAGS, normalAltitude } from "../../core/flag-schema.js";
import { EDGE_BAND, FLAT_SQUARES, fittedHalves, lampBlur, omniStretch, placedFrame } from "../../core/gobo/frame.js";
import { blurFraction } from "../../core/gobo/image.js";
import { gridSize, pxPerUnit } from "../../host/scene/canvas.js";
import { readFlag } from "../../host/scene/flags.js";
import { typeInForce } from "../../host/scene/lights.js";
import { maskService } from "../shape/mask-service.js";
import { goboConfig, scaleOf } from "./config.js";
import { motionAt, nowSeconds, setMoving, stopMoving } from "./motion.js";
import { imageAspect, preparedOf, releaseImage } from "./textures.js";

const GOBO_DEFAULTS = FLAGS.gobo.defaults;

/*
 * The bulb's blur (0.53.0, the user: "roughly follow the soft shadows ... a core that is not blurry"). A lamp's or
 * spotlight's gobo is sharp out to its core (half its Bright radius + Core offset), then blurs towards the light's
 * edge, where the blur is Bulb blur × the Bulb Size (linear in between, as a shadow's penumbra widens). The image's
 * own Blur (Pre-blur) is baked in before that. Directional lights: Pre-blur only. No soft shadows, no bulb blur.
 * (0.50.36–0.52: by the lamp's height, B × (√(1 + (k·d)²) − 1), no controls.)
 */
/** The gobo a little brighter near the light (0.39): × (1 + this) at the bulb, fading out by half the radius. */
const GOBO_NEAR_GAIN = 0.4;
/** The sharp core's radius (px): half the light's Bright radius, + Core offset (scene units). */
export function coreRadius(source, doc, cfg) {
  const ppu = pxPerUnit();
  const bright = Number(source?.data?.bright) || (Number(doc?.config?.bright) || 0) * ppu;
  return Math.max(0, bright / 2 + (cfg?.coreOffset || 0) * ppu);
}

/** A lamp's or spotlight's image: sharp (only Pre-blur), with mipmaps; the bulb's blur is read from them. */
function lampImage(cfg, mip, slide, source, spanPx, radiusPx, doc = null) {
  const bulb = maskService().bulbOf(source);
  const B = lampBlur(bulb, radiusPx, spanPx, coreRadius(source, doc ?? source?.object?.document, cfg), cfg.bulbBlur);
  return { image: preparedOf(cfg, mip || B[0] > 0, slide, source), bulb: B };
}
/** 1 when the image's own wrap does what Tile says (0.50.30: read as it is, no seam). */
const hwOf = (image, tile) => (image?.wrap === tile ? 1 : 0);
/** The brightness lift near the light (0.39) and the bulb's blur. */
const lampUniforms = (nearLift, bulb = [0, 0]) => ({ pnGoboNear: nearLift, pnGoboBulb: new Float32Array(bulb) });

/**
 * A directional light's gobo frame: centred on the light's arrow (spin turns
 * the image round it; the scene's middle if it has no position), one copy
 * `scale` squares across, stretched along the light's direction by
 * 1 / sin(altitude) (at most ×3) – a window's pattern lengthens as the light gets lower.
 */
export function directionalGoboFrame(doc, dir) {
  const cfg = goboConfig(doc);
  const g = gridSize(), r = canvas?.dimensions?.sceneRect ?? { x: 0, y: 0, width: 0, height: 0 };
  const t = (Number(dir?.toLight) || 0) * Math.PI / 180;
  const alt = normalAltitude(dir?.altitude) * Math.PI / 180;
  const stretch = Math.min(3, 1 / Math.sin(alt));
  // One grid square, by Fit and Scale X / Y (0.50.26: Scale X / Y = the old Size in squares).
  const h = cfg ? fittedHalves(g / 2, g / 2, cfg, imageAspect(cfg)) : { a: GOBO_DEFAULTS.scale * g / 2, b: GOBO_DEFAULTS.scale * g / 2 };
  const at = Number.isFinite(doc?.x) && Number.isFinite(doc?.y) ? { x: doc.x, y: doc.y } : { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  return { cx: at.x, cy: at.y, ux: Math.cos(t), uy: Math.sin(t), a: h.a * stretch, b: h.b };
}

/** The gobo values a light source last showed (kept through a step with no frame or image). */
const lastGood = new WeakMap();
const keep = source => (source && lastGood.get(source)) || { pnGoboOn: 0 };

function without(source) {
  if (source) { stopMoving(source); releaseImage(source); lastGood.delete(source); }
  return { pnGoboOn: 0 };
}

/**
 * Uniform values for a light's gobo: `L` the light's square (x, y, r: what its
 * vUvs spans), `frame` where one copy of the image goes (projection.js frame:
 * centre, axis, half extents), `tile` repeat it or not. `source`: the light
 * source, so a spinning / drifting image is moved each frame (motion.js).
 */
export function goboValues(doc, L, frame, { tile = false, source = null } = {}) {
  const cfg = goboConfig(doc);
  if (!cfg) return without(source);
  // The light still has a gobo but its frame or image isn't there this time (a step of a drag, an image
  // reloading): keep what it showed (switching it off for a frame was a flicker).
  if (!frame) return keep(source);
  frame = placedFrame(frame, cfg);
  if (tile && cfg.fx.tile === "off") cfg.fx = { ...cfg.fx, tile: "repeat" };
  const tiled = cfg.fx.tile !== "off";
  // The image's size on the floor: the frame's narrower side. A directional light (parallel): one image. A lamp or
  // spotlight: sharp near it, blurred by its bulb towards its edge, a little brighter near it.
  const span = 2 * Math.min(Math.abs(frame.a), Math.abs(frame.b)) * (frame.k ?? 1);
  const parallel = typeInForce(doc) === "directional";
  const tcfg = { ...cfg, tile: cfg.fx.tile };
  // 0.50.30: a spotlight's slide is focused, as a projector's: its bulb doesn't blur it (only Blur does). It blurred
  // more the smaller the pool, so the Penumbra angle changed how sharp the image was.
  // 0.53.0: a spotlight's slide blurs by its bulb as a lamp's does (sharp core, Bulb blur, Core offset); a
  // directional light's only by Pre-blur.
  const lamp = parallel ? { image: preparedOf(tcfg, true, !tiled, source) } : lampImage(tcfg, true, !tiled, source, span, L?.r, doc);
  const texture = lamp.image?.texture ?? null;
  if (!texture) return keep(source);
  const a = { cfg, L, frame, polar: false, id: doc?.id ?? null };
  if (source) setMoving(source, a);
  // Tile Off (0.50.30): a soft edge as wide as the image's blur, centred on its edge, so a slide's edge is as soft as
  // its picture.
  const band = tiled ? 0 : EDGE_BAND * Math.max(lamp.image?.frac ?? 0, blurFraction(cfg.blur));
  const out = { pnGoboOn: cfg.strength, pnGobo: texture, pnGoboTile: tiled ? 1 : 0, pnGoboHw: hwOf(lamp.image, cfg.fx.tile),
    pnGoboFx: new Float32Array([band, cfg.gain]), pnGoboMode: 0, ...lampUniforms(parallel ? 0 : GOBO_NEAR_GAIN, lamp.bulb), ...motionAt(a, nowSeconds(a.id)) };
  if (source) lastGood.set(source, out);
  return out;
}

/** A Flat point light's frame: one copy, centred on the light (FLAT_SQUARES grid squares at Scale 1, by Fit and Scale X / Y). */
export function flatFrame(cfg, L) {
  const g = gridSize() * FLAT_SQUARES;
  const h = fittedHalves(g / 2, g / 2, cfg, imageAspect(cfg));
  return { cx: L.x, cy: L.y, ux: 1, uy: 0, a: h.a, b: h.b };
}

/** A point light's gobo: Omni (round it, a lantern) or flat (centred on it, repeating). */
export function pointGoboValues(doc, source) {
  const cfg = goboConfig(doc);
  const r = source?.radius || source?.data?.dim || 1;
  const L = { x: source?.data?.x ?? doc.x, y: source?.data?.y ?? doc.y, r };
  if (!cfg) return without(source);
  if (cfg.projection === "flat") {
    return goboValues(doc, L, flatFrame(cfg, L), { tile: false, source });
  }
  // Round the light, one image height runs from the bulb to the light's edge.
  const lamp = lampImage(cfg, false, false, source, r, r, doc);
  const prep = lamp.image;
  if (!prep?.texture) return keep(source);
  // One image height from the bulb to the light's edge, stretched towards the edge by the light's height.
  const polar = new Float32Array([cfg.copies, omniStretch(r, source?.data?.elevation ?? doc.elevation, pxPerUnit())]);
  const a = { cfg, L, polar: true, id: doc?.id ?? null, k: polar[1] };
  setMoving(source, a);
  const out = { pnGoboOn: cfg.strength, pnGobo: prep.texture, pnGoboTile: 1, pnGoboHw: hwOf(prep, cfg.fx.tile), pnGoboFx: new Float32Array([0, cfg.gain]),
    pnGoboMode: 1, pnGoboPolar: polar,
    ...lampUniforms(GOBO_NEAR_GAIN, lamp.bulb), ...motionAt(a, nowSeconds(a.id)) };
  if (source) lastGood.set(source, out);
  return out;
}

/** A spotlight's pool frame for its image: by Fit, then Scale X / Y (2: twice as big, cropped by the pool). */
export function zoomFrame(doc, frame) {
  const cfg = goboConfig(doc);
  if (!frame || !cfg) return frame;
  // A spotlight's Scale (its own blank: the old Zoom), whatever type the document reads as.
  const h = fittedHalves(frame.a, frame.b, { ...cfg, ...scaleOf(readFlag(doc, FLAGS.gobo), "spot") }, imageAspect(cfg));
  return h.a === frame.a && h.b === frame.b ? frame : { ...frame, a: h.a, b: h.b };
}
