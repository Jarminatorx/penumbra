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

// The gobo is × (1 + this) at the bulb, fading out by half the radius.
const GOBO_NEAR_GAIN = 0.4;
// px: half the light's Bright radius plus Core offset (scene units).
export function coreRadius(source, doc, cfg) {
  const ppu = pxPerUnit();
  const bright = Number(source?.data?.bright) || (Number(doc?.config?.bright) || 0) * ppu;
  return Math.max(0, bright / 2 + (cfg?.coreOffset || 0) * ppu);
}

// The share of a point light's radius outside its Bright circle, which its gobo darkens over.
export function fadeShare(source, radius) {
  const bright = Math.max(0, Number(source?.data?.bright) || 0);
  return radius > 0 ? Math.max(0, 1 - bright / radius) : 0;
}

// Sharp out to the core, then blurred by the bulb towards the light's edge; the blur reads the mipmaps.
function lampImage(cfg, mip, slide, source, spanPx, radiusPx, doc = null) {
  const bulb = maskService().bulbOf(source);
  const B = lampBlur(bulb, radiusPx, spanPx, coreRadius(source, doc ?? source?.object?.document, cfg), cfg.bulbBlur, gridSize());
  return { image: preparedOf(cfg, mip || B[0] > 0, slide, source), bulb: B };
}
// 1 when the texture's own wrap already does what Tile says.
const hwOf = (image, tile) => (image?.wrap === tile ? 1 : 0);
const lampUniforms = (nearLift, bulb = [0, 0]) => ({ pnGoboNear: nearLift, pnGoboBulb: new Float32Array(bulb) });

