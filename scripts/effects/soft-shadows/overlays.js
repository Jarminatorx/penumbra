import { MODULE_ID } from "../../core/ids.js";
import { errorOnce } from "../../core/report.js";
import { FLAGS } from "../../core/flag-schema.js";
import { readFlag } from "../../host/flags.js";
import { nextFrame } from "../../host/schedule.js";
import { typeInForce, emits, sourceRadius, visualized, lightSources } from "../../host/lights.js";
import { setting, lightConfig } from "./config.js";
import { KEY, active, debug } from "./state.js";
import { gridSize } from "../../host/canvas.js";

/* -------------------------------------------- */
/*  Bulb ring: a dotted circle at a point light's bulb size                     */
/* -------------------------------------------- */

let ringGfx = null;
let ringFrame = 0;

/**
 * A directional light's ring (0.38): its angular size shown as the soft edge of a shadow this many squares behind
 * a wall (ring diameter = 2 × squares × tan(angular radius)). 1° is 0.35 squares across, 10° 3.5.
 */
const DIRECTIONAL_RING_SQUARES = 10;

/**
 * A light's bulb ring radius in px (0: no soft shadows, or a spotlight's target). Point lights and spotlights:
 * their bulb (a point light's capped at 0.95 of its radius, as its shadows are); directional lights: see
 * DIRECTIONAL_RING_SQUARES. A drag copy counts too (its ring follows the drag).
 */
function bulbRadiusOf(light) {
  const doc = light?.document;
  if (!active || !doc) return 0;
  const lightType = typeInForce(doc);
  if (lightType === "target") return 0;
  // A light that's off may have no source: its settings are read from the document all the same.
  const source = light.lightSource ?? { object: light, data: { bright: doc.config?.bright, dim: doc.config?.dim } };
  const cfg = lightConfig(source);
  if (!cfg.on || !(cfg.size > 0)) return 0;
  const d = canvas.dimensions;
  if (lightType === "directional") return DIRECTIONAL_RING_SQUARES * d.size * Math.tan(Math.min(cfg.size, 80) * Math.PI / 180);
  if (lightType === "spot") return cfg.size * d.size;
  const radius = source.radius || Math.max(Number(doc.config?.bright) || 0, Number(doc.config?.dim) || 0) * (d.size / (d.distance || 1));
  return radius > 0 ? Math.min(cfg.size * d.size, 0.95 * radius) : cfg.size * d.size;
}

/** How strongly a light's ring shows: full while it's selected or dragged, else this. */
const RING_UNSELECTED = 0.3;

/**
 * The lights whose rings are drawn, with where and how strongly: each saved light, except that a light being
 * dragged shows its ring on its drag copy (which moves) instead.
 */
function ringLights(layer) {
  const previews = (layer.preview?.children ?? []).filter(l => l?.document && !l.destroyed);
  const dragged = new Set(previews.map(l => l.document.id));
  const out = [];
  for (const light of layer.placeables ?? []) if (!dragged.has(light.document?.id)) out.push({ light, strength: light.controlled ? 1 : RING_UNSELECTED });
  for (const light of previews) out.push({ light, strength: 1 });
  return out;
}

/** Is this light switched off (hidden, i.e. core's "off"), or outside its darkness range? */
function lightOff(light) {
  const doc = light?.document;
  if (doc?.hidden) return true;
  const src = light?.lightSource;
  return Boolean(src) && !emits(src);
}

/**
 * Bulb rings: a dotted circle at each point light's bulb size, GM only, while
 * the Lighting layer is active (where lights show). One Graphics on the
 * interface layer, in scene coordinates (not inside each light's own display
 * object, whose layout Foundry owns), redrawn at most once a frame.
 */
export function drawBulbRings() {
  if (ringFrame) return;
  ringFrame = requestAnimationFrame(() => {
    ringFrame = 0;
    try {
      const host = canvas?.interface ?? canvas?.controls;
      if (!canvas?.ready || !host) return;
      if (!ringGfx || ringGfx.destroyed) { ringGfx = new PIXI.Graphics(); ringGfx.eventMode = "none"; }
      if (ringGfx.parent !== host) host.addChild(ringGfx);
      ringGfx.clear();
      const layer = canvas.lighting;
      ringGfx.visible = !!(game.user?.isGM && layer?.active);
      if (!ringGfx.visible) return;
      for (const { light, strength } of ringLights(layer)) {
        const r = bulbRadiusOf(light);
        if (!(r > 1)) continue;
        const cx = light.document.x, cy = light.document.y;
        const n = Math.max(12, Math.round((2 * Math.PI * r) / 16)) * 2;
        // A light that's off keeps its ring, in a dim red-grey (where its bulb is, without the glow).
        const fg = lightOff(light) ? [1.5, 0xc08080, 0.6] : [1.5, 0xffffff, 0.9];
        for (const [w, c, a] of [[3, 0x000000, 0.45], fg]) {
          ringGfx.lineStyle({ width: w, color: c, alpha: a * strength, cap: "round" });
          for (let i = 0; i < n; i += 2) {
            const t0 = (i / n) * 2 * Math.PI, t1 = ((i + 1) / n) * 2 * Math.PI;
            ringGfx.moveTo(cx + r * Math.cos(t0), cy + r * Math.sin(t0));
            ringGfx.arc(cx, cy, r, t0, t1);
          }
        }
      }
      drawSpotOutlines(layer);
    } catch (err) { console.warn(`${MODULE_ID} | soft-shadows | bulb rings`, err); }
  });
}

