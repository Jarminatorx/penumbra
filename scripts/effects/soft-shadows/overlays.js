import { errorOnce } from "../../core/report.js";
import { FLAGS } from "../../core/flag-schema.js";
import { readFlag } from "../../host/scene/flags.js";
import { nextFrame } from "../../host/frame/schedule.js";
import { dragCopies, typeInForce, emits, sourceRadius, lightSources } from "../../host/scene/lights.js";
import { setting, lightConfig } from "./config.js";
import { KEY, debug } from "./state.js";
import { gridSize } from "../../host/scene/canvas.js";
import { isRunning } from "../../host/lifecycle/feature.js";
import { visualized } from "../../light/marker/visualize.js";

let ringGfx = null;

// Foundry's interface group, where the overlays draw; null until the canvas is ready.
const overlayHost = () => (canvas.ready ? canvas.interface : null);

// The shape that counts as lit, with the shadows cut in; undefined for a light left hard.
function litShapeOf(source) {
  const st = source[KEY];
  return st ? st.detectShape ?? st.hardShape : undefined;
}

// A shape's points; null for a missing shape or a circle.
const pointsOf = shape => (shape?.points?.length ? shape.points : null);

// The points of a shape with three corners or more.
const polygonOf = shape => (shape?.points?.length >= 6 ? shape.points : null);

const liveDragCopies = () => dragCopies().filter(l => !l.destroyed);

// A directional light's ring shows the soft edge of a shadow this many squares behind a wall.
// Ring diameter = 2 × squares × tan(angular radius).
const DIRECTIONAL_RING_SQUARES = 10;

// A light that is off may have no source, so the document supplies its settings.
function sourceStandIn(light) {
  const { bright, dim } = light.document.config;
  return { object: light, data: { bright, dim } };
}

// A point light's ring is capped as its shadows are.
function pointRing(bulb, source, light) {
  const d = canvas.dimensions, { bright, dim } = light.document.config;
  const radius = source.radius || Math.max(Number(bright) || 0, Number(dim) || 0) * (d.size / (d.distance || 1));
  return radius > 0 ? Math.min(bulb, 0.95 * radius) : bulb;
}

// A light's bulb ring radius in px; 0 without soft shadows or for a spotlight's target.
function bulbRadiusOf(light) {
  const lightType = typeInForce(light.document);
  if (!isRunning("softShadows") || lightType === "target") return 0;
  const source = light.lightSource ?? sourceStandIn(light);
  const cfg = lightConfig(source);
  if (!cfg.on || !(cfg.size > 0)) return 0;
  const size = canvas.dimensions.size;
  if (lightType === "directional") return DIRECTIONAL_RING_SQUARES * size * Math.tan(Math.min(cfg.size, 80) * Math.PI / 180);
  return lightType === "spot" ? cfg.size * size : pointRing(cfg.size * size, source, light);
}

// A ring's strength unless its light is selected or dragged.
const RING_UNSELECTED = 0.3;

// A light being dragged shows its ring on its drag copy.
function ringLights(layer) {
  const previews = liveDragCopies();
  const dragged = new Set(previews.map(l => l.document.id));
  const out = [];
  for (const light of layer.placeables) if (!dragged.has(light.document.id)) out.push({ light, strength: light.controlled ? 1 : RING_UNSELECTED });
  for (const light of previews) out.push({ light, strength: 1 });
  return out;
}

// Hidden is core's "off"; a light outside its darkness range counts as off too.
function lightOff(light) {
  if (light.document.hidden) return true;
  const src = light.lightSource;
  return Boolean(src) && !emits(src);
}

// Each is [width, colour, alpha].
const RING_BACKING = [3, 0x000000, 0.45];
const RING_ON = [1.5, 0xffffff, 0.9];
// A light that is off keeps its ring in a dim red-grey.
const RING_OFF = [1.5, 0xc08080, 0.6];

function dashCircle(g, x, y, r) {
  const n = Math.max(12, Math.round((2 * Math.PI * r) / 16)) * 2;
  for (let i = 0; i < n; i += 2) {
    const t0 = (i / n) * 2 * Math.PI, t1 = ((i + 1) / n) * 2 * Math.PI;
    g.moveTo(x + r * Math.cos(t0), y + r * Math.sin(t0));
    g.arc(x, y, r, t0, t1);
  }
}

function drawRing(g, light, strength) {
  const r = bulbRadiusOf(light);
  if (!(r > 1)) return;
  for (const [width, color, alpha] of [RING_BACKING, lightOff(light) ? RING_OFF : RING_ON]) {
    g.lineStyle({ width, color, alpha: alpha * strength, cap: "round" });
    dashCircle(g, light.document.x, light.document.y, r);
  }
}