// Centred on the light's arrow, or the scene's middle when it has no position.
// Stretched along the light's direction by 1 / sin(altitude), at most ×3: a window's pattern lengthens under a low light.
export function directionalGoboFrame(doc, dir) {
  const cfg = goboConfig(doc);
  const g = gridSize(), r = canvas?.dimensions?.sceneRect ?? { x: 0, y: 0, width: 0, height: 0 };
  const t = (Number(dir?.toLight) || 0) * Math.PI / 180;
  const alt = normalAltitude(dir?.altitude) * Math.PI / 180;
  const stretch = Math.min(3, 1 / Math.sin(alt));
  // One grid square, sized by Fit and Scale X / Y.
  const h = cfg ? fittedHalves(g / 2, g / 2, cfg, imageAspect(cfg)) : { a: GOBO_DEFAULTS.scale * g / 2, b: GOBO_DEFAULTS.scale * g / 2 };
  const at = Number.isFinite(doc?.x) && Number.isFinite(doc?.y) ? { x: doc.x, y: doc.y } : { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  return { cx: at.x, cy: at.y, ux: Math.cos(t), uy: Math.sin(t), a: h.a * stretch, b: h.b };
}

// What each source last showed, reused through a step with no frame or image.
const lastGood = new WeakMap();
const keep = source => (source && lastGood.get(source)) || { pnGoboOn: 0 };

function without(source) {
  if (source) { stopMoving(source); releaseImage(source); lastGood.delete(source); }
  return { pnGoboOn: 0 };
}

// L is the light's square (x, y, r: what its vUvs spans); frame places one copy of the image (centre, axis, half extents).
export function goboValues(doc, L, frame, { tile = false, source = null, fade = 0 } = {}) {
  const cfg = goboConfig(doc);
  if (!cfg) return without(source);
  // A drag step or a reloading image can lack the frame; the last values show, which avoids a one-frame flicker.
  if (!frame) return keep(source);
  frame = placedFrame(frame, cfg);
  if (tile && cfg.fx.tile === "off") cfg.fx = { ...cfg.fx, tile: "repeat" };
  const tiled = cfg.fx.tile !== "off";
  // span is the image's size on the floor: the frame's narrower side.
  const span = 2 * Math.min(Math.abs(frame.a), Math.abs(frame.b)) * (frame.k ?? 1);
  const parallel = typeInForce(doc) === "directional";
  const tcfg = { ...cfg, tile: cfg.fx.tile };
  // A directional light's image takes Pre-blur only; a lamp's or spotlight's also blurs by its bulb.
  const lamp = parallel ? { image: preparedOf(tcfg, true, !tiled, source) } : lampImage(tcfg, true, !tiled, source, span, L?.r, doc);
  const texture = lamp.image?.texture ?? null;
  if (!texture) return keep(source);
  const a = { cfg, L, frame, polar: false, id: doc?.id ?? null };
  if (source) setMoving(source, a);
  // Tile Off: a soft edge as wide as the image's blur, so a slide's edge is as soft as its picture.
  const band = tiled ? 0 : EDGE_BAND * Math.max(lamp.image?.frac ?? 0, blurFraction(cfg.blur));
  const out = { pnGoboOn: cfg.strength, pnGobo: texture, pnGoboTile: tiled ? 1 : 0, pnGoboHw: hwOf(lamp.image, cfg.fx.tile),
    pnGoboFx: new Float32Array([band, cfg.gain]), pnGoboMode: 0, pnGoboFade: fade, ...lampUniforms(parallel ? 0 : GOBO_NEAR_GAIN, lamp.bulb), ...motionAt(a, nowSeconds(a.id)) };
  if (source) lastGood.set(source, out);
  return out;
}

// One copy centred on the light: FLAT_SQUARES grid squares at Scale 1, by Fit and Scale X / Y.
export function flatFrame(cfg, L) {
  const g = gridSize() * FLAT_SQUARES;
  const h = fittedHalves(g / 2, g / 2, cfg, imageAspect(cfg));
  return { cx: L.x, cy: L.y, ux: 1, uy: 0, a: h.a, b: h.b };
}

// Omni wraps the image round the light; flat centres it on the light.
export function pointGoboValues(doc, source) {
  const cfg = goboConfig(doc);
  const r = source?.radius || source?.data?.dim || 1;
  const L = { x: source?.data?.x ?? doc.x, y: source?.data?.y ?? doc.y, r };
  if (!cfg) return without(source);
  if (cfg.projection === "flat") {
    return goboValues(doc, L, flatFrame(cfg, L), { tile: false, source, fade: fadeShare(source, r) });
  }
  const lamp = lampImage(cfg, false, false, source, r, r, doc);
  const prep = lamp.image;
  if (!prep?.texture) return keep(source);
  // One image height runs from the bulb to the light's edge, stretched towards the edge by the light's height.
  const polar = new Float32Array([cfg.copies, omniStretch(r, source?.data?.elevation ?? doc.elevation, pxPerUnit())]);
  const a = { cfg, L, polar: true, id: doc?.id ?? null, k: polar[1] };
  setMoving(source, a);
  const out = { pnGoboOn: cfg.strength, pnGobo: prep.texture, pnGoboTile: 1, pnGoboHw: hwOf(prep, cfg.fx.tile), pnGoboFx: new Float32Array([0, cfg.gain]),
    pnGoboMode: 1, pnGoboPolar: polar, pnGoboFade: fadeShare(source, r),
    ...lampUniforms(GOBO_NEAR_GAIN, lamp.bulb), ...motionAt(a, nowSeconds(a.id)) };
  if (source) lastGood.set(source, out);
  return out;
}

// Sized by Fit, then Scale X / Y: at 2 the image is twice as big and the pool crops it.
export function zoomFrame(doc, frame) {
  const cfg = goboConfig(doc);
  if (!frame || !cfg) return frame;
  // A spotlight's Scale applies whatever type the document reads as.
  const h = fittedHalves(frame.a, frame.b, { ...cfg, ...scaleOf(readFlag(doc, FLAGS.gobo), "spot") }, imageAspect(cfg));
  return h.a === frame.a && h.b === frame.b ? frame : { ...frame, a: h.a, b: h.b };
}