/**
 * Spotlights' outlines (0.50.12): core's light outline (its walls cut in, as a point light's shows) for a spotlight
 * whose lamp or target is selected or dragged: the pool's oval with the shadows in it. Core's own outline on a
 * spotlight is hidden (it's the carrier's placeholder circle), and a target has no light of its own.
 */
export function spotOutlines(layer) {
  const previews = (layer?.preview?.children ?? []).filter(l => l?.document && !l.destroyed);
  const previewOf = new Map(previews.map(l => [l.document.id, l]));
  const out = [];
  for (const lamp of layer?.placeables ?? []) {
    const doc = lamp.document;
    if (!doc || typeInForce(doc) !== "spot") continue;
    const targetId = readFlag(doc, FLAGS.spot, { legacy: false })?.targetId;
    const target = targetId ? layer.get?.(targetId) ?? (layer.placeables ?? []).find(l => l.document?.id === targetId) : null;
    const copy = previewOf.get(doc.id);
    const shown = lamp.controlled || !!copy || !!target?.controlled || previewOf.has(targetId);
    if (!shown) continue;
    const src = (copy ?? lamp).lightSource;
    if (!src || !emits(src)) continue;
    const st = src[KEY];
    const shape = st?.detectShape ?? st?.hardShape ?? src.shape;
    if (shape?.points?.length >= 6) out.push(shape.points);
  }
  return out;
}
function drawSpotOutlines(layer) {
  // As core draws a selected light's outline.
  for (const pts of spotOutlines(layer)) ringGfx.lineStyle(2, 0xeeeeee, 0.4).drawPolygon(pts);
}

export function clearRings() { ringGfx?.destroy(); ringGfx = null; }

/**
 * The light's outline on the Lighting layer (core draws its shape: with soft shadows that's the wide circle every
 * shadow is drawn into, 0.48): drawn from the shape that counts as lit instead, so it shows where the shadows are,
 * as with soft shadows off.
 */
export function patchFieldOutline(host) {
  host.wrap("foundry.canvas.placeables.AmbientLight.prototype._refreshField", function (wrapped, ...args) {
    const src = this.lightSource, st = src?.[KEY];
    const shown = st?.detectShape ?? st?.hardShape;
    let out;
    if (!src || !shown || src.shape === shown) out = wrapped(...args);
    else {
      const wide = src.shape;
      src.shape = shown;
      try { out = wrapped(...args); }
      finally { src.shape = wide; }
    }
    // Only on selected lights (0.49.2; core draws every light's outline on the Lighting layer), and on a drag copy.
    if (!this.controlled && !this.isPreview) this.field?.clear?.();
    return out;
  }, path => errorOnce("soft.wrap.outline", `${path} not found; a soft light's outline shows its whole circle`, new Error(path)));
  // Selecting or releasing a light draws its outline again.
  host.onLightEvent("controlAmbientLight", "softShadows.outline", light => light.renderFlags.set({ refreshField: true }));
}

/* -------------------------------------------- */
/*  Visualize (per light, GM, this client)      */
/* -------------------------------------------- */

/*
 * For each visualized light Soft Shadows works on: its hard shape (where its
 * light reaches with no penumbra; orange), its detection shape (where tokens
 * count as lit; green), its bulb (yellow, when it's near enough to draw) and,
 * for ordinary lights, its radius (dim white). Lights it leaves hard get a
 * note saying why.
 */
const viz = { container: null };

export function clearViz() {
  viz.container?.parent?.removeChild(viz.container);
  viz.container?.destroy({ children: true });
  viz.container = null;
}

export function scheduleViz() {
  nextFrame("softShadows.visualize", () => {
    try { drawViz(); } catch (err) { console.error(`${MODULE_ID} | soft-shadows | visualize failed`, err); }
  });
}

function whyHard(source) {
  if (!setting("thisClient")) return "SoftOffClient";
  const d = source.data ?? {};
  if (!d.walls) return "SoftNoWalls";
  if ((d.angle ?? 360) < 360) return "SoftCone";
  if (d.disabled) return "SoftDisabled";
  const cfg = lightConfig(source);
  if (!cfg.on) return "SoftOff";
  if (!(cfg.size > 0)) return "SoftNoSize";
  if (!(sourceRadius(source) > 0)) return "SoftNoRadius";
  if (String(source[KEY]?.shapeInfo ?? "").startsWith("error")) return "SoftError";
  return "SoftNone";
}