function ringGraphicsOn(host) {
  if (!ringGfx || ringGfx.destroyed) { ringGfx = new PIXI.Graphics(); ringGfx.eventMode = "none"; }
  if (ringGfx.parent !== host) host.addChild(ringGfx);
  return ringGfx;
}

function redrawRings() {
  const host = overlayHost();
  if (!host) return;
  const g = ringGraphicsOn(host);
  g.clear();
  const layer = canvas.lighting;
  g.visible = Boolean(game.user.isGM && layer.active);
  if (!g.visible) return;
  for (const { light, strength } of ringLights(layer)) drawRing(g, light, strength);
  // As core draws a selected light's outline.
  for (const pts of spotOutlines(layer)) g.lineStyle(2, 0xeeeeee, 0.4).drawPolygon(pts);
}

// Dotted circles at bulb size, GM only, while the Lighting layer is active.
// One Graphics on the interface layer, in scene coordinates: Foundry owns the layout of each light's own display object.
export function drawBulbRings() {
  nextFrame("softShadows.bulbRings", () => {
    try { redrawRings(); } catch (err) { errorOnce("soft.bulbRings", `soft-shadows | bulb rings`, err); }
  });
}

const spotTargetId = doc => readFlag(doc, FLAGS.spot, { legacy: false })?.targetId;

function outlineShown(layer, lamp, previewOf) {
  if (lamp.controlled || previewOf.has(lamp.document.id)) return true;
  const targetId = spotTargetId(lamp.document);
  if (previewOf.has(targetId)) return true;
  const target = targetId ? layer.get(targetId) : null;
  return Boolean(target?.controlled);
}

// The source of a lamp or of its drag copy; null while it gives no light.
function emittingSource(light) {
  const src = light.lightSource;
  return src && emits(src) ? src : null;
}

// Outlines for spotlights whose lamp or target is selected or dragged: the pool's oval with the shadows in it.
// Core's outline on a spotlight is the carrier's placeholder circle, and a target has no light of its own.
export function spotOutlines(layer) {
  const previewOf = new Map(liveDragCopies().map(l => [l.document.id, l]));
  const out = [];
  for (const lamp of layer.placeables) {
    if (typeInForce(lamp.document) !== "spot" || !outlineShown(layer, lamp, previewOf)) continue;
    const src = emittingSource(previewOf.get(lamp.document.id) ?? lamp);
    const points = src ? polygonOf(litShapeOf(src) ?? src.shape) : null;
    if (points) out.push(points);
  }
  return out;
}

export function clearRings() { ringGfx?.destroy(); ringGfx = null; }

function refreshFieldAs(src, wrapped, args) {
  const shown = src ? litShapeOf(src) : null;
  if (!shown || src.shape === shown) return wrapped(...args);
  const wide = src.shape;
  src.shape = shown;
  try { return wrapped(...args); }
  finally { src.shape = wide; }
}

// Core draws the light's shape, the wide circle; the outline comes from the shape that counts as lit and shows the shadows.
export function patchFieldOutline(host) {
  host.wrap("foundry.canvas.placeables.AmbientLight.prototype._refreshField", function (wrapped, ...args) {
    const out = refreshFieldAs(this.lightSource, wrapped, args);
    // Core draws every light's outline on the Lighting layer; this keeps it to selected lights and drag copies.
    if (!this.controlled && !this.isPreview) this.field.clear();
    return out;
  }, "a soft light's outline shows its whole circle");
  // Selecting or releasing a light draws its outline again.
  host.onLightEvent("controlAmbientLight", "softShadows.outline", light => light.renderFlags.set({ refreshField: true }));
}

// Orange: hard shape. Green: detection shape. Yellow: bulb. Dim white: radius. A light left hard gets a note with the reason.
const viz = { container: null };

export function clearViz() {
  viz.container?.parent?.removeChild(viz.container);
  viz.container?.destroy({ children: true });
  viz.container = null;
}

export function scheduleViz() {
  nextFrame("softShadows.visualize", () => {
    try { drawViz(); } catch (err) { errorOnce("soft.visualize", `soft-shadows | visualize failed`, err); }
  });
}

function whyHard(source, st) {
  if (!setting("thisClient")) return "SoftOffClient";
  const d = source.data;
  if (!d.walls) return "SoftNoWalls";
  if (d.angle < 360) return "SoftCone";
  if (d.disabled) return "SoftDisabled";
  return whyUnsoftened(source, st);
}

function whyUnsoftened(source, st) {
  const cfg = lightConfig(source);
  if (!cfg.on) return "SoftOff";
  if (!(cfg.size > 0)) return "SoftNoSize";
  if (!(sourceRadius(source) > 0)) return "SoftNoRadius";
  return st && st.shapeInfo.startsWith("error") ? "SoftError" : "SoftNone";
}