function drawViz() {
  clearViz();
  if (!canvas?.ready || !game.user?.isGM || !visualized.size) return;
  const root = new PIXI.Container();
  root.eventMode = "none";
  const g = new PIXI.Graphics();
  root.addChild(g);
  const size = gridSize(), w = Math.max(2, size / 25);
  const L = k => game.i18n.localize(`PENUMBRA.SoftShadows.Visualize.${k}`);
  for (const source of lightSources()) {
    const id = source?.object?.document?.id;
    if (!id || !visualized.has(id) || source.object?.isPreview) continue;
    const st = source[KEY];
    const lightType = typeInForce(source.object.document);
    if (!st?.on) {
      const note = foundry.canvas?.containers?.PreciseText ?? PIXI.Text;
      const doc = source.object.document;
      const t = new note(L(whyHard(source)), { fontSize: Math.max(12, size / 6), fill: 0xff9090, stroke: 0x000000, strokeThickness: 3 });
      t.anchor?.set?.(0.5, 0);
      // Just under the light's dot, above its elevation label (other spots got covered by labels and outlines).
      t.position.set(doc.x, doc.y + size * 0.18);
      root.addChild(t);
      continue;
    }
    if (lightType === "point") g.lineStyle(w * 0.5, 0xffffff, 0.35).drawCircle(source.data.x, source.data.y, sourceRadius(source));
    if (st.hardShape?.points?.length) g.lineStyle(w, 0xff8800, 0.95).drawPolygon(st.hardShape.points);
    if (st.detectShape && st.detectShape !== st.hardShape && st.detectShape.points?.length) g.lineStyle(w * 0.6, 0x40ff80, 0.9).drawPolygon(st.detectShape.points);
    const spec = st.spec;
    if (spec && Math.hypot(spec.x - source.data.x, spec.y - source.data.y) < 2 * size && spec.bulb > 0) {
      g.lineStyle(w * 0.6, 0xffe600, 1).beginFill(0xffe600, 0.25).drawCircle(spec.x, spec.y, spec.bulb).endFill();
    }
  }
  if (canvas.interface) canvas.interface.addChild(root);
  viz.container = root;
}

/* -------------------------------------------- */
/*  Debug overlay                               */
/* -------------------------------------------- */

/** Source -> sprite showing its mask (red = blocked by full walls, green = limited). */
const debugSprites = new Map();

export function drawDebugSprite(source) {
  let sprite = debugSprites.get(source);
  if (!debug) {
    if (sprite) { sprite.destroy(); debugSprites.delete(source); }
    return;
  }
  const st = source[KEY];
  if (!st?.rt || !canvas.interface) return;
  if (!sprite || sprite.destroyed) {
    sprite = new PIXI.Sprite(st.rt);
    sprite.alpha = 0.45;
    sprite.eventMode = "none";
    // Only the light's circle matters (the mask's corners are never used).
    sprite.penumbraClip = sprite.addChild(new PIXI.Graphics());
    sprite.mask = sprite.penumbraClip;
    canvas.interface.addChild(sprite);
    debugSprites.set(source, sprite);
  }
  sprite.texture = st.rt;
  sprite.penumbraClip.clear().beginFill(0xffffff).drawCircle(st.rt.width / 2, st.rt.height / 2, st.rt.width / 2).endFill();
  sprite.position.set(st.rect[0], st.rect[1]);
  sprite.width = st.rect[2];
  sprite.height = st.rect[3];
  // Outlines: yellow = Foundry's hard polygon, cyan = the lit shape we gave the
  // light, thin white = each sweep from the bulb's rim.
  let g = sprite.penumbraOutlines;
  if (!g || g.destroyed) {
    g = new PIXI.Graphics();
    g.eventMode = "none";
    canvas.interface.addChild(g);
    sprite.penumbraOutlines = g;
    sprite.on("destroyed", () => g.destroy());
  }
  g.clear();
  const w = Math.max(1.5, gridSize() / 40);
  for (const sw of st.sweeps ?? []) if (sw.flat.length >= 6) g.lineStyle(w * 0.5, 0xffffff, 0.35).drawPolygon(sw.flat);
  const hard = st.hardShape ?? source.shape;
  if (hard?.points?.length >= 6) g.lineStyle(w, 0xffd400, 0.9).drawPolygon(hard.points);
  if (st.detectShape?.points?.length >= 6) g.lineStyle(w, 0x00e5ff, 0.9).drawPolygon(st.detectShape.points);
}

export function dropDebugSprite(source) {
  const sprite = debugSprites.get(source);
  if (sprite) { sprite.destroy(); debugSprites.delete(source); }
}

export function clearDebugSprites() {
  for (const s of debugSprites.values()) s.destroy();
  debugSprites.clear();
}