function hardNote(source, st, size) {
  const doc = source.object.document;
  const reason = game.i18n.localize(`PENUMBRA.SoftShadows.Visualize.${whyHard(source, st)}`);
  const note = new foundry.canvas.containers.PreciseText(reason, { fontSize: Math.max(12, size / 6), fill: 0xff9090, stroke: 0x000000, strokeThickness: 3 });
  note.anchor.set(0.5, 0);
  // Just under the light's dot, above its elevation label.
  note.position.set(doc.x, doc.y + size * 0.18);
  return note;
}

const bulbShown = (spec, source, size) => Boolean(spec) && spec.bulb > 0 && Math.hypot(spec.x - source.data.x, spec.y - source.data.y) < 2 * size;

function drawSoftShapes(g, source, st, size) {
  const w = Math.max(2, size / 25), spec = st.spec;
  if (typeInForce(source.object.document) === "point") g.lineStyle(w * 0.5, 0xffffff, 0.35).drawCircle(source.data.x, source.data.y, sourceRadius(source));
  const hard = pointsOf(st.hardShape), detect = st.detectShape === st.hardShape ? null : pointsOf(st.detectShape);
  if (hard) g.lineStyle(w, 0xff8800, 0.95).drawPolygon(hard);
  if (detect) g.lineStyle(w * 0.6, 0x40ff80, 0.9).drawPolygon(detect);
  if (bulbShown(spec, source, size)) g.lineStyle(w * 0.6, 0xffe600, 1).beginFill(0xffe600, 0.25).drawCircle(spec.x, spec.y, spec.bulb).endFill();
}

function isVisualized(source) {
  const light = source.object;
  return Boolean(light?.document) && !light.isPreview && visualized.has(light.document.id);
}

const vizWanted = () => game.user.isGM && visualized.size > 0;

function drawViz() {
  clearViz();
  const host = overlayHost();
  if (!host || !vizWanted()) return;
  const root = new PIXI.Container();
  root.eventMode = "none";
  const g = root.addChild(new PIXI.Graphics());
  const size = gridSize();
  for (const source of lightSources()) {
    if (!isVisualized(source)) continue;
    const st = source[KEY];
    if (st?.on) drawSoftShapes(g, source, st, size);
    else root.addChild(hardNote(source, st, size));
  }
  host.addChild(root);
  viz.container = root;
}

// Red marks full walls' shadow, green limited walls'.
const debugSprites = new Map();

function debugSpriteOf(source, rt) {
  const known = debugSprites.get(source);
  if (known && !known.destroyed) return known;
  const sprite = new PIXI.Sprite(rt);
  sprite.alpha = 0.45;
  sprite.eventMode = "none";
  // The mask's corners lie outside the light's circle and are never used.
  sprite.penumbraClip = sprite.addChild(new PIXI.Graphics());
  sprite.mask = sprite.penumbraClip;
  canvas.interface.addChild(sprite);
  debugSprites.set(source, sprite);
  return sprite;
}

function outlinesOf(sprite) {
  const known = sprite.penumbraOutlines;
  if (known && !known.destroyed) return known;
  const g = new PIXI.Graphics();
  g.eventMode = "none";
  canvas.interface.addChild(g);
  sprite.penumbraOutlines = g;
  sprite.on("destroyed", () => g.destroy());
  return g;
}

// Yellow: Foundry's hard polygon. Cyan: the lit shape. Thin white: each sweep from the bulb's rim.
function drawDebugOutlines(g, source, st) {
  g.clear();
  const w = Math.max(1.5, gridSize() / 40);
  for (const sw of st.sweeps) if (sw.flat.length >= 6) g.lineStyle(w * 0.5, 0xffffff, 0.35).drawPolygon(sw.flat);
  const hard = polygonOf(st.hardShape ?? source.shape), detect = polygonOf(st.detectShape);
  if (hard) g.lineStyle(w, 0xffd400, 0.9).drawPolygon(hard);
  if (detect) g.lineStyle(w, 0x00e5ff, 0.9).drawPolygon(detect);
}

export function drawDebugSprite(source) {
  if (!debug) { dropDebugSprite(source); return; }
  const st = source[KEY];
  if (!st?.rt || !canvas.interface) return;
  const sprite = debugSpriteOf(source, st.rt);
  sprite.texture = st.rt;
  sprite.penumbraClip.clear().beginFill(0xffffff).drawCircle(st.rt.width / 2, st.rt.height / 2, st.rt.width / 2).endFill();
  sprite.position.set(st.rect[0], st.rect[1]);
  sprite.width = st.rect[2];
  sprite.height = st.rect[3];
  drawDebugOutlines(outlinesOf(sprite), source, st);
}

export function dropDebugSprite(source) {
  const sprite = debugSprites.get(source);
  if (sprite) { sprite.destroy(); debugSprites.delete(source); }
}

export function clearDebugSprites() {
  for (const s of debugSprites.values()) s.destroy();
  debugSprites.clear();
}
