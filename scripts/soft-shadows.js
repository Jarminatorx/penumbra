/**
 * Penumbra – Soft Shadows (feature of the merged module; was penumbra-soft-shadows 0.7.5)
 *
 * Real penumbrae, computed per pixel on the GPU, cheap enough to redo every
 * frame, so moving lights get moving soft shadows.
 *
 * Each light is a disc (its "bulb", radius = its bulb size). For a floor
 * point, the light reaching it is the fraction of that disc it can see. A
 * small mask texture per light holds that fraction; the light's own shaders
 * multiply their output by it.
 *
 * Walls: the edges Foundry's own sweep used for this light (source.shape.edges),
 * so doors, thresholds, wall heights and other modules agree with Foundry.
 * Finite shadows: with Wall Height tops, a wall below the light's bulb casts a
 * shadow only as long as its height allows (d·h / (H − h)); see lightHeights,
 * lightEdges and segmentOcclusion in soft-geometry.js.
 *
 * The mask is drawn in one pass from data shared by lights that see the same walls:
 * - one fan per wall from the light's centre; its fragment shader works out
 *   exactly how much of the disc that wall hides (additive blend);
 * - fills for closed rooms the light is outside of (fully dark).
 * Wall data is cached by content. A light moving among the same walls changes
 * only uniforms and redraws its mask: no CPU geometry, no shadow sweeps.
 * The maths and shaders are in soft-geometry.js (pure, Node/Chromium-tested).
 *
 * Shapes: source.shape becomes the light's full circle (drawn and seen
 * everywhere in range; the mask does the shadowing);
 * detection (testInsideLight) uses the area the bulb reaches; Foundry's hard
 * polygon is kept for its walls.
 *
 * Penumbra's own lights (Spot, Directional) are softened too. Their source
 * classes finish their own shapes (pool clip, parallel lit area) and then call
 * softHooks.finishShapes(source) themselves, and describe themselves through
 * a small protocol on the source (see softSpec): _penumbraSoftSpec(spec, cfg)
 * (bulb, heights, mask rect, ...), _penumbraClipShape(points) (detection and
 * lit area clipped to a spot's pool), static penumbraPotential + 
 * _penumbraPotentialUniforms() (how strongly the light lights a point, for
 * Bounce's emission and the soft vision edge), static penumbraSizeUnit = "deg" (bulb size as an angle).
 *
 * Settings: softShadows.* (see registerSettings). Per light:
 *   flags.penumbra.shadows = { mode, bulb, size, tint } on Ambient Lights and Tokens
 *   (was flags["penumbra-soft-shadows"].shadows; still read as a fallback).
 *
 * Targets Foundry v14 only.
 */

import { scalesFor } from "./motion.js";
import * as exposure from "./exposure.js";
import { getWallBounds, wallBoundsProvider } from "./compat/wall-bounds.js";
import { floorOf } from "./compat/enhanced-wall-height.js";
import { tokenHeight as tokenHeightOf } from "./follow.js";
import {
  buildWallGraph, locateLight, buildBuffers, buildHullBuffers, injectMask, segDist, stableMaskRect, FINITE_STEPS, splitAtCrossings,
  WEDGE_VERT, WEDGE_VERT_HULL, WEDGE_FRAG, FILL_VERT, FILL_FRAG, MAX_CONTAINING
} from "./soft-geometry.js";
import {
  MODULE_ID, LEGACY_IDS, makeLogger, readFlag, flagField, wrapPath, pxPerUnit, softHooks, lightKind, visualized, quality, debugOn, lightBlend, makeCompanion, placeCompanion, brightnessScale, applyFilterLevel, luminosityOf
} from "./shared.js";

const FEATURE = "softShadows";
const LEGACY_ID = LEGACY_IDS.softShadows;
const KEY = Symbol(`${MODULE_ID}.${FEATURE}`);
const CLASS_PATH = "foundry.canvas.sources.PointLightSource";
/** Full setting key for this feature. */
const S = k => `${FEATURE}.${k}`;

/* -------------------------------------------- */
/*  Debug logging                               */
/* -------------------------------------------- */

let debug = false;
const { log, logOnce } = makeLogger("soft-shadows", () => debug);

/* -------------------------------------------- */
/*  Settings                                    */
/* -------------------------------------------- */

/** Unsaved values from the open settings window (live preview), by full key. */
const preview = new Map();

/** A setting's value (short key, e.g. "lightSize"), the live preview winning over the saved value. */
function setting(key) {
  const full = S(key);
  return preview.has(full) ? preview.get(full) : game.settings.get(MODULE_ID, full);
}

const reinit = () => {
  if (canvas?.ready) canvas.perception.update({ initializeLighting: true });
};

/** Registered for every world, whether or not the feature is on (keeps values and the master toggle visible). */
export function registerSettings() {
  game.settings.register(MODULE_ID, S("enabled"), {
    name: "PENUMBRA.SoftShadows.Feature.Name",
    hint: "PENUMBRA.SoftShadows.Feature.Hint",
    scope: "world", config: true, type: Boolean, default: true, requiresReload: true
  });
  game.settings.register(MODULE_ID, S("thisClient"), {
    name: "PENUMBRA.SoftShadows.Enabled.Name",
    hint: "PENUMBRA.SoftShadows.Enabled.Hint",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: reinit
  });
  // The default bulb's diameter (0.27.0). lightSize (a radius, before) stays registered, hidden: a world
  // that changed it gets its diameter once (ready()).
  game.settings.register(MODULE_ID, S("bulbSize"), {
    name: "PENUMBRA.SoftShadows.LightSize.Name",
    hint: "PENUMBRA.SoftShadows.LightSize.Hint",
    scope: "world", config: true, type: Number, default: 0.5,
    range: { min: 0, max: 8, step: 0.05 },
    onChange: reinit
  });
  game.settings.register(MODULE_ID, S("lightSize"), { scope: "world", config: false, type: Number, default: 0.25 });
  game.settings.register(MODULE_ID, S("bulbMigrated"), { scope: "world", config: false, type: Boolean, default: false });
  game.settings.register(MODULE_ID, S("directionalSize"), {
    name: "PENUMBRA.SoftShadows.DirectionalSize.Name",
    hint: "PENUMBRA.SoftShadows.DirectionalSize.Hint",
    scope: "world", config: true, type: Number, default: 1,
    range: { min: 0, max: 20, step: 0.1 },
    onChange: reinit
  });
  game.settings.register(MODULE_ID, S("wallHeight"), {
    name: "PENUMBRA.SoftShadows.WallHeight.Name",
    hint: "PENUMBRA.SoftShadows.WallHeight.Hint",
    // No range: the settings window shows a weighted slider and an "Infinite" box for it (light-config.js).
    scope: "world", config: true, type: Number, default: 0,
    // 0.53.8: walls' shadows are cached by the walls (wallEpoch): a new default height redraws them (it didn't, until
    // a light or a wall changed: the setting seemed to do nothing).
    onChange: () => { wallEpoch++; reinit(); }
  });
  // Shadow Darkness is gone (0.52.0: shadows are all of a light's light kept out; Shadow Tint lifts them instead).
  // Kept registered, hidden, for the migration from the standalone module (it writes it).
  game.settings.register(MODULE_ID, S("shadowStrength"), { scope: "world", config: false, type: Number, default: 1 });
  // Keybindings can only be registered during init; inert while the feature is off.
  game.keybindings.register(MODULE_ID, "softShadowsToggle", {
    name: "PENUMBRA.SoftShadows.Toggle",
    editable: [{ key: "KeyS", modifiers: ["Shift", "Alt"] }],
    onDown: () => {
      if (!active) return false;
      const on = !game.settings.get(MODULE_ID, S("thisClient"));
      game.settings.set(MODULE_ID, S("thisClient"), on);
      ui.notifications?.info(game.i18n.localize(`PENUMBRA.SoftShadows.Toggled${on ? "On" : "Off"}`));
      return true;
    }
  });
}

/** The feature is on for this world: install everything (called during init). */
export function init() {
  debug = debugOn();
  Hooks.on("penumbraDebug", v => { debug = v; reinit(); });
  Hooks.on("penumbraQuality", reinit);
  // How lights combine changed (saved, or previewed in the settings window): every light's uniforms and blend again.
  const reblend = () => {
    syncCompanions();
    for (const src of canvas?.effects?.lightSources?.values?.() ?? []) { try { applyBrightness(src); } catch { /* not ours */ } }
    if (canvas?.ready) canvas.perception.update({ refreshLighting: true });
  };
  Hooks.on("penumbraLightBlend", reblend);
  Hooks.on("lightingRefresh", () => { try { syncCompanions(); } catch (err) { console.error(`${MODULE_ID} | soft-shadows | lights adding up`, err); } });
  Hooks.on("penumbraSettingsPreview", key => { if (!key || key === "general.lightBlend" || key === "general.brightnessAt") reblend(); });

  patchLightSource();
  exposure.init();
  patchDetection();
  patchFieldOutline();
  installHooks();
  softHooks.finishShapes = finishShapes;
  // For Bounce: a wall's bottom / top (Wall Height, the default wall height),
  // and a light's mask (where its own light reaches, softly).
  softHooks.wallBounds = wallBounds;
  // A light's lit area as Foundry's walls cut it (the drawn shape is widened to the whole circle when softened).
  softHooks.hardShapeOf = source => source?.[KEY]?.hardShape?.points ?? null;
  // 0.53.5: a light's short-wall shadow test (Bounce: that ground isn't lit, so Spread fades the lift into it).
  softHooks.lowShadowTest = source => lowShadowTest(source);
  // For Directional: is this light softened (else it counts door panels with heights itself)?
  softHooks.isSoft = source => { try { return shouldSoften(source); } catch { return false; } };
  // For gobos (0.38): a softened light's bulb, as set (no Breathe): { px } (a radius) for lamps and spotlights,
  // { deg } (an angular radius) for directional lights. Null when its shadows aren't soft.
  softHooks.bulbOf = source => {
    try {
      if (!source?.data || !shouldSoften(source)) return null;
      const cfg = lightConfig(source, { still: true });
      if (angularSize(source)) return { deg: cfg.size };
      // 0.50.34: and its height above its floor (px; null without one), for how a gobo softens with distance.
      const hz = lightHeights(source);
      const h = hz?.z != null ? (hz.z - hz.floor) * pxPerUnit() : null;
      return { px: Math.min(cfg.size * canvas.dimensions.size, 0.95 * sourceRadius(source)), h: h > 0 ? h : null };
    } catch { return null; }
  };
  softHooks.maskOf = source => {
    const st = source?.[KEY];
    return st?.on && st.rt && !st.rt.destroyed && st.rect ? { texture: st.rt, rect: st.rect, darkness: lightConfig(source).darkness } : null;
  };
  // For Bounce: when an edge last moved or appeared (any module, any cause), to wait for walls to settle.
  softHooks.edgesMovedAt = () => edgeMotion.lastMoved;
  // 0.53.9: what a light's walls depend on, for lights that keep their shapes while nothing changed (directional).
  softHooks.wallsKey = level => (level?.values ? `${levelSignature(level)}|${wallEpoch}|${Number(setting("wallHeight")) || 0}|${performance.now() - edgeMotion.lastMoved > MOVING_MS ? 0 : performance.now()}` : null);
  // For Bounce (0.52.0): a light's Shadow Tint, the sheet's live preview first ("" none).
  softHooks.shadowTintOf = source => { try { return lightConfig(source).tint ?? ""; } catch { return ""; } };
  active = true;
}

/** Whether init() ran (the feature is on): the light sheet only shows the section then. */
let active = false;
export const isActive = () => active;

/* -------------------------------------------- */
/*  Bulb ring: a dotted circle at a point light's bulb size                     */
/* -------------------------------------------- */

let ringGfx = null;
let ringFrame = 0;

/**
 * A directional light's ring (0.38): its angular size shown as the soft edge of a shadow this many squares behind
 * a wall (ring diameter = 2 × squares × tan(angular radius)). 1° is 0.35 squares across, 10° 3.5.
 */
export const DIRECTIONAL_RING_SQUARES = 10;

/**
 * A light's bulb ring radius in px (0: no soft shadows, or a spotlight's target). Point lights and spotlights:
 * their bulb (a point light's capped at 0.95 of its radius, as its shadows are); directional lights: see
 * DIRECTIONAL_RING_SQUARES. A drag copy counts too (its ring follows the drag).
 */
export function bulbRadiusOf(light) {
  const doc = light?.document;
  if (!active || !doc) return 0;
  const kind = lightKind(doc);
  if (kind === "target") return 0;
  // A light that's off may have no source: its settings are read from the document all the same.
  const source = light.lightSource ?? { object: light, data: { bright: doc.config?.bright, dim: doc.config?.dim } };
  const cfg = lightConfig(source);
  if (!cfg.on || !(cfg.size > 0)) return 0;
  const d = canvas.dimensions;
  if (kind === "directional") return DIRECTIONAL_RING_SQUARES * d.size * Math.tan(Math.min(cfg.size, 80) * Math.PI / 180);
  if (kind === "spot") return cfg.size * d.size;
  const radius = source.radius || Math.max(Number(doc.config?.bright) || 0, Number(doc.config?.dim) || 0) * (d.size / (d.distance || 1));
  return radius > 0 ? Math.min(cfg.size * d.size, 0.95 * radius) : cfg.size * d.size;
}

/** How strongly a light's ring shows: full while it's selected or dragged, else this. */
export const RING_UNSELECTED = 0.3;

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
  return !!(src && (src.active === false || src.data?.disabled));
}

/**
 * Bulb rings: a dotted circle at each point light's bulb size, GM only, while
 * the Lighting layer is active (where lights show). One Graphics on the
 * interface layer, in scene coordinates (not inside each light's own display
 * object, whose layout Foundry owns), redrawn at most once a frame.
 */
function drawBulbRings() {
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
    if (!doc || lightKind(doc) !== "spot") continue;
    const targetId = readFlag(doc, "spot")?.targetId;
    const target = targetId ? layer.get?.(targetId) ?? (layer.placeables ?? []).find(l => l.document?.id === targetId) : null;
    const copy = previewOf.get(doc.id);
    const shown = lamp.controlled || !!copy || !!target?.controlled || previewOf.has(targetId);
    if (!shown) continue;
    const src = (copy ?? lamp).lightSource;
    if (!src || src.active === false || src.data?.disabled) continue;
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

function installHooks() {
  // Dotted rings at point lights' bulb sizes (follow the sheet's live preview through lighting refreshes).
  for (const h of ["drawAmbientLight", "refreshAmbientLight", "deleteAmbientLight", "controlAmbientLight", "lightingRefresh", "canvasReady", "activateLightingLayer", "deactivateLightingLayer", "activateCanvasLayer"]) Hooks.on(h, drawBulbRings);
  Hooks.on("canvasTearDown", () => { ringGfx?.destroy(); ringGfx = null; sweepHandover(true); });
  // Tokens whose eyes clear a low wall's shadow are drawn into vision (revealEyes): drawn again as one moves or
  // changes height, while a directional light has low-wall shadows.
  Hooks.on("refreshToken", (token, flags) => {
    if (!(flags?.refreshPosition || flags?.refreshElevation || flags?.refreshSize)) return;
    for (const src of canvas?.effects?.lightSources?.values?.() ?? []) if (lowShadowTest(src)) { canvas.perception.update({ refreshVision: true }); return; }
  });
  // Anything that can change what a wall does without changing its edges (heights in its flags, the default
  // wall height): every light's static wall key goes stale.
  for (const h of ["createWall", "updateWall", "deleteWall"]) Hooks.on(h, () => { wallEpoch++; });
  Hooks.on("canvasTearDown", () => {
    clearViz();
    clearTimeout(viewTimer);
    viewTimer = null;
    stopDrawTicker();
    for (const cache of wallCaches.values()) destroyCache(cache);
    wallCaches.clear();
    for (const c of roomCaches.values()) destroyCache(c);
    roomCaches.clear();
    roomKeys.clear(); staticKeys.clear();
    for (const e of softVision.meshes.values()) { try { e.mesh.destroy(); e.geometry.destroy(); } catch { /* gone with the vision */ } }
    softVision.meshes.clear(); softVision.box = null; softVision.revealMeshes?.clear();
    wallEpoch++;
    edgeMotion.seen.clear(); edgeMotion.seeded = false;
    clearDebugSprites();
  });

  Hooks.on("renderSettingsConfig", (app, element) => {
    const root = element instanceof HTMLElement ? element : element?.[0];
    if (!root || root.dataset.penumbraSoftPreview) return;
    root.dataset.penumbraSoftPreview = "1";
    root.addEventListener("input", onSettingsInput);
    root.addEventListener("change", onSettingsInput);
  });
  Hooks.on("closeSettingsConfig", () => {
    if (!preview.size) return;
    if (preview.has(S("wallHeight"))) wallEpoch++;
    preview.clear();
    schedulePreviewRefresh();
  });

  // The Token sheet's Light tab gets the section here; the Ambient Light
  // sheet gets it from light-config.js (the compact Penumbra layout).
  Hooks.on("renderTokenConfig", (app, element) => injectTokenSheet(app, element));
  for (const hook of ["closeAmbientLightConfig", "closeTokenConfig"]) {
    Hooks.on(hook, app => {
      if (app?.document) previewOff.delete(app.document.uuid);
      if (app?.document && sheetPreview.delete(app.document.uuid)) refreshLights();
    });
  }
  // Flag-only updates don't re-initialize lights on their own.
  for (const hook of ["updateAmbientLight", "updateToken"]) {
    Hooks.on(hook, (doc, changes) => {
      if (foundry.utils.hasProperty(changes, `flags.${MODULE_ID}.${FLAG_KEY}`)) refreshLights();
    });
  }

  Hooks.on("lightingRefresh", () => { if (visualized.size) scheduleViz(); });
  Hooks.on("penumbraVisualize", () => scheduleViz());
  // View-following masks (directional lights) are redrawn when the view leaves them.
  Hooks.on("canvasPan", () => scheduleViewRefit());
  Hooks.on("canvasReady", () => {
    const ticker = canvas?.app?.ticker;
    if (!drawTickerOn && ticker) {
      ticker.add(flushDraws, null, (PIXI.UPDATE_PRIORITY?.LOW ?? -25) + 1);
      drawTickerOn = true;
    }
  });
}

/* -------------------------------------------- */
/*  Live preview of settings                    */
/* -------------------------------------------- */

/*
 * While the settings window is open, changing one of our fields applies it at
 * once (at most once per frame). Save keeps it (Foundry's onChange runs as
 * usual); closing without saving drops the preview and puts the saved values
 * back.
 */
const PREVIEW_KEYS = new Set(["thisClient", "bulbSize", "directionalSize", "wallHeight"].map(S));
let previewScheduled = false;

function schedulePreviewRefresh() {
  if (previewScheduled) return;
  previewScheduled = true;
  requestAnimationFrame(() => {
    previewScheduled = false;
    if (canvas?.ready) canvas.perception.update({ initializeLighting: true, refreshLighting: true, refreshVision: true });
  });
}

/** Value of a settings field (range-picker, number, checkbox, select). */
function fieldValue(el) {
  if (el.type === "checkbox") return !!el.checked;
  const v = el.value;
  if (typeof v === "number") return v;
  const n = Number(v);
  return v !== "" && Number.isFinite(n) ? n : v;
}

function onSettingsInput(event) {
  const el = event.target?.closest?.("[name]");
  const name = el?.getAttribute?.("name") ?? "";
  if (!name.startsWith(`${MODULE_ID}.`)) return;
  const key = name.slice(MODULE_ID.length + 1);
  if (!PREVIEW_KEYS.has(key)) return;
  let value = fieldValue(el);
  if (key === S("bulbSize") || key === S("directionalSize") || key === S("wallHeight")) value = Math.max(0, Number(value) || 0);
  if (preview.get(key) === value) return;
  preview.set(key, value);
  if (key === S("wallHeight")) wallEpoch++;
  schedulePreviewRefresh();
}

/* -------------------------------------------- */
/*  Per-light config                            */
/* -------------------------------------------- */

/*
 * Each Ambient Light and each Token (for its own light) can override the
 * world defaults, in one flags object:
 *   flags.penumbra.shadows = { mode, bulb, size, tint }
 *   mode: "default" (follow the world setting) | "on" | "off"
 *   size: bulb radius in grid units, or null (default)
 *   tint: Shadow Tint, "#rrggbb" or "" (0.52.0; darkness, before, is no longer read)
 * Lights with soft shadows off behave exactly as in core Foundry; in the
 * a viewer sees them lit inside their own (hard) shape.
 */
const FLAG_KEY = "shadows";

/** Unsaved values from an open light / token sheet (live preview), by document uuid. */
const sheetPreview = new Map();

function lightDocument(source) {
  const doc = source?.object?.document;
  return doc?.documentName === "AmbientLight" || doc?.documentName === "Token" ? doc : null;
}

/** The stored per-light flags (merged module first, then the standalone module's). */
const storedFlags = doc => readFlag(doc, FLAG_KEY, LEGACY_ID) ?? null;

/** True for lights whose bulb size is an angle (directional): the class says so, or the document is one. */
function angularSize(source) {
  return source?.constructor?.penumbraSizeUnit === "deg" || lightKind(lightDocument(source)) === "directional";
}

/**
 * This light's effective config: { on, size, darkness, mode }. size is in grid
 * units, or in degrees (angular radius) for directional lights.
 */
/** A point light's bulb radius (grid units) from its flags: its diameter halved, an older radius, or the world's. */
function bulbFromFlags(f) {
  const n = v => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  return n(f?.bulb) !== null ? n(f.bulb) / 2 : n(f?.size) !== null ? n(f.size) : (Number(setting("bulbSize")) || 0) / 2;
}

/** The smallest bulb (0.39): a radius in grid units (lamps, spotlights), an angular radius (directional lights). */
export const MIN_BULB = 0.01, MIN_BULB_DEG = 0.02;

/** A Shadow Tint value as "#rrggbb", or "" (none: blank, or black). */
export function tintOf(v) {
  const t = typeof v === "string" ? v.trim().toLowerCase() : "";
  return /^#[0-9a-f]{6}$/.test(t) && t !== "#000000" ? t : "";
}

/** still: without Breathe's swing (a gobo's blur follows the bulb as set, not every step of a breath). */
function lightConfig(source, { still = false } = {}) {
  const doc = lightDocument(source);
  const f = (doc && (sheetPreview.get(doc.uuid) ?? storedFlags(doc))) ?? {};
  const angular = angularSize(source);
  const mode = ["on", "off"].includes(f.mode) ? f.mode : "default";
  const num = (v, dflt) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? dflt : Number(v));
  const cfg = {
    mode,
    on: mode !== "off",
    // × breathe (motion.js): the penumbra widens and tightens.
    // Bulb: a radius from here on. Point lights and spotlights give a diameter (`bulb`, 0.27.0; an older
    // `size` was a radius); directional lights an angle (`size`, degrees).
    // At least a tiny bulb (0.39): 0 used to switch the light's soft shadows off (back to Foundry's hard ones, which
    // look nothing like the soft ones); now it's the sharpest soft shadow, a touch sharper than the smallest step.
    size: Math.max(angular ? MIN_BULB_DEG : MIN_BULB, Math.max(0, angular ? num(f.size, Number(setting("directionalSize")) || 0) : bulbFromFlags(f)) * (doc && !still ? scalesFor(doc).bulb : 1)),
    // 0.52.0: always 1 (Shadow Darkness removed: below 1 it let a light's light through walls).
    darkness: 1,
    // Shadow Tint (0.52.0): a colour lifting this light's shade (drawn by Bounce's Simple method), "" none.
    tint: tintOf(f.tint)
  };
  // A source may fix some of it (Bounce: its walls always stop it fully).
  const own = typeof source?._penumbraSoftOverrides === "function" ? source._penumbraSoftOverrides(cfg) : null;
  return own ? { ...cfg, ...own } : cfg;
}

/**
 * The Penumbra – Soft Shadows section for a light or token sheet, as a
 * fieldset element in the compact Penumbra style (see light-config.js). Its
 * fields are named after the flags, so the sheet saves them; edits preview
 * live while the sheet is open and are dropped on close.
 * @param {object} ui  helpers from light-config.js ({ row, select, number, tip, help })
 */
export function buildSheetSection(doc, ui) {
  const f = storedFlags(doc) ?? {};
  const L = k => game.i18n.localize(`PENUMBRA.SoftShadows.Sheet.${k}`);
  const angular = lightKind(doc) === "directional";
  const size = angular
    ? { label: L("AngularSize"), hint: L("AngularSizeHint"), max: 20, step: 0.1, placeholder: setting("directionalSize"), unit: "°" }
    : { label: L("Size"), hint: L("SizeHint"), max: 8, step: 0.05, placeholder: setting("bulbSize"), unit: L("SizeUnit") };
  // Point lights: a diameter (an older radius shows doubled; saving writes the diameter).
  const sizeKey = angular ? "size" : "bulb";
  const sizeVal = angular ? f.size : (f.bulb ?? (f.size === null || f.size === undefined || f.size === "" ? null : Number(f.size) * 2));
  const val = v => (v === null || v === undefined ? "" : v);
  const fieldset = document.createElement("fieldset");
  fieldset.className = "pn-section pn-soft-shadows";
  fieldset.dataset.pnKey = "pn:shadows";
  fieldset.innerHTML = `
    <legend><i class="fa-solid fa-circle-half-stroke pn-icon"></i>${L("Legend")}</legend>
    <div class="pn-grid">
      ${ui.row(L("Mode"), L("ModeHint"), ui.select(flagField(`${FLAG_KEY}.mode`), f.mode === "off" ? "off" : "default",
        [["default", L("On")], ["off", L("Off")]]))}
      ${ui.row(size.label, size.hint, ui.range(flagField(`${FLAG_KEY}.${sizeKey}`), val(sizeVal), 0, size.max, size.step, size.unit, { placeholder: size.placeholder }), { cls: "pn-needs-on" })}
      ${ui.row(L("Tint"), L("TintHint"), tintField(flagField(`${FLAG_KEY}.tint`), tintOf(f.tint), L("TintNone")), { cls: "pn-tint-row" })}
    </div>
    <p class="pn-note pn-cone-note" hidden><i class="fa-solid fa-circle-info"></i>${L("ConeNote")}</p>`;

  // Live preview while the sheet is open; dim the size / darkness rows when off.
  const mode = fieldset.querySelector("select");
  const sync = () => {
    const on = mode.value !== "off";
    for (const r of fieldset.querySelectorAll(".pn-needs-on")) r.classList.toggle("pn-na", !on);
  };
  const onEdit = () => {
    sync();
    if (previewOff.has(doc.uuid)) return;   // the sheet's Preview is off: show the saved values
    sheetPreview.set(doc.uuid, readSheet(fieldset, tintRow));
    refreshLights();
  };
  // The Shadow Tint field: the light sheet moves it to Light Appearance (0.52.2), so it's watched where it is.
  const tintRow = fieldset.querySelector(`[name="${flagField(`${FLAG_KEY}.tint`)}"]`);
  // 0.52.1: also once the event is done, so a colour picker's own value (set after its swatch's event) is read.
  const onEditSoon = () => { onEdit(); setTimeout(onEdit, 0); };
  fieldset.addEventListener("input", onEditSoon);
  fieldset.addEventListener("change", onEditSoon);
  // Moved out of the section, its events no longer pass through it.
  for (const t of ["input", "change"]) tintRow?.addEventListener(t, ev => { if (!fieldset.contains(tintRow)) onEditSoon(ev); });
  sync();
  return fieldset;
}

/** Shadow Tint's colour field: core's <color-picker> when there is one (blank = none), else text and a swatch. */
function tintField(name, value, none) {
  if (globalThis.customElements?.get?.("color-picker")) return `<color-picker name="${name}" value="${value}" placeholder="${none}"></color-picker>`;
  return `<input type="text" name="${name}" value="${value}" placeholder="${none}">`;
}

/** Sheets whose Preview switch is off (light-config.js): no live preview from them. */
const previewOff = new Set();

/** The light sheet's Preview switch: off drops this sheet's live preview (the saved values show). */
export function setSheetPreview(doc, on) {
  if (!doc?.uuid) return;
  if (on) previewOff.delete(doc.uuid);
  else { previewOff.add(doc.uuid); sheetPreview.delete(doc.uuid); }
  refreshLights();
}

/** Read our fields from a sheet section (for the live preview). */
function readSheet(root, tintRow = null) {
  const get = k => root.querySelector(`[name="${flagField(`${FLAG_KEY}.${k}`)}"]`) ?? (k === "tint" ? tintRow : null);
  const num = el => (el && el.value !== "" && Number.isFinite(Number(el.value)) ? Number(el.value) : null);
  // Shadow Tint: core's <color-picker> (its own value; else its text box, else its swatch) or the plain text box.
  const tintEl = get("tint");
  const parts = tintEl?.querySelectorAll?.("input") ?? [];
  const typed = [...parts].find(i => i.type === "text")?.value, swatch = [...parts].find(i => i.type === "color")?.value;
  const own = typeof tintEl?.value === "string" ? tintEl.value : "";
  return { mode: get("mode")?.value ?? "default", size: num(get("size")), bulb: num(get("bulb")), tint: own || typed || swatch || "" };
}

function refreshLights() {
  if (canvas?.ready) canvas.perception.update({ initializeLighting: true, refreshLighting: true, refreshVision: true });
}

/** UI helpers for the token sheet: the compact layout's, when light-config.js has registered them. */
let sheetUI = null;
export function setSheetUI(ui) { sheetUI = ui; }

/** Add the section to the Token sheet's Light tab. */
function injectTokenSheet(app, element) {
  try {
    const doc = app.document;
    if (!doc || !game.user.isGM || !sheetUI) return;
    const root = element instanceof HTMLElement ? element : element?.[0];
    if (!root || root.querySelector("fieldset.pn-soft-shadows")) return;
    const section = buildSheetSection(doc, sheetUI);
    const target = root.querySelector('.tab[data-tab="light"]');
    if (target) target.append(section);
    else {
      const form = root.tagName === "FORM" ? root : root.querySelector("form") ?? root;
      const footer = form.querySelector(":scope > footer, .form-footer");
      if (footer) footer.before(section);
      else form.append(section);
    }
    sheetUI.finish?.(app, root, section);
    app.setPosition?.({ height: "auto" });
  } catch (err) {
    console.error(`${MODULE_ID} | soft-shadows | failed to add the Penumbra section to the token sheet`, err);
  }
}

/* -------------------------------------------- */
/*  Patching                                    */
/* -------------------------------------------- */

const missing = path => console.warn(`${MODULE_ID} | soft-shadows | ${path} not found; that part of soft shadows is off.`);

/** Wrap a PointLightSource method. */
function wrap(cls, method, fn) {
  return wrapPath(`${CLASS_PATH}.prototype.${method}`, fn, missing);
}

function patchLightSource() {
  const cls = foundry.canvas?.sources?.PointLightSource;
  if (!cls) {
    console.error(`${MODULE_ID} | soft-shadows | PointLightSource not found; soft shadows disabled.`);
    return;
  }

  // Shapes. Foundry's shape decides where the light is drawn
  // and where observers can see; it would cut every penumbra at the hard edge
  // and turn the umbra into fog. So:
  // - source.shape = the light's full circle: drawn everywhere in range; the
  //   mask darkens the light in its shadows, so the shadow seen is the soft
  //   one (what a viewer sees lit: the soft vision edge, withVisionShapes);
  // - detection (testInsideLight) = the area some part of the bulb reaches,
  //   so tokens in a penumbra are visible and tokens in an umbra are not;
  // - the hard polygon is kept for its walls (the mask's edges).
  wrap(cls, "_createShapes", function (wrapped, ...args) {
    const result = wrapped(...args);
    // Spot and Directional finish their own shapes first, then call finishShapes.
    if (!this.constructor.penumbraFinishesShapes) finishShapes(this);
    return result;
  });

  // Swap each layer's shader class for one that multiplies by the mask.
  wrap(cls, "_configureShaders", function (wrapped, ...args) {
    const shaders = wrapped(...args);
    for (const k of Object.keys(shaders ?? {})) shaders[k] = maskShaderFor(shaders[k]);
    return shaders;
  });

  // Render mesh: the light's full circle, so the penumbra can pass the hard
  // edge. source.shape (vision, detection) stays Foundry's hard polygon.
  wrap(cls, "_updateGeometry", function (wrapped, ...args) {
    if (!shouldSoften(this) || !this.shape || this[KEY]?.hardShape) return wrapped(...args);
    const hard = this.shape;
    this.shape = circleShape(hard, this.data.x, this.data.y, sourceRadius(this));
    try { return wrapped(...args); }
    finally { this.shape = hard; }
  });

  // v14 creates layer shaders when it draws the meshes (after initialize),
  // starting from defaultUniforms. Make sure each mesh gets a mask-aware shader
  // and the mask uniforms, and keep them on every uniform refresh.
  wrap(cls, "_drawMesh", function (wrapped, layerId, ...args) {
    const mesh = wrapped(layerId, ...args);
    try { ensureMaskShader(this, layerId, mesh); }
    catch (err) { console.error(`${MODULE_ID} | soft-shadows | failed to patch a light mesh`, err); }
    return mesh;
  });
  wrap(cls, "_updateCommonUniforms", function (wrapped, shader, ...args) {
    const result = wrapped(shader, ...args);
    try { if (shader?.uniforms && "penumbraEnabled" in shader.uniforms) applyMaskUniforms(this, [shader]); }
    catch (err) { console.error(`${MODULE_ID} | soft-shadows | failed to set mask uniforms`, err); }
    return result;
  });

  // Once shaders and meshes are set up for the new position, draw the mask.
  wrap(cls, "initialize", function (wrapped, ...args) {
    const result = wrapped(...args);
    try { updateMask(this); } catch (err) { fail(this, err); }
    return result;
  });

  wrap(cls, "destroy", function (wrapped, ...args) {
    try { releaseMask(this); } catch (err) { console.error(MODULE_ID, err); }
    return wrapped(...args);
  });
}

/**
 * Detection ("is this point lit?") uses the bulb's reach, not the full
 * circle: a token in a penumbra is revealed, a token in an umbra is not.
 */
/*
 * A directional light's low-wall shadows and tokens' eyes (0.52.7). Foundry asks "is this point lit?" for points on
 * a token, with an elevation; the token whose footprint holds the point at that elevation gives its eye (Wall
 * Height's losHeight, else its height, as Follow reads it): hidden only while its eyes are under the shadow's top.
 * No such token: the elevation as given. api.softShadows.lowWallLog(true) logs each test that lands in one.
 */
const lightTest = { elevation: null, log: false };
/**
 * The eye of the token Foundry is testing a point of (0.52.8: Foundry v14 tests a token at its elevation + half its
 * own height, e.g. 2.5 ft for a 1x1 token on a 5 ft grid, never at its feet): the token whose footprint holds the point
 * and whose height span holds the elevation; its eye is its elevation + its height (Wall Height's, else its size).
 * None: the elevation as given.
 */
function eyeAt(x, y, elevation) {
  if (!Number.isFinite(elevation)) return undefined;
  const dist = Number(canvas?.dimensions?.distance) || 5;
  for (const t of canvas?.tokens?.placeables ?? []) {
    const d = t?.document;
    if (!d) continue;
    const w = t.w ?? (Number(d.width) || 1) * canvas.dimensions.size, h = t.h ?? (Number(d.height) || 1) * canvas.dimensions.size;
    if (x < d.x - 0.5 || y < d.y - 0.5 || x > d.x + w + 0.5 || y > d.y + h + 0.5) continue;
    const base = Number(d.elevation) || 0;
    let tall = 0;
    try { tall = tokenHeightOf(d); } catch { tall = 0; }
    const span = Math.max(tall, Math.max(Number(d.width) || 1, Number(d.height) || 1) * dist);
    if (elevation < base - 1e-6 || elevation > base + span + 1e-6) continue;
    return base + (tall > 0 ? tall : span);
  }
  return elevation;
}
function lowWallHides(test, x, y) {
  if (!test || !test(x, y)) return false;
  const passed = lightTest.elevation, eye = eyeAt(x, y, passed);
  const hidden = test(x, y, eye);
  if (lightTest.log) console.log(`${MODULE_ID} | soft-shadows | low-wall shadow test at ${Math.round(x)},${Math.round(y)}: elevation passed ${passed}, eye ${eye}, ${hidden ? "hidden" : "lit (eyes above the shadow)"}`);
  return hidden;
}

/**
 * A light's short-wall shadow test (x, y[, z]) → in shadow, or null when it has none: a directional light's quads
 * (directional.js lowWallShadows), a lamp's or spotlight's walls below its bulb (0.53.3, inPointShadow). Without z:
 * on the floor (a directional light: anywhere in the shadow's footprint).
 */
function lowShadowTest(src) {
  const holes = src?._penumbraHoles;
  if (holes?.length && typeof softHooks.inLowWallShadow === "function") return (x, y, z) => softHooks.inLowWallShadow(holes, x, y, z);
  const p = src?.[KEY]?.lowWalls;
  if (p?.walls?.length) return (x, y, z) => inPointShadow(p, x, y, z);
  return null;
}

/**
 * Is (x, y) at height z (scene units; the floor when not given) in the shadow of a wall below a lamp's bulb (0.53.3)?
 * The line from the bulb (lx, ly, H) to the point crosses the wall a share u of the way: the ray over its top comes
 * down to H + (top − H) ÷ u at the point, the one under a hanging wall's bottom to H + (bottom − H) ÷ u. In shadow
 * between the two. `holes`: { lx, ly, H, floor, walls: [{ ax, ay, bx, by, top, bottom }] } (heights in scene units).
 */
export function inPointShadow(holes, x, y, z) {
  const { lx, ly, H, floor } = holes;
  const zz = Number.isFinite(z) ? z : floor, dx = x - lx, dy = y - ly;
  // 0.53.11: only the walls in this point's direction from the light (angle bins, built once per light): Bounce
  // tests every lit cell of a lamp (thousands) against every short wall near it (hundreds on a big scene: ~20 ms a
  // lamp, each replan).
  const list = holes.walls.length > 24 ? pointShadowBins(holes)[binOf(Math.atan2(dy, dx))] : holes.walls;
  for (const w of list) {
    const ex = w.bx - w.ax, ey = w.by - w.ay, den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-9) continue;
    const qx = w.ax - lx, qy = w.ay - ly;
    const u = (qx * ey - qy * ex) / den, s = (qx * dy - qy * dx) / den;
    if (!(u > 1e-6 && u < 1 - 1e-6 && s >= 0 && s <= 1)) continue;
    const ceil = Number.isFinite(w.top) ? H + (w.top - H) / u : Infinity;
    const base = Number.isFinite(w.bottom) ? H + (w.bottom - H) / u : -Infinity;
    if (zz < ceil && zz >= base) return true;
  }
  return false;
}
const SHADOW_BINS = 512;
const binOf = a => Math.min(SHADOW_BINS - 1, Math.max(0, Math.floor(((a + Math.PI) / (2 * Math.PI)) * SHADOW_BINS)));
/** Each wall in every angle bin it spans as seen from the light (a bin either side, for rounding). */
function pointShadowBins(holes) {
  if (holes._bins) return holes._bins;
  const bins = Array.from({ length: SHADOW_BINS }, () => []);
  const { lx, ly } = holes;
  for (const w of holes.walls) {
    let a0 = Math.atan2(w.ay - ly, w.ax - lx);
    const a1 = Math.atan2(w.by - ly, w.bx - lx);
    let span = a1 - a0;
    if (span > Math.PI) span -= 2 * Math.PI;
    if (span < -Math.PI) span += 2 * Math.PI;
    if (span < 0) { a0 = a1; span = -span; }
    const b0 = binOf(a0), n = Math.min(SHADOW_BINS, Math.ceil((span / (2 * Math.PI)) * SHADOW_BINS) + 2);
    for (let k = -1; k < n; k++) bins[(b0 + k + SHADOW_BINS) % SHADOW_BINS].push(w);
  }
  Object.defineProperty(holes, "_bins", { value: bins, enumerable: false, configurable: true });
  return bins;
}

function patchDetection() {
  const withDetectShapes = function (wrapped, ...args) {
    // The elevation Foundry tests at (a point's own, or the next argument: a number or { elevation }).
    const p = args[0], o = args[1];
    lightTest.elevation = Number.isFinite(p?.elevation) ? p.elevation : Number.isFinite(o) ? o : Number.isFinite(o?.elevation) ? o.elevation : null;
    const swapped = [];
    for (const src of canvas.effects?.lightSources?.values?.() ?? []) {
      const detect = src?.[KEY]?.detectShape;
      if (!detect || src.shape === detect) continue;
      swapped.push([src, src.shape]);
      src.shape = detect;
    }
    try { return wrapped(...args); }
    finally { for (const [src, wide] of swapped) src.shape = wide; }
  };
  wrapPath("foundry.canvas.groups.EffectsCanvasGroup.prototype.testInsideLight", withDetectShapes, path => logOnce(`nopath-${path}`, `${path} not found; not wrapped`));
  // What a viewer sees as lit (0.50.33): Foundry draws each light's shape into the vision mask. A softened light's
  // shape is its whole circle (drawn there, the mask does the shadowing), so behind walls counted as lit: a token
  // saw a spotlight's floor through a wall. The vision mask now gets the area the bulb really reaches.
  const V = "foundry.canvas.groups.CanvasVisibility.prototype";
  const warn = path => console.warn(`${MODULE_ID} | soft-shadows | ${path} not found: what tokens see lit may reach past walls`);
  visionPatched = wrapPath(`${V}.refreshVisibility`, withVisionShapes, warn);
  wrapPath(`${V}.refresh`, withVisionShapes, path => logOnce(`nopath-${path}`, `${path} not found; not wrapped`));
}

/*
 * Soft vision edge (0.50.39). Foundry's fog shader reads how much of a point is seen as an amount (its vision
 * texture's red: mix(fog, scene, v)), but every light draws its shape into it at full strength, so the view
 * stopped at a line where the soft shadow ended (fog on one side, the scene at the other). A softened light now
 * draws its lit area (detectShape: where any of its bulb reaches, the same area as before) with its own light
 * amount from its mask instead: seeing fades out across its soft shadow into the fog. Nothing is seen that wasn't
 * before; tokens are detected as before (testInsideLight). Only lights that don't provide vision (those draw into
 * Foundry's mask, a cut-out) and aren't drag copies; Foundry draws nothing of their own for them (an empty shape),
 * and the meshes sit in vision.light (MAX, under Foundry's sight mask, so walls still hide). Redrawn only with
 * Foundry's vision (and when a light's mask is drawn again).
 */
const softVision = { box: null, meshes: new Map(), programs: new Map() };
const SOFT_VISION_VERT = `
precision highp float;
attribute vec2 aVertexPosition;
uniform mat3 projectionMatrix;
uniform mat3 translationMatrix;
varying vec2 vWorld;
void main() {
  vWorld = aVertexPosition;
  gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0);
}`;
const SOFT_VISION_FRAG = potential => `
precision highp float;
varying vec2 vWorld;
uniform sampler2D uMask;
uniform vec4 uRect;
uniform float uFall;     // 0.50.42: a point light's own falloff counts too (1), or not (directional, spotlights: 0)
uniform vec2 uCenter;
uniform vec2 uRadii;     // bright, dim (px)
uniform float uAtten;    // its Attenuation
uniform float uPot;      // 0.50.44: a spotlight's beam counts too (its potential, as the light itself fades)
uniform vec4 uLightRect; // the light's bounding square, world px (its potential's uv)
uniform vec3 uToward;    // 0.52.4: towards the light: a point (z 1: a lamp's bulb) or a direction (z 0: a directional light)
uniform float uNudge;    // one mask texel, world px
${potential?.glsl ?? "float penumbraPotential(vec2 uv) { return 1.0; }"}
void main() {
  // 0.52.4: the mask read one texel towards the light. Its texels straddle each wall line, so a point on the lit side
  // read part shadow: a thin strip along every wall only partly seen, stored in the fog as a black line (changing
  // with zoom as the fog texture is resampled). Real shadows still start at the wall.
  vec2 dl = uToward.z > 0.5 ? uToward.xy - vWorld : uToward.xy;
  float ln = length(dl);
  vec2 at = ln > 1e-3 ? vWorld + dl / ln * min(uNudge, uToward.z > 0.5 ? ln : uNudge) : vWorld;
  vec2 q = (at - uRect.xy) / uRect.zw;
  float lit = 1.0;
  if (uFall > 0.5) {
    // How much of the light is left at its edge, as Foundry draws it: Attenuation 0 a hard edge, 1 fading over the
    // whole radius (Bounce's emission reads it the same way). Seeing fades with it, so a lamp's light fades into
    // the fog instead of ending at a circle.
    float d = length(vWorld - uCenter) / max(uRadii.y, 1e-3);
    float a = clamp(uAtten, 0.02, 1.0);
    lit *= 1.0 - smoothstep(1.0 - a, 1.0, d);
  }
  if (uPot > 0.5) lit *= clamp(penumbraPotential((vWorld - uLightRect.xy) / uLightRect.zw), 0.0, 1.0);
  if (q.x >= 0.0 && q.y >= 0.0 && q.x <= 1.0 && q.y <= 1.0) {
    vec4 m = texture2D(uMask, q);
    // 0.50.44: times (was =, which threw the lamp's falloff away: a lamp was fully seen out to its radius, a hard arc).
    lit *= (1.0 - m.r) * (1.0 - clamp(2.0 * m.g - 1.0, 0.0, 1.0)) * (1.0 - m.b);
  }
  // 0.50.44: seen as much as it's lit (was fully seen from half lit): dimly lit floor gives way to the fog, so no
  // band of seen-but-dark floor darker than the explored fog beside it, nor a pale veil of half-explored fog.
  gl_FragColor = vec4(clamp(lit, 0.0, 1.0), 0.0, 0.0, 1.0);
}`;

/** Does this light draw its soft amount into Foundry's vision (not its shape)? */
function softVisionFor(src) {
  const st = src?.[KEY];
  return !!(st?.on && st.rt && !st.rt.destroyed && st.rect && st.detectShape?.points?.length >= 6 && !src.data?.vision && !src.isPreview && src.active !== false);
}

/** The soft vision meshes in Foundry's vision container, one per light it applies to (made, kept, dropped). */
function syncSoftVision(vision = canvas?.visibility?.vision) {
  const light = vision?.light;
  if (!light || light.destroyed) return 0;
  if (!softVision.box || softVision.box.destroyed || softVision.box.parent !== light) {
    softVision.meshes.clear();
    softVision.box = new PIXI.Container();
    softVision.box.name = `${MODULE_ID}-soft-vision`;
    const at = light.children.indexOf(light.cached);
    if (at >= 0) light.addChildAt(softVision.box, at + 1); else light.addChild(softVision.box);
  }
  const blend = PIXI.BLEND_MODES.MAX_COLOR ?? PIXI.BLEND_MODES.ADD;
  const keep = new Set();
  for (const src of canvas.effects?.lightSources?.values?.() ?? []) {
    if (src?.hasActiveLayer === false) continue;
    if (!softVisionFor(src)) continue;
    const st = src[KEY], pts = st.detectShape.points;
    keep.add(src);
    const kind = sourceKind(src);
    const pot = kind === "spot" ? src.constructor.penumbraPotential : null;
    const pkey = pot?.key ?? "none";
    let program = softVision.programs.get(pkey);
    if (!program) { program = PIXI.Program.from(SOFT_VISION_VERT, SOFT_VISION_FRAG(pot), `penumbra-soft-vision-${pkey}`); softVision.programs.set(pkey, program); }
    let e = softVision.meshes.get(src);
    if (!e || e.mesh.destroyed || e.points !== pts || e.pkey !== pkey || e.inset !== VISION_INSET) {
      if (e) { e.mesh.destroy(); e.geometry.destroy(); }
      // Pulled in off the walls it stops at (0.51.4): the shape's edge lies on the wall line, so a token seeing
      // that wall from the far side saw it as a faint lit line round a dark room.
      const flat = [], idx = [];
      for (const piece of insetPieces(pts, VISION_INSET)) {
        const base = flat.length / 2;
        for (const t of PIXI.utils.earcut(piece)) idx.push(base + t);
        flat.push(...piece);
      }
      const geometry = new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array(flat), 2)
        .addIndex(flat.length / 2 > 65535 ? new Uint32Array(idx) : new Uint16Array(idx));
      const mesh = new PIXI.Mesh(geometry, new PIXI.Shader(program, { uMask: st.rt, uRect: new Float32Array(st.rect), uFall: 0, uCenter: new Float32Array(2), uRadii: new Float32Array(2), uAtten: 0.5, uPot: 0, uLightRect: new Float32Array(4), uToward: new Float32Array(3), uNudge: 0, ...(pot?.uniforms ?? {}) }));
      mesh.blendMode = blend;
      softVision.box.addChild(mesh);
      e = { mesh, geometry, points: pts, pkey, inset: VISION_INSET };
      softVision.meshes.set(src, e);
    }
    const u = e.mesh.shader.uniforms;
    u.uMask = st.rt; u.uRect = st.rect;
    // Towards the light (0.52.4): a directional light's direction, else its bulb.
    const fd = st.spec?.farDir;
    if (fd) { u.uToward[0] = fd[0]; u.uToward[1] = fd[1]; u.uToward[2] = 0; }
    else { u.uToward[0] = Number(st.spec?.x ?? src.data?.x) || 0; u.uToward[1] = Number(st.spec?.y ?? src.data?.y) || 0; u.uToward[2] = 1; }
    u.uNudge = VISION_NUDGE * (st.rect[2] / Math.max(1, st.rt.width || 1));
    // Plain point lights (an Ambient Light's or a token's): their falloff. Spotlights fade by their own beam, a
    // directional light lights everything evenly.
    const plain = !angularSize(src) && kind !== "spot" && kind !== "bounce";
    u.uPot = pot ? 1 : 0;
    if (pot) {
      const r = sourceRadius(src), d = src.data ?? {};
      u.uLightRect[0] = d.x - r; u.uLightRect[1] = d.y - r; u.uLightRect[2] = 2 * r; u.uLightRect[3] = 2 * r;
      try { Object.assign(u, src._penumbraPotentialUniforms?.() ?? {}); } catch { u.uPot = 0; }
    }
    u.uFall = plain ? 1 : 0;
    if (plain) {
      const d = src.data ?? {}, r = sourceRadius(src);
      u.uCenter[0] = d.x; u.uCenter[1] = d.y;
      u.uRadii[0] = Math.min(r, Number(d.bright) || 0); u.uRadii[1] = r;
      u.uAtten = Number.isFinite(Number(d.attenuation)) ? Number(d.attenuation) : 0.5;
    }
  }
  for (const [src, e] of softVision.meshes) {
    if (keep.has(src)) continue;
    e.mesh.destroy(); e.geometry.destroy();
    softVision.meshes.delete(src);
  }
  revealEyes(keep);
  return keep.size;
}

/**
 * Tokens whose eyes clear a low wall's shadow (0.52.8): Foundry counts them as seen, but the floor under them is in
 * shadow, so not seen, and Foundry drew its fog over them (a name over a black patch). Their footprints are drawn into
 * vision: each token standing in a softened directional light's low-wall shadow (its middle on the floor) whose eye
 * is above it there, within that light's reach. Foundry's line of sight still applies (the sight mask).
 */
const REVEAL_VERT = `
precision highp float;
attribute vec2 aVertexPosition;
attribute vec2 aTextureCoord;
uniform mat3 projectionMatrix;
uniform mat3 translationMatrix;
varying vec2 vUv;
void main() {
  vUv = aTextureCoord;
  gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0);
}`;
// Seen as much as the token's picture is solid (its alpha), so the token is cut out by its own shape (0.52.9).
const REVEAL_FRAG = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uSampler;
void main() { gl_FragColor = vec4(texture2D(uSampler, vUv).a, 0.0, 0.0, 1.0); }`;

/** The four corners of a token's picture (its mesh: anchor, scale, rotation, mirroring) in canvas coordinates, or null. */
function tokenPictureCorners(t) {
  const m = t?.mesh, tex = m?.texture;
  if (!m || m.destroyed || !tex?.valid || !tex.orig) return null;
  try { m.transform?.updateLocalTransform?.(); } catch { /* none */ }
  const lt = m.transform?.localTransform ?? m.localTransform;
  if (!lt) return null;
  const w = tex.orig.width, h = tex.orig.height, ax = m.anchor?.x ?? 0, ay = m.anchor?.y ?? 0;
  const out = [];
  for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
    const p = lt.apply({ x: (u - ax) * w, y: (v - ay) * h });
    out.push(p.x, p.y);
  }
  return out;
}

let REVEAL_ON = true;
function revealEyes(lights) {
  // 0.53.3: drawn into Foundry's light preview, which it hides while it records explored fog: a token walking through
  // shade was stamped into the fog as it went (a blobby trail of its picture).
  const box = canvas?.visibility?.vision?.light?.preview ?? softVision.box;
  if (!REVEAL_ON) lights = [];
  softVision.revealMeshes ??= new Map();
  const keep = new Set();
  const size = canvas.dimensions?.size ?? 100;
  const blend = PIXI.BLEND_MODES.MAX_COLOR ?? PIXI.BLEND_MODES.ADD;
  for (const src of lights) {
    const test = lowShadowTest(src), detect = src[KEY]?.detectShape;
    if (!test || !detect) continue;
    for (const t of canvas.tokens?.placeables ?? []) {
      const d = t?.document;
      if (!d || d.hidden || keep.has(t)) continue;
      const w = t.w ?? (Number(d.width) || 1) * size, h = t.h ?? (Number(d.height) || 1) * size;
      const cx = d.x + w / 2, cy = d.y + h / 2;
      if (!test(cx, cy)) continue;
      const eye = eyeAt(cx, cy, Number(d.elevation) || 0);
      if (test(cx, cy, eye)) continue;
      lightTest.elevation = Number(d.elevation) || 0;
      if (!detect.contains(cx, cy)) continue;
      // Its picture's own shape (alpha); its square if it has no picture to read.
      const corners = tokenPictureCorners(t), tex = t.mesh?.texture;
      const pos = new Float32Array(corners ?? [d.x, d.y, d.x + w, d.y, d.x + w, d.y + h, d.x, d.y + h]);
      const uvs = corners && tex?._uvs?.uvsFloat32 ? new Float32Array(tex._uvs.uvsFloat32) : new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
      let e = softVision.revealMeshes.get(t);
      if (!e || e.mesh.destroyed || e.mesh.parent !== box) {
        e?.mesh?.destroy?.();
        softVision.revealProgram ??= PIXI.Program.from(REVEAL_VERT, REVEAL_FRAG, "penumbra-reveal-eyes");
        const geometry = new PIXI.Geometry().addAttribute("aVertexPosition", pos, 2).addAttribute("aTextureCoord", uvs, 2).addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
        const mesh = new PIXI.Mesh(geometry, new PIXI.Shader(softVision.revealProgram, { uSampler: corners ? tex : PIXI.Texture.WHITE }));
        mesh.blendMode = blend;
        box.addChild(mesh);
        e = { mesh };
        softVision.revealMeshes.set(t, e);
      } else {
        e.mesh.geometry.getBuffer("aVertexPosition").update(pos);
        e.mesh.geometry.getBuffer("aTextureCoord").update(uvs);
        e.mesh.shader.uniforms.uSampler = corners ? tex : PIXI.Texture.WHITE;
      }
      keep.add(t);
    }
  }
  for (const [t, e] of softVision.revealMeshes) {
    if (keep.has(t)) continue;
    try { e.mesh.destroy({ children: true }); e.mesh.geometry?.destroy(); } catch { /* gone */ }
    softVision.revealMeshes.delete(t);
  }
  softVision.revealed = keep.size;
}

/** How far the soft vision edge reads the mask towards the light, in mask texels (0.52.4; api.softShadows.visionNudge). */
let VISION_NUDGE = 1;

/** How far (px) the soft vision shape is pulled in off walls (0.52.2: changeable for testing, api.softShadows.visionInset). */
let VISION_INSET = 1.5;

/** A polygon pulled in by `by` px (Clipper offset): its pieces (a narrow neck may split it); itself if that fails. */
function insetPieces(points, by) {
  const C = globalThis.ClipperLib;
  if (!C?.ClipperOffset || !(by > 0) || !(points?.length >= 6)) return [points];
  try {
    const S = 100, path = [];
    for (let i = 0; i < points.length; i += 2) path.push({ X: Math.round(points[i] * S), Y: Math.round(points[i + 1] * S) });
    const co = new C.ClipperOffset(2, 0.25 * S);
    co.AddPath(path, C.JoinType.jtMiter, C.EndType.etClosedPolygon);
    const out = new C.Paths();
    co.Execute(out, -by * S);
    const outer = C.Clipper.Orientation(path);
    const pieces = out.filter(q => q.length >= 3 && C.Clipper.Orientation(q) === outer).map(q => q.flatMap(v => [v.X / S, v.Y / S]));
    return pieces.length ? pieces : [];
  } catch { return [points]; }
}

/** An empty shape standing in for a light's own in Foundry's vision drawing (its soft amount is drawn instead). */
function emptyLike(shape) {
  const e = new PIXI.Polygon([]);
  if (shape?.surfaceExposure) e.surfaceExposure = shape.surfaceExposure;
  return e;
}

let offShape = null;

/** Foundry's vision drawing: softened lights draw nothing of their own (their soft amount is drawn), others as before. */
function withVisionShapes(wrapped, ...args) {
  try { syncSoftVision(); } catch (err) { logOnce("softvision", `soft vision edge failed: ${err.message}`); for (const e of softVision.meshes.values()) e.mesh.visible = false; softVision.meshes.clear(); }
  const swapped = [];
  for (const src of canvas.effects?.lightSources?.values?.() ?? []) {
    // 0.50.43: a light that's off draws nothing into what tokens see. Foundry draws every light whose layers are still
    // marked active, and a directional light switched off kept its illumination layer marked active (and its shape,
    // the scene's lit area): tokens went on seeing and exploring the whole map with no light on, until the scene was
    // drawn again.
    if (src && !src.isGlobal && (src.active === false || src.data?.disabled) && src.shape) {
      swapped.push([src, src.shape]);
      src.shape = offShape ??= new PIXI.Polygon([]);
      continue;
    }
    const st = src?.[KEY];
    const detect = st?.detectShape;
    if (!detect || src.shape === detect) continue;
    swapped.push([src, src.shape]);
    src.shape = softVision.meshes.has(src) ? (st.emptyShape ??= emptyLike(detect)) : detect;
    if (src.shape !== detect && st.emptyShape.surfaceExposure !== detect.surfaceExposure) st.emptyShape.surfaceExposure = detect.surfaceExposure;
  }
  try { return wrapped(...args); }
  finally { for (const [src, wide] of swapped) src.shape = wide; }
}
let visionPatched = false;

/**
 * The light's outline on the Lighting layer (core draws its shape: with soft shadows that's the wide circle every
 * shadow is drawn into, 0.48): drawn from the shape that counts as lit instead, so it shows where the shadows are,
 * as with soft shadows off.
 */
function patchFieldOutline() {
  wrapPath("foundry.canvas.placeables.AmbientLight.prototype._refreshField", function (wrapped, ...args) {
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
  }, path => logOnce(`nopath-${path}`, `${path} not found; not wrapped`));
  // Selecting or releasing a light draws its outline again.
  Hooks.on("controlAmbientLight", light => { try { light?.renderFlags?.set?.({ refreshField: true }); } catch { /* gone */ } });
}

/* -------------------------------------------- */
/*  Shapes and the per-source spec              */
/* -------------------------------------------- */

/**
 * After the light's hard shape exists (Foundry's sweep, and for Spot /
 * Directional their own pool clip or parallel shape): keep it for its walls,
 * give the light its wide "lit" shape (drawn and seen everywhere in range; the
 * mask does the shadowing) and its detection shape.
 */
function finishShapes(source) {
  const st = (source[KEY] ??= {});
  st.hardShape = null;
  st.detectShape = null;
  st.emptyShape = null;
  st.shapeInfo = "hard";
  st.sweeps = null;
  st.spec = null;
  if (source.shape && shouldSoften(source)) {
    try {
      const t0 = performance.now();
      const hard = source.shape;
      const spec = st.spec = softSpec(source);
      let detect = hard, mode = "hard";
      if (spec.detect !== "hard") ({ shape: detect, mode } = detectShapeFor(source, hard, spec));
      // A directional light's reach (0.50.38): its lit area from the edges of its disc too.
      else if (source._penumbraReach?.length >= 6) {
        detect = shapeLike(hard, source._penumbraReach); mode = "reach (parallel)";
        // 0.52.4: a directional light's low-wall shadows aren't lit for the rules (a token in one stays hidden).
        const holes = source._penumbraHoles;
        if (holes?.length && typeof softHooks.inLowWallShadow === "function") {
          const base = detect.contains.bind(detect);
          detect.contains = (x, y) => base(x, y) && !lowWallHides(lowShadowTest(source), x, y);
          mode += ` −${holes.length} low-wall shadows`;
        }
      }
      let lit = spec.lit;
      if (!lit) {
        lit = [];
        for (let i = 0; i < 96; i++) {
          const t = 2 * Math.PI * i / 96;
          lit.push(source.data.x + spec.radius * Math.cos(t), source.data.y + spec.radius * Math.sin(t));
        }
      }
      // A spotlight's lit area and detection stop at its pool.
      if (typeof source._penumbraClipShape === "function") {
        lit = source._penumbraClipShape(lit);
        if (detect !== hard) detect = shapeLike(hard, source._penumbraClipShape(detect.points));
      }
      // 0.53.3: lamps and spotlights too (the user: all lights work the same way): their short-wall shadows, cast from
      // the bulb's place and height (st.lowWalls, from the mask's walls), aren't lit for the rules; tokens whose eyes
      // clear them are. Read when tested, so a mask redrawn later is followed.
      if (!source._penumbraReach) {
        if (detect === hard) detect = shapeLike(hard, hard.points);
        const base = detect.contains.bind(detect);
        detect.contains = (x, y) => base(x, y) && !lowWallHides(lowShadowTest(source), x, y);
      }
      st.hardShape = hard;
      st.detectShape = detect;
      source.shape = shapeLike(hard, lit);
      const ms = performance.now() - t0;
      st.shapeInfo = `${spec.lit ? "rect" : "circle"}, detect ${mode} ${ms.toFixed(1)}ms`;
      perf.shapes++; perf.shapeMs += ms;
      const p = (st.perf ??= { n: 0, ms: 0, max: 0, last: 0, shapeMs: 0, shapes: 0 });
      p.shapes++; p.shapeMs += ms;
    } catch (err) {
      st.shapeInfo = `error: ${err.message}`;
      console.error(`${MODULE_ID} | soft-shadows | failed to widen the light's shape; kept the hard one`, err);
    }
  } else if (source.shape?.points?.length >= 6 && !source.object?._penumbraDir) {
    // Not softened: Slow Doors' height-carrying light blockers (a moving door's panels) are kept out of
    // Foundry's sweep for Soft Shadows to draw. Without it they'd block nothing, so they cut the hard shape here.
    try { cutForHeightEdges(source); }
    catch (err) { console.error(`${MODULE_ID} | soft-shadows | failed to cut a hard light by door panels`, err); }
  }
}

/**
 * Edges carrying heights (edge.heightBounds: Slow Doors' moving door panels, the wall over a doorway) that a
 * light without soft shadows should stop at: standing on its floor, in range, blocking light, not glass. A
 * raised one (light passes under) or glass is left out: a hard shape can't show part of a wall.
 */
export function heightBlockers(edges, floor, x, y, range) {
  const NONE = SENSE().NONE ?? 0;
  const out = [];
  for (const e of edges ?? []) {
    const own = edgeHeightBounds(e);
    if (!own || !e?.a || !e?.b || passesLight(e) || (e.light ?? NONE) === NONE) continue;
    if (own.bottom > floor + 0.01) continue;
    if (segDist(x, y, e.a.x, e.a.y, e.b.x, e.b.y) >= range) continue;
    out.push(e);
  }
  return out;
}

/**
 * A light polygon (flat points, star-shaped around x, y) less the shadows of `edges` seen from x, y: a wedge
 * behind each, out to `far`. The piece around the light is kept. Unchanged with no edges or no ClipperLib.
 */
export function cutPolygon(points, x, y, edges, far, Clipper = globalThis.ClipperLib) {
  if (!edges?.length || !Clipper || !(points?.length >= 6)) return points;
  const SC = 100;
  const path = pts => { const p = []; for (let i = 0; i + 1 < pts.length; i += 2) p.push({ X: Math.round(pts[i] * SC), Y: Math.round(pts[i + 1] * SC) }); return p; };
  const wedges = [];
  for (const e of edges) {
    const ax = e.a.x - x, ay = e.a.y - y, bx = e.b.x - x, by = e.b.y - y;
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (!(la > 0.5 && lb > 0.5) || Math.abs(ax * by - ay * bx) < 1e-6) continue;   // through the light, or edge-on
    const k = far * 2;
    const w = [e.a.x, e.a.y, e.b.x, e.b.y, x + bx / lb * k, y + by / lb * k, x + ax / la * k, y + ay / la * k];
    const p = path(w);
    if (!Clipper.Clipper.Orientation(p)) p.reverse();
    wedges.push(p);
  }
  if (!wedges.length) return points;
  const c = new Clipper.Clipper();
  c.AddPath(path(points), Clipper.PolyType.ptSubject, true);
  c.AddPaths(wedges, Clipper.PolyType.ptClip, true);
  const sol = new Clipper.Paths();
  c.Execute(Clipper.ClipType.ctDifference, sol, Clipper.PolyFillType.pftNonZero, Clipper.PolyFillType.pftNonZero);
  const rings = sol.filter(r => r.length >= 3 && Clipper.Clipper.Orientation(r));
  if (!rings.length) return points;
  const at = { X: Math.round(x * SC), Y: Math.round(y * SC) };
  const ring = rings.find(r => Clipper.Clipper.PointInPolygon(at, r) !== 0)
    ?? rings.reduce((a, r) => (Math.abs(Clipper.Clipper.Area(r)) > Math.abs(Clipper.Clipper.Area(a)) ? r : a));
  return ring.flatMap(q => [q.X / SC, q.Y / SC]);
}

/** A light without soft shadows: its hard shape cut by the door panels it should stop at (heightBlockers). */
function cutForHeightEdges(source) {
  const level = source.level?.edges ?? canvas.edges;
  if (!level?.values) return;
  const spec = softSpec(source);
  const r = sourceRadius(source);
  const blockers = heightBlockers(level.values(), spec.heights?.floor ?? 0, source.data.x, source.data.y, r);
  if (!blockers.length) return;
  const pts = cutPolygon(source.shape.points, source.data.x, source.data.y, blockers, r);
  if (pts !== source.shape.points) source.shape = shapeLike(source.shape, pts);
  (source[KEY] ??= {}).shapeInfo = `hard, cut by ${blockers.length} door panel(s)`;
}

/**
 * How Soft Shadows sees a light. Defaults (an ordinary light): bulb at the
 * light's position and height, mask over its bounding square, potential =
 * full to the bright radius then fading. A source may adjust it with
 * _penumbraSoftSpec(spec, cfg) (Spot: floor at the target; Directional: a
 * bulb far away, mask over the scene).
 * - x, y: bulb centre (px); bulb: its radius (px); range: walls further than
 *   this from the bulb are ignored; radius: the light's radius (lit circle)
 * - heights: { z, floor } elevations (z null = walls full height)
 * - rect: mask rect [x, y, w, h] (world px); maxTexels: mask resolution cap
 * - lit: flat points of the lit shape (default: the light's circle)
 * - detect: "reach" (union of sweeps from the bulb's rim) | "hard"
 * - hull: coverage from wall hulls (far lights); skipBounds: ignore scene bounds
 * - followView: the mask covers only the part of rect in view (plus a margin),
 *   at about screen density, and is redrawn when the view leaves it or the
 *   zoom changes (directional lights: rect is the whole scene, far too big
 *   for one sharp texture)
 */
function softSpec(source) {
  const cfg = lightConfig(source);
  const x = source.data.x, y = source.data.y, r = sourceRadius(source);
  const base = {
    x, y, radius: r, range: r,
    bulb: Math.min(cfg.size * canvas.dimensions.size, 0.95 * r),
    heights: lightHeights(source),
    rect: [x - r, y - r, 2 * r, 2 * r], maxTexels: maskMaxTexels(),
    lit: null, detect: "reach", hull: false, skipBounds: false
  };
  if (typeof source._penumbraSoftSpec !== "function") return base;
  const spec = { ...base, ...source._penumbraSoftSpec(base, cfg) };
  return spec.followView ? fitToView(spec) : spec;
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
const viz = { container: null, scheduled: false };

function clearViz() {
  viz.container?.parent?.removeChild(viz.container);
  viz.container?.destroy({ children: true });
  viz.container = null;
}

function scheduleViz() {
  if (viz.scheduled || !canvas?.app?.ticker) return;
  viz.scheduled = true;
  canvas.app.ticker.addOnce(() => {
    viz.scheduled = false;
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
  const size = canvas.dimensions.size, w = Math.max(2, size / 25);
  const L = k => game.i18n.localize(`PENUMBRA.SoftShadows.Visualize.${k}`);
  for (const source of canvas.effects?.lightSources?.values?.() ?? []) {
    const id = source?.object?.document?.id;
    if (!id || !visualized.has(id) || source.object?.isPreview) continue;
    const st = source[KEY];
    const kind = lightKind(source.object.document);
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
    if (kind === "point") g.lineStyle(w * 0.5, 0xffffff, 0.35).drawCircle(source.data.x, source.data.y, sourceRadius(source));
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
/*  View-fitted masks (followView)              */
/* -------------------------------------------- */

const VIEW_MARGIN = 0.35;   // of the screen, each side
const ZOOM_SLACK = 1.3;     // redraw when the zoom changes by more than this factor

/** The world rect in view (margin as a fraction of the screen each side), zoom and density; null without a view. */
function viewRect(margin = 0) {
  const stage = canvas?.stage, renderer = canvas?.app?.renderer, screen = renderer?.screen;
  const zoom = stage?.scale?.x;
  if (!(zoom > 0) || !screen?.width || !stage.pivot) return null;
  const w = screen.width / zoom, h = screen.height / zoom;
  return {
    x: stage.pivot.x - w * (0.5 + margin), y: stage.pivot.y - h * (0.5 + margin),
    width: w * (1 + 2 * margin), height: h * (1 + 2 * margin),
    zoom, density: zoom * (renderer.resolution || 1)
  };
}

function intersect([ax, ay, aw, ah], r) {
  const x0 = Math.max(ax, r.x), y0 = Math.max(ay, r.y);
  const x1 = Math.min(ax + aw, r.x + r.width), y1 = Math.min(ay + ah, r.y + r.height);
  return x1 > x0 && y1 > y0 ? [x0, y0, x1 - x0, y1 - y0] : null;
}

/** Narrow a followView spec's rect to the view; keeps the full rect as spec.fullRect. */
function fitToView(spec) {
  const v = viewRect(VIEW_MARGIN);
  if (!v) return spec;
  const fullRect = spec.rect;
  const rect = intersect(fullRect, v);
  // Nothing of it in view: a coarse mask of the whole thing (redrawn once it's in view).
  if (!rect) return { ...spec, fullRect, view: { zoom: v.zoom, rect: null } };
  const want = Math.ceil(Math.max(rect[2], rect[3]) * v.density);
  return { ...spec, fullRect, rect, maxTexels: Math.max(256, Math.min(spec.maxTexels, want)), view: { zoom: v.zoom, rect } };
}

/** Whether a followView mask no longer fits the view (moved out of it, or zoom changed). */
function viewStale(spec) {
  const v = viewRect(0);
  if (!v || !spec?.view) return false;
  const ratio = v.zoom / spec.view.zoom;
  const slack = quality().zoomSlack ?? ZOOM_SLACK;
  if (ratio > slack || ratio < 1 / slack) return true;
  const needed = intersect(spec.fullRect, v);
  if (!needed) return false;
  if (!spec.view.rect) return true;
  const [x, y, w, h] = spec.view.rect, eps = 1;
  return needed[0] < x - eps || needed[1] < y - eps || needed[0] + needed[2] > x + w + eps || needed[1] + needed[3] > y + h + eps;
}

let viewTimer = null;

/**
 * During and after a pan / zoom: redraw followView masks that no longer fit
 * the view. Throttled (not debounced), so a long drag doesn't run past the
 * mask's margin (outside its mask a light is unshadowed).
 */
function scheduleViewRefit() {
  if (viewTimer) return;
  viewTimer = setTimeout(() => {
    viewTimer = null;
    for (const source of canvas?.effects?.lightSources?.values?.() ?? []) {
      const st = source?.[KEY];
      if (!st?.on || !st.spec?.followView || !viewStale(st.spec)) continue;
      try {
        st.spec = softSpec(source);
        updateMask(source);
      } catch (err) { fail(source, err); }
    }
  }, 100);
}

/* -------------------------------------------- */
/*  Lit shape                                   */
/* -------------------------------------------- */

/** Bulb radius in px for a source (from its spec). */
function bulbRadius(source) {
  return (source[KEY]?.spec ?? softSpec(source)).bulb;
}

const SHAPE_SAMPLES = 8;

/**
 * Largest mask side, from the client's quality setting (1024 / 2048 / 4096).
 * A mask never gets more than one texel per scene pixel. (Was a fixed 1024:
 * big lights, spotlights over a wide area especially, came out blocky.)
 */
function maskMaxTexels() {
  return quality().softMask;
}

function polyArea(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) a += pts[j] * pts[i + 1] - pts[i] * pts[j + 1];
  return Math.abs(a) / 2;
}

/*
 * The detection shape costs SHAPE_SAMPLES + 1 of Foundry's sweeps (a
 * spotlight's re-aim or a moving door re-initializes its light every frame).
 * So: the same hard shape and bulb as last time, the same detection shape;
 * a new one at most every DETECT_MIN_MS, the last state always computed
 * shortly after (trailing), so tokens' visibility catches up.
 */
const DETECT_MIN_MS = 100;
function hardKey(hard, spec) {
  const P = hard.points ?? [];
  let h = 0;
  for (let i = 0; i < P.length; i++) h = (h * 31 + Math.round(P[i] * 4)) | 0;
  return `${P.length}|${h}|${Math.round(spec.x)},${Math.round(spec.y)},${Math.round(spec.bulb)},${Math.round(spec.radius)}`;
}
function detectShapeFor(source, hard, spec) {
  const st = source[KEY];
  const key = hardKey(hard, spec);
  const dc = st.detectCache;
  if (dc?.key === key) { perf.sweepsSkipped++; return { shape: dc.shape, mode: `${dc.mode} (kept)` }; }
  const now = performance.now();
  if (dc && now - dc.at < DETECT_MIN_MS) {
    perf.sweepsSkipped++;
    clearTimeout(st.detectTimer);
    st.detectTimer = setTimeout(() => {
      if (source.destroyed || st.hardShape !== hard || !st.spec) return;
      try {
        const out = litShape(source, hard, st.spec);
        let detect = out.shape;
        if (typeof source._penumbraClipShape === "function" && detect !== hard) detect = shapeLike(hard, source._penumbraClipShape(detect.points));
        st.detectCache = { key, shape: detect, mode: out.mode, at: performance.now() };
        st.detectShape = detect;
      } catch (err) { console.error(`${MODULE_ID} | soft-shadows | detection shape failed`, err); }
    }, DETECT_MIN_MS);
    return { shape: dc.shape, mode: `${dc.mode} (throttled)` };
  }
  const out = litShape(source, hard, spec);
  st.detectCache = { key, shape: out.shape, mode: out.mode, at: now };
  return out;
}

/**
 * The area where some part of the bulb is visible: the union of Foundry's own
 * sweeps from the light's centre and from SHAPE_SAMPLES points on the bulb's
 * rim (pulled in so none is behind a wall), clipped to the light's circle.
 * Sampling only misses slivers at the outer edge of a penumbra, where the
 * light is close to zero anyway. Returns a polygon of the hard shape's class
 * (same origin, config and edges).
 */
function litShape(source, hard, spec) {
  const x = source.data.x, y = source.data.y, r = sourceRadius(source);
  const bulb = spec.bulb;
  const Clipper = globalThis.ClipperLib;
  const Backend = hard.constructor;
  if (!Clipper) return { shape: hard, mode: "hard (no ClipperLib)" };
  if (typeof Backend?.create !== "function" || typeof source._getPolygonConfiguration !== "function") {
    return { shape: hard, mode: "hard (no polygon backend)" };
  }
  // Each rim point sits on its own ray from the centre, pulled in to 0.9 of
  // the distance to the hard polygon's edge along that ray: never behind a
  // wall, but a wall close on one side doesn't shrink the rim on the others.
  // (The hard polygon is star-shaped around the centre.)
  const reach = theta => {
    const dx = Math.cos(theta), dy = Math.sin(theta), P = hard.points;
    let tMin = Infinity;
    for (let i = 0, j = P.length - 2; i < P.length; j = i, i += 2) {
      const ax = P[j] - x, ay = P[j + 1] - y, ex = P[i] - P[j], ey = P[i + 1] - P[j + 1];
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const t = (ax * ey - ay * ex) / den, u = (ax * dy - ay * dx) / den;
      if (t > 1e-6 && u >= -1e-9 && u <= 1 + 1e-9) tMin = Math.min(tMin, t);
    }
    return tMin;
  };
  const SC = 100;   // Clipper works in integers: 0.01 px
  const toPath = pts => {
    const path = [];
    for (let i = 0; i + 1 < pts.length; i += 2) path.push({ X: Math.round(pts[i] * SC), Y: Math.round(pts[i + 1] * SC) });
    if (!Clipper.Clipper.Orientation(path)) path.reverse();
    return path;
  };
  const paths = [toPath(hard.points)];
  const cfg = source._getPolygonConfiguration();
  const sweeps = [];
  for (let i = 0; i < SHAPE_SAMPLES; i++) {
    const t = 2 * Math.PI * (i + 0.5) / SHAPE_SAMPLES;
    const rim = Math.min(bulb, 0.9 * reach(t));
    if (!(rim > 0.5)) continue;
    const o = { x: x + rim * Math.cos(t), y: y + rim * Math.sin(t) };
    const poly = Backend.create(o, { ...cfg });
    // What Foundry actually swept from: its origin, size and wall count (diagnose).
    sweeps.push({
      asked: [Math.round(o.x), Math.round(o.y)], rim: Math.round(rim),
      origin: poly?.origin ? [Math.round(poly.origin.x), Math.round(poly.origin.y)] : null,
      points: (poly?.points?.length ?? 0) / 2,
      area: Math.round(polyArea(poly?.points ?? [])),
      edges: poly?.edges?.size ?? poly?.edges?.length ?? null,
      flat: poly?.points ? [...poly.points] : []
    });
    if (poly?.points?.length >= 6) paths.push(toPath(poly.points));
  }
  if (source[KEY]) source[KEY].sweeps = sweeps;
  const NZ = Clipper.PolyFillType.pftNonZero;
  const union = new Clipper.Paths();
  const c = new Clipper.Clipper();
  c.AddPaths(paths, Clipper.PolyType.ptSubject, true);
  c.Execute(Clipper.ClipType.ctUnion, union, NZ, NZ);
  // Clip to the light's circle (sweeps from rim points reach past it).
  const circle = [];
  for (let i = 0; i < 96; i++) {
    const t = 2 * Math.PI * i / 96;
    circle.push(x + r * Math.cos(t), y + r * Math.sin(t));
  }
  const clipped = new Clipper.Paths();
  const c2 = new Clipper.Clipper();
  c2.AddPaths(union, Clipper.PolyType.ptSubject, true);
  c2.AddPath(toPath(circle), Clipper.PolyType.ptClip, true);
  c2.Execute(Clipper.ClipType.ctIntersection, clipped, NZ, NZ);
  // The outer ring (largest area). Holes, if any, are dropped: they're umbra,
  // which the mask keeps dark anyway.
  let best = null, bestArea = 0;
  for (const path of clipped) {
    const a = Math.abs(Clipper.Clipper.Area(path));
    if (a > bestArea) { best = path; bestArea = a; }
  }
  if (!best) return { shape: hard, mode: "hard (empty union)" };
  const points = [];
  for (const p of best) points.push(p.X / SC, p.Y / SC);
  if (points.length < 6 || !points.every(Number.isFinite)) return { shape: hard, mode: "hard (bad union)" };
  return { shape: shapeLike(hard, points), mode: `union ${paths.length}` };
}

/**
 * A polygon with these points, as a real instance of the hard shape's class
 * (so its own private state is initialised), carrying the hard shape's origin,
 * config and edges.
 */
function shapeLike(hard, points) {
  const Backend = hard.constructor;
  let shape;
  try { shape = new Backend(points); }
  catch { shape = Object.create(Object.getPrototypeOf(hard)); }
  for (const [k, v] of Object.entries(hard)) {
    if (k === "points" || k === "bounds" || k === "_isPositive") continue;
    try { shape[k] = v; } catch { /* read-only */ }
  }
  shape.points = points;
  try { if (Object.prototype.hasOwnProperty.call(hard, "bounds")) shape.bounds = shape.getBounds(); } catch { /* computed */ }
  return shape;
}

let warned = false;
function fail(source, err) {
  console.error(`${MODULE_ID} | soft-shadows | failed for light source ${source?.sourceId}`, err);
  try { setEnabled(source, false); } catch { /* ignore */ }
  if (!warned) ui.notifications?.warn(game.i18n.localize("PENUMBRA.SoftShadows.Error"));
  warned = true;
}

/* -------------------------------------------- */
/*  Which lights                                */
/* -------------------------------------------- */

function sourceRadius(source) {
  const d = source.data ?? {};
  return source.radius || Math.max(d.bright ?? 0, d.dim ?? 0);
}

function shouldSoften(source) {
  if (!setting("thisClient")) return false;
  const d = source.data ?? {};
  if (!d.walls || d.disabled) return false;
  if (!(sourceRadius(source) > 0)) return false;
  // Spike limit: only full-circle lights (an emission cone needs its own mesh).
  if ((d.angle ?? 360) < 360) return false;
  const cfg = lightConfig(source);
  return cfg.on && cfg.size > 0;
}

/** A polygon of the light's full circle, of the same class as its hard shape. */
function circleShape(hard, x, y, r, n = 64) {
  const points = [];
  for (let i = 0; i < n; i++) {
    const t = 2 * Math.PI * i / n;
    points.push(x + r * Math.cos(t), y + r * Math.sin(t));
  }
  const shape = new PIXI.Polygon(points);
  // Some code reads these off source polygons.
  shape.origin = hard.origin;
  shape.config = hard.config;
  return shape;
}

/* -------------------------------------------- */
/*  Wall data                                   */
/* -------------------------------------------- */

/*
 * Which walls block a light is Foundry's call, not ours: open doors, proximity
 * and distance thresholds, one-way walls, wall heights / levels and other
 * modules (Wall Height, Slow Doors) all feed into it. So we take the edges
 * Foundry's own sweep used for this light's hard polygon (source.shape.edges,
 * already filtered for this light), and fall back to the level's edges with
 * our own filter only if the polygon doesn't expose them.
 *
 * Wall data is cached by content: lights that see the same set of walls (a
 * light moving inside a room, several lights in one area) share one graph and
 * one set of GPU buffers.
 */

/** Signature -> cache, most recently used last. */
const wallCaches = new Map();
const MAX_CACHES = 24;

const SENSE = () => CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES ?? {};

/* Heights (finite shadows) --------------------------------------------- */

/**
 * The Wall placeable behind an edge, if any. v14 wall edges have no `object`
 * and an id of the form "wall.<Wall id>", so look the Wall up by that id.
 */
function wallPlaceable(edge) {
  if (!edge) return null;
  const direct = edge.object ?? edge.wall ?? null;
  if (direct?.document) return direct;
  const raw = typeof edge.id === "string" ? edge.id : null;
  if (!raw) return null;
  return canvas.walls?.get?.(raw.startsWith("wall.") ? raw.slice(5) : raw) ?? null;
}

/** The Wall document behind an edge, if any. */
function wallDocument(edge) {
  const placeable = wallPlaceable(edge);
  if (placeable?.document) return placeable.document;
  const raw = typeof edge?.id === "string" ? edge.id : null;
  return raw ? canvas.scene?.walls?.get?.(raw.startsWith("wall.") ? raw.slice(5) : raw) ?? null : null;
}

/**
 * Wall bounds in elevation units: {bottom, top}, ±Infinity when unbounded,
 * and where they came from (`from`), through the shared adapter
 * (compat/wall-bounds.js, as Enhanced Wall Height reads them): Wall Height's
 * flags while Wall Height is active, else none (walls are full height, as
 * Foundry's own sweep has them). 0.50.1: Levels' and Wall Height's old flags,
 * and WallHeight.getSourceElevationBounds (meant for tokens and Levels
 * ranges, not walls), are no longer read.
 * v14 core has no wall height. A wall with no top gets the world's default
 * wall height (softShadows.wallHeight, if > 0) above its bottom, or above
 * `floor` (the light's floor) when it has no bottom either.
 */
function wallBounds(edge, floor = 0) {
  const own = edgeHeightBounds(edge);
  if (own) {
    // An open top: as tall as the wall the edge belongs to (its own top, or the default wall height).
    const top = Number.isFinite(own.top) ? own.top : docWallBounds(edge, floor).top;
    return { bottom: own.bottom, top, from: "edge.heightBounds", doc: true };
  }
  return docWallBounds(edge, floor);
}

/**
 * An edge's own heights (Slow Doors 1.22+: the open part of a rising,
 * sinking, garage or iris door while it moves, and the wall above an open
 * doorway): `edge.heightBounds = { bottom, top }`, absolute elevations in
 * scene units, top Infinity = as tall as the wall behind it. Such edges stop
 * light only, belong to the door's Wall, and are kept out of Foundry's sweeps
 * (so they're never in a source's polygon edges: lightEdges adds them).
 * Null for any other edge.
 */
/** An edge that lets light through though it carries heights (glass: edge.lightFilter, shared conventions §2). */
export function passesLight(edge) {
  return !!edge?.lightFilter && typeof edge.lightFilter === "object";
}

function edgeHeightBounds(edge) {
  const hb = edge?.heightBounds;
  if (!hb || typeof hb !== "object") return null;
  const bottom = Number(hb.bottom), top = hb.top === undefined || hb.top === null ? Infinity : Number(hb.top);
  if (!Number.isFinite(bottom) || Number.isNaN(top)) return null;
  return { bottom, top };
}

/** Does a light with no height of its own stop at this edge? Only if it's as tall as its wall (else, like an open door, light passes). */
function blocksHeightless(own, floor = 0) {
  return own.bottom <= floor + 1e-6 && !Number.isFinite(own.top);
}

/** A wall's bounds from its document (the previous wallBounds). */
function docWallBounds(edge, floor = 0) {
  const b = rawWallBounds(edge);
  // Walls with no top of their own: the world's default wall height, if set
  // (0 = as tall as the sky, as core treats them). Real walls only.
  if (b.top === Infinity && b.doc && !/bound|outer|inner/i.test(edge?.type ?? "")) {
    const h = Number(setting("wallHeight")) || 0;
    if (h > 0) return { ...b, top: (Number.isFinite(b.bottom) ? b.bottom : floor) + h, from: `${b.from} + default height` };
  }
  return b;
}

// 0.53.9: an edge's own bounds, kept until a wall changes (wallEpoch): every light read every wall's flags on every
// rebuild (3000 walls: several ms a light).
const rawBoundsMemo = new WeakMap();
function rawWallBounds(edge) {
  if (edge && typeof edge === "object") {
    const m = rawBoundsMemo.get(edge);
    if (m && m.epoch === wallEpoch) return m.b;
    const b = readWallBounds(edge);
    rawBoundsMemo.set(edge, { epoch: wallEpoch, b });
    return b;
  }
  return readWallBounds(edge);
}
function readWallBounds(edge) {
  const doc = wallDocument(edge);
  if (!doc) return { bottom: -Infinity, top: Infinity, from: "no wall document", doc: false };
  const b = getWallBounds(doc);
  return { bottom: b.bottom, top: b.top, from: wallBoundsProvider(), doc: true };
}

/** True if an edge belongs to an open door (skipped: light passes). */
function isOpenDoor(edge) {
  // Slow Doors' doorway edges belong to an open (or opening) door but aren't its own edge: never skipped.
  if (edgeHeightBounds(edge)) return false;
  const doc = wallDocument(edge);
  const OPEN = CONST.WALL_DOOR_STATES?.OPEN ?? 1;
  return !!doc?.door && doc.ds === OPEN;
}

/**
 * The light's height setup, in elevation units: z = the bulb's elevation,
 * floor = the floor its shadows fall on.
 * - Token lights: the floor is the token's elevation, the bulb sits at the
 *   top of the token: Wall Height's eye (losHeight, where Wall Height puts a
 *   token's light too) while Wall Height runs, else Wall Height's token-height
 *   flag if set, else its size × the grid distance (a 1×1 token on a 5 ft grid
 *   is 5 ft tall). Shared with Follow (follow.js tokenHeight).
 * - Other lights: their own elevation; the floor is their level's
 *   (compat/enhanced-wall-height.js floorOf: Enhanced Wall Height's floorAt,
 *   else its rule), 0 without a level.
 * The bulb not above the floor → z = null: walls count as full height.
 */
function lightHeights(source) {
  // The light's elevation: its document first (what the sheet shows), then the source's data.
  const ldoc = lightDocument(source);
  const elev = Number(ldoc?.documentName === "AmbientLight" ? ldoc.elevation : (source.data?.elevation ?? source.elevation ?? 0)) || 0;
  const tokenDoc = source.object?.document?.documentName === "Token" ? source.object.document : null;
  const lvl = source.level ?? null;
  const levelBase = floorOf(lvl);
  let z, floor, tokenHeight = null;
  if (tokenDoc) {
    tokenHeight = tokenHeightOf(tokenDoc);
    floor = Number(tokenDoc.elevation ?? elev) || 0;
    z = floor + tokenHeight;
  } else {
    floor = Math.min(elev, levelBase);
    z = elev;
  }
  const on = z > floor;
  return { z: on ? z : null, floor, elev, isToken: !!tokenDoc, tokenHeight, levelBase, on };
}

/**
 * The edges that shadow this light, and where they came from.
 * - Foundry's own sweep for this light (source.shape.edges): the walls it
 *   blocks with (doors, thresholds, direction, Wall Height, other modules).
 * - Plus walls on the level that only partly block this light: a top below
 *   the bulb, or a bottom above the floor (hanging). Wall Height drops walls
 *   outside the source's elevation from Foundry's sweep, but they still cast
 *   a finite shadow on the floor.
 */
function lightEdges(source, heights, spec) {
  const polyEdges = (source[KEY]?.hardShape ?? source.shape)?.edges;
  const level = source.level?.edges ?? canvas.edges;
  let from = "none", edges = [];
  if (polyEdges && typeof polyEdges.values === "function") { from = "polygon"; edges = [...polyEdges.values()]; }
  else if (level?.values) { from = "level"; edges = [...level.values()]; }
  let low = 0;
  // 0.53.9: one pass over the level's walls (was three, each building a string per wall), nearest test first.
  if (from === "polygon" && level?.values) {
    const have = new Set(edges);
    const ids = new Set();
    for (const e of edges) { if (e.id != null) ids.add(e.id); else ids.add(`${e.a.x},${e.a.y},${e.b.x},${e.b.y}`); }
    const x = spec.x, y = spec.y, r = spec.range, zOn = heights?.z != null;
    const NONE_ = SENSE().NONE ?? 0;
    for (const e of level.values()) {
      if (!e?.a || !e?.b || have.has(e)) continue;
      // Out of reach (a box test first: most walls of a big scene are far away).
      if (Math.min(e.a.x, e.b.x) > x + r || Math.max(e.a.x, e.b.x) < x - r || Math.min(e.a.y, e.b.y) > y + r || Math.max(e.a.y, e.b.y) < y - r) continue;
      if (ids.has(e.id ?? `${e.a.x},${e.a.y},${e.b.x},${e.b.y}`)) continue;
      const own = edgeHeightBounds(e);
      // Slow Doors' doorway edges (edge.heightBounds) are kept out of Foundry's sweeps, so they're never polygon
      // edges: those in range, whatever the light's height. A light with no height stops only at those as tall as
      // their wall (the rest let its light through, like an open door). Glass (edge.lightFilter) is no shadow.
      if (own) {
        if (passesLight(e) || (e.light ?? 0) === NONE_) continue;
        if (!zOn && !blocksHeightless(own, heights?.floor ?? 0)) continue;
        if (segDist(x, y, e.a.x, e.a.y, e.b.x, e.b.y) >= r) continue;
        edges.push(e); have.add(e); low++;
        continue;
      }
      // Walls that only partly block this light (a top below the bulb, a bottom above the floor): Wall Height drops
      // them from Foundry's sweep, but they cast a finite shadow on the floor.
      if (zOn) {
        const { top, bottom } = wallBounds(e, heights.floor);
        if ((top < heights.z || bottom > heights.floor) && bottom < heights.z && !isOpenDoor(e)) {
          if (segDist(x, y, e.a.x, e.a.y, e.b.x, e.b.y) >= r) continue;
          edges.push(e); have.add(e); low++;
          continue;
        }
      }
      // Walls exactly in line with the light: Foundry's sweep leaves them out (seen edge-on they cast no hard
      // shadow), but the bulb has width, so they cast a soft one. Without them the corner they close looked open.
      if (/outer|bound|inner/i.test(e.type ?? "") || !inLineWith(e, x, y) || isOpenDoor(e)) continue;
      if (segDist(x, y, e.a.x, e.a.y, e.b.x, e.b.y) >= r) continue;
      edges.push(e); have.add(e);
    }
  }
  return { from, edges, low };
}

/** Whether a point lies on the line through an edge, beyond its ends (the edge seen exactly edge-on). */
export function inLineWith(e, x, y, tol = 0.5) {
  const ex = e.b.x - e.a.x, ey = e.b.y - e.a.y, L = Math.hypot(ex, ey);
  if (!(L > 0)) return false;
  if (Math.abs(ex * (y - e.a.y) - ey * (x - e.a.x)) / L > tol) return false;
  const t = (ex * (x - e.a.x) + ey * (y - e.a.y)) / (L * L);
  return t < 0 || t > 1;
}

/**
 * Edges → segments for the graph: weight (1 full, 0.5 limited), one-way side,
 * and the wall's top in px when it's below the bulb and its bottom when it's
 * above the floor (finite shadows; such walls never close a room). Polygon edges were chosen by
 * Foundry for this light, so every one that restricts light at all counts.
 * Level edges get our own (rougher) filter: thresholds aren't modelled,
 * proximity walls block, distance walls pass.
 */
function edgesToSegments(edges, from, heights, skipBounds = false) {
  const { NONE = 0, LIMITED = 10, DISTANCE = 40 } = SENSE();
  const k = pxPerUnit();
  const segments = [];
  for (const edge of edges) {
    if (!edge?.a || !edge?.b) continue;
    if (/outer/i.test(edge.type ?? "")) continue;          // canvas outer boundary
    if (skipBounds && /bound/i.test(edge.type ?? "")) continue;   // scene bounds (a light outside the scene)
    const light = edge.light ?? NONE;
    if (light === NONE) continue;
    if (from !== "polygon" && light === DISTANCE) continue;
    const own = edgeHeightBounds(edge);
    if (own && heights?.z == null && !blocksHeightless(own, heights?.floor ?? 0)) continue;
    let topA = Infinity, topB = Infinity, botA = -Infinity, botB = -Infinity;
    if (heights?.z != null) {
      const { bottom, top } = wallBounds(edge, heights.floor);
      if (bottom >= heights.z) continue;                   // entirely above the light
      if (top < heights.z) topA = topB = top * k;          // the bulb is above it: finite shadow
      if (bottom > heights.floor) botA = botB = bottom * k; // hanging: light passes under it
    }
    let oneWay = 0;
    if (edge.direction && typeof edge.orientPoint === "function") {
      // Light passes when it is on the edge's `direction` side. Find which
      // side of a→b (cross > 0 or < 0) that is; the wall blocks from the other.
      const ex = edge.b.x - edge.a.x, ey = edge.b.y - edge.a.y, L = Math.hypot(ex, ey) || 1;
      const probe = { x: (edge.a.x + edge.b.x) / 2 - ey / L, y: (edge.a.y + edge.b.y) / 2 + ex / L };
      oneWay = edge.orientPoint(probe) === edge.direction ? -1 : 1;
    }
    segments.push({ ax: edge.a.x, ay: edge.a.y, bx: edge.b.x, by: edge.b.y, weight: light === LIMITED ? 0.5 : 1, oneWay, topA, topB, botA, botB });
  }
  return segments;
}

/** For diagnose(): walls in this light's range, their bounds and how they were used. */
function wallReport(source, edges, heights, spec) {
  const x = spec.x, y = spec.y, r = spec.range;
  const used = new Set(edges);
  const out = [];
  for (const e of (source.level?.edges ?? canvas.edges)?.values?.() ?? []) {
    if (!e?.a || !e?.b || /outer|inner/i.test(e.type ?? "")) continue;
    if (segDist(x, y, e.a.x, e.a.y, e.b.x, e.b.y) >= r) continue;
    const b = wallBounds(e, heights.floor);
    const inUse = used.has(e) || [...used].some(u => u.id != null && u.id === e.id);
    const kind = !inUse ? "unused" : heights.z == null ? "full (light height off)"
      : b.bottom >= heights.z ? "above light" : (b.top < heights.z ? "finite top" : "full top") + (b.bottom > heights.floor ? ", hanging" : "");
    const show = v => (Number.isFinite(v) ? v : String(v));
    out.push({ id: e.id, bounds: b.from, bottom: show(b.bottom), top: show(b.top), kind });
    if (out.length >= 40) break;
  }
  return out;
}

/*
 * Static and moving walls. Edges that change frame by frame (a door module
 * animating a door, animated walls, macros) would otherwise change every
 * light's wall signature each frame: a whole new graph, GPU buffers and hulls
 * (for a directional light, every wall in the scene). Nothing here is keyed on
 * any module: an edge that was added or moved in the last MOVING_MS counts as
 * moving. Each light keeps its static walls' cache (keyed by the edges
 * themselves, cheap to compare) and draws its moving ones from a small graph
 * of their own, rebuilt as they move, never touching the static cache or the
 * shared one (whose entries they'd evict). An edge that stays put for
 * MOVING_MS folds back into the static walls (one rebuild).
 * The edges present when the canvas is drawn start as static.
 */
let wallEpoch = 0;
const MOVING_MS = 500;
const edgeMotion = { seen: new Map(), seeded: false, checks: 0, lastMoved: -Infinity };
const edgeShape = e => `${e.a.x},${e.a.y},${e.b.x},${e.b.y},${e.light ?? ""},${e.direction ?? ""}`;
function seedEdgeMotion() {
  edgeMotion.seen.clear();
  edgeMotion.lastMoved = -Infinity;
  for (const e of canvas?.edges?.values?.() ?? []) if (e?.a && e?.b) edgeMotion.seen.set(e.id ?? edgeShape(e), { ax: e.a.x, ay: e.a.y, bx: e.b.x, by: e.b.y, l: e.light, d: e.direction, at: -Infinity, used: performance.now() });
  edgeMotion.seeded = true;
}
// 0.53.9: compared field by field (was a string per edge per check: thousands per light on a big scene).
export function isDynamicEdge(edge, now = performance.now()) {
  if (!edge?.a || !edge?.b) return false;
  if (!edgeMotion.seeded) seedEdgeMotion();
  const id = edge.id ?? edgeShape(edge);
  const rec = edgeMotion.seen.get(id);
  const a = edge.a, b = edge.b;
  if (!rec) { edgeMotion.seen.set(id, { ax: a.x, ay: a.y, bx: b.x, by: b.y, l: edge.light, d: edge.direction, at: now, used: now }); edgeMotion.lastMoved = now; return true; }
  rec.used = now;
  if (rec.ax !== a.x || rec.ay !== a.y || rec.bx !== b.x || rec.by !== b.y || rec.l !== edge.light || rec.d !== edge.direction) {
    rec.ax = a.x; rec.ay = a.y; rec.bx = b.x; rec.by = b.y; rec.l = edge.light; rec.d = edge.direction;
    rec.at = now; edgeMotion.lastMoved = now; return true;
  }
  return now - rec.at < MOVING_MS;
}
/** Forget edges not seen for a while (ids of edges long gone). */
function pruneEdgeMotion(now = performance.now()) {
  if (++edgeMotion.checks % 500) return;
  for (const [id, rec] of edgeMotion.seen) if (now - rec.used > 30000) edgeMotion.seen.delete(id);
}

/** A cheap, order-dependent key of an edge list (Foundry hands them in a stable order). */
// 0.53.9: a number pair, not a string of every edge (a directional light's ~3000 each rebuild).
function edgeKey(edges) {
  let h1 = edges.length | 0, h2 = 7;
  for (const e of edges) {
    const v = e.a.x * 3 + e.a.y * 7 + e.b.x * 11 + e.b.y * 13 + (e.light ?? 0) * 17 + (e.direction ?? 0) * 19;
    h1 = (h1 * 31 + Math.round(v * 8)) | 0;
    h2 = (h2 + Math.round(v * 3) * 2654435761) | 0;
    if (typeof e.id === "string") for (let i = 0; i < e.id.length; i += 3) h2 = (h2 * 33 + e.id.charCodeAt(i)) | 0;
  }
  return `${h1}:${h2}`;
}

/** Content signature of a segment list (order-independent). */
function segmentSignature(segments) {
  const keys = segments.map(s => `${Math.round(s.ax * 2)},${Math.round(s.ay * 2)},${Math.round(s.bx * 2)},${Math.round(s.by * 2)},${s.weight},${s.oneWay},${s.topA},${s.topB},${s.botA},${s.botB}`);
  keys.sort();
  let h1 = 0, h2 = 0;
  for (const k of keys) for (let i = 0; i < k.length; i++) {
    h1 = (h1 * 31 + k.charCodeAt(i)) >>> 0;
    h2 = (h2 * 131 + k.charCodeAt(i) + i) % 2147483647;
  }
  return `${keys.length}:${h1}:${h2}`;
}

const staticKeys = new Map();
function getWallCache(segments) {
  const sig = segmentSignature(segments);
  let cache = wallCaches.get(sig);
  if (cache) {
    perf.hits++;
    wallCaches.delete(sig); wallCaches.set(sig, cache);   // mark most recently used
    return cache;
  }
  perf.misses++;
  while (wallCaches.size >= MAX_CACHES) {
    const [oldSig, old] = wallCaches.entries().next().value;
    if (old.users > 0 && wallCaches.size < 4 * MAX_CACHES) break;   // keep caches lights still draw from
    destroyCache(old); wallCaches.delete(oldSig);
  }
  cache = buildWallCache(segments, sig);
  wallCaches.set(sig, cache);
  return cache;
}

function buildWallCache(segments, sig, { dynamic = false } = {}) {
  const t0 = performance.now();
  const graph = buildWallGraph(segments);
  const buffers = buildBuffers(graph, PIXI.utils.earcut);
  const cache = { sig, graph, users: 0, wedge: null, fill: null, fillErase: null, wedgeShader: null, fillShader: null };

  cache.wedgeShader = PIXI.Shader.from(WEDGE_VERT, WEDGE_FRAG, {
    uRect: new Float32Array(4), uSize: new Float32Array(2), uLight: new Float32Array(4), uFar: new Float32Array(3), uCFace: 0, uLightZ: 1e30, uFloor: 0, uMaxSteps: FINITE_STEPS
  });
  cache.fillShader = PIXI.Shader.from(FILL_VERT, FILL_FRAG, {
    uRect: new Float32Array(4), uSize: new Float32Array(2), uSkip: new Float32Array(MAX_CONTAINING), uOnly: -1
  });
  if (buffers.wedge.count) {
    const g = new PIXI.Geometry()
      .addAttribute("aSegment", buffers.wedge.aSegment, 4)
      .addAttribute("aInfo", buffers.wedge.aInfo, 4)
      .addAttribute("aFaces", buffers.wedge.aFaces, 2)
      .addAttribute("aBounds", buffers.wedge.aBounds, 4)
      .addIndex(buffers.wedge.index);
    cache.wedge = makeMesh(g, cache.wedgeShader, PIXI.BLEND_MODES.ADD);
  }
  if (buffers.fill.count) {
    const g = new PIXI.Geometry()
      .addAttribute("aPos", buffers.fill.aPos, 2)
      .addAttribute("aFace", buffers.fill.aFace, 1)
      .addIndex(buffers.fill.index);
    cache.fill = makeMesh(g, cache.fillShader, PIXI.BLEND_MODES.ADD);
    cache.fillErase = makeMesh(g, cache.fillShader, PIXI.BLEND_MODES.ERASE);
  }
  const ms = performance.now() - t0;
  if (dynamic) perf.dynBuilds++; else { perf.builds++; perf.buildMs += ms; }
  if (!dynamic) log(`walls built segments=${graph.edges.length} faces=${graph.faces.length} ms=${ms.toFixed(1)}`);
  return cache;
}

/*
 * Rooms (0.50.37): which closed places seal a light out, from every wall on its level that stops it completely, not
 * only the walls in its reach. A room bigger than a light's reach had its far side missing from the light's own wall
 * graph, so it never counted as closed, and the light's shadow darkness let its share (and its gobo) into it, and on
 * through the next wall. Built once per set of walls (and light height), shared by every light; walls cut where they
 * cross or meet another's middle (splitAtCrossings), so rooms drawn with T-junctions close too. Walls that are moving
 * (a door swinging) are left out until they settle: the room is open meanwhile.
 */
const roomCaches = new Map();
const MAX_ROOM_CACHES = 8;
function roomSegments(source, heights, spec) {
  const level = source.level?.edges ?? canvas.edges;
  if (!level?.values) return null;
  const { NONE = 0, NORMAL = 20 } = SENSE();
  const z = heights?.z, floor = heights?.floor ?? 0;
  // Walls in the light's reach that Foundry's own sweep left out for it (a window within its proximity, a threshold):
  // not walls for it, so not part of a room either (point lights and spotlights; a directional light's shape is its own).
  const poly = (source[KEY]?.hardShape ?? source.shape)?.edges;
  const known = !spec.hull && poly?.values ? new Set([...poly.values()].map(e => e.id).filter(id => id != null)) : null;
  const segs = [], ignored = [];
  const now = performance.now();
  for (const e of level.values()) {
    if (!e?.a || !e?.b || /outer|bound|inner/i.test(e.type ?? "")) continue;
    if ((e.light ?? NONE) !== NORMAL || e.direction || isOpenDoor(e) || passesLight(e)) continue;
    if (isDynamicEdge(e, now)) continue;
    const own = edgeHeightBounds(e);
    if (z != null) {
      const { bottom, top } = wallBounds(e, floor);
      if (!(bottom <= floor + 1e-6) || !(top >= z)) continue;   // light passes over or under it
    } else if (own && !blocksHeightless(own, floor)) continue;
    if (known && e.id != null && !known.has(e.id) && !own && segDist(spec.x, spec.y, e.a.x, e.a.y, e.b.x, e.b.y) < spec.range) { ignored.push(e.id); continue; }
    segs.push({ ax: e.a.x, ay: e.a.y, bx: e.b.x, by: e.b.y });
  }
  return { segs, ignored };
}
/**
 * 0.53.9: a cheap signature of a level's edges (where they are, how they block light, doors), once per task: lights
 * rebuilt together share it. Slow Doors moves edges without a wall update, so the walls' epoch alone can't say.
 */
const levelSigMemo = new Map();
function levelSignature(level) {
  const got = levelSigMemo.get(level);
  if (got !== undefined) return got;
  let h1 = 0, h2 = 0, n = 0;
  for (const e of level.values()) {
    if (!e?.a || !e?.b) continue;
    n++;
    const v = e.a.x * 3 + e.a.y * 7 + e.b.x * 11 + e.b.y * 13 + (e.light ?? 0) * 17 + (e.direction ?? 0) * 19 + (e.heightBounds ? 23 : 0) + (e.lightFilter ? 29 : 0);
    h1 = (h1 + Math.round(v * 8)) | 0;
    h2 = (h2 * 31 + Math.round(v)) | 0;
  }
  const sig = `${n}|${h1}|${h2}`;
  if (!levelSigMemo.size) queueMicrotask(() => levelSigMemo.clear());
  levelSigMemo.set(level, sig);
  return sig;
}
// A light's rooms by what decides them (the level's edges, the walls, the light): the same rooms as last time
// without walking every wall again (0.53.9: most of an unchanged light's rebuild on a big scene).
const roomKeys = new Map();
function roomCacheFor(source, heights, spec) {
  const level = source.level?.edges ?? canvas.edges;
  let key = null;
  if (level?.values && performance.now() - edgeMotion.lastMoved > MOVING_MS) {
    const poly = (source[KEY]?.hardShape ?? source.shape)?.edges;
    key = `${levelSignature(level)}|${wallEpoch}|${Number(setting("wallHeight")) || 0}|${heights?.z}|${heights?.floor}|${Math.round(spec.x)},${Math.round(spec.y)},${Math.round(spec.range)}|${spec.hull ? 1 : 0}|${poly?.size ?? -1}`;
    const sig = roomKeys.get(key), c = sig && roomCaches.get(sig);
    if (c && !c.destroyed) { roomCaches.delete(sig); roomCaches.set(sig, c); return c; }
  }
  const c = roomCacheBuild(source, heights, spec);
  if (key && c) {
    if (roomKeys.size > 64) roomKeys.clear();
    roomKeys.set(key, c.sig);
  }
  return c;
}
function roomCacheBuild(source, heights, spec) {
  const got = roomSegments(source, heights, spec);
  if (!got) return null;
  const sig = `rooms|${segmentSignature(got.segs)}|${got.ignored.join(",")}`;
  let c = roomCaches.get(sig);
  if (c && !c.destroyed) { roomCaches.delete(sig); roomCaches.set(sig, c); return c; }
  while (roomCaches.size >= MAX_ROOM_CACHES) {
    const [k, old] = roomCaches.entries().next().value;
    if (old.users > 0 && roomCaches.size < 4 * MAX_ROOM_CACHES) break;
    destroyCache(old); roomCaches.delete(k);
  }
  const t0 = performance.now();
  const graph = buildWallGraph(splitAtCrossings(got.segs));
  c = { sig, graph, users: 0, wedge: null, fill: null, fillErase: null, wedgeShader: null, fillShader: null, rooms: true };
  c.fillShader = PIXI.Shader.from(FILL_VERT, FILL_FRAG, { uRect: new Float32Array(4), uSize: new Float32Array(2), uSkip: new Float32Array(MAX_CONTAINING), uOnly: -1 });
  if (graph.faces.length) {
    const b = buildBuffers({ edges: [], faces: graph.faces }, PIXI.utils.earcut).fill;
    if (b.count) {
      const g = new PIXI.Geometry().addAttribute("aPos", b.aPos, 2).addAttribute("aFace", b.aFace, 1).addIndex(b.index);
      c.fill = makeMesh(g, c.fillShader, PIXI.BLEND_MODES.ADD);
      c.fillErase = makeMesh(g, c.fillShader, PIXI.BLEND_MODES.ERASE);
    }
  }
  perf.roomBuilds = (perf.roomBuilds ?? 0) + 1;
  log(`rooms built walls=${got.segs.length} faces=${graph.faces.length} ms=${(performance.now() - t0).toFixed(1)}`);
  roomCaches.set(sig, c);
  return c;
}

function makeMesh(geometry, shader, blendMode) {
  const state = PIXI.State.for2d();
  state.blendMode = blendMode;
  return new PIXI.Mesh(geometry, shader, state, PIXI.DRAW_MODES.TRIANGLES);
}

/*
 * Moving walls' graphs, shared between lights: a door swinging in front of
 * five lights is the same few segments for each of them (the signature covers
 * the segments and their heights), so it's built once per frame, not five times.
 */
const dynCaches = new Map();
function acquireDynCache(segments, sig) {
  let cache = dynCaches.get(sig);
  if (!cache || cache.destroyed) {
    cache = buildWallCache(segments, sig, { dynamic: true });
    dynCaches.set(sig, cache);
  } else perf.dynShared = (perf.dynShared ?? 0) + 1;
  cache.users++;
  return cache;
}
function releaseDynCache(cache) {
  if (!cache) return;
  cache.users--;
  if (cache.users <= 0) {
    if (dynCaches.get(cache.sig) === cache) dynCaches.delete(cache.sig);
    destroyCache(cache);
  }
}

function destroyCache(cache) {
  cache.destroyed = true;
  const geoms = new Set([cache.wedge?.geometry, cache.fill?.geometry].filter(Boolean));
  for (const m of [cache.wedge, cache.fill, cache.fillErase]) m?.destroy();
  for (const g of geoms) g.destroy();
  cache.wedgeShader?.destroy?.();
  cache.fillShader?.destroy?.();
  cache.hullShader?.destroy?.();
}

/* -------------------------------------------- */
/*  Per-light mask                              */
/* -------------------------------------------- */

let emptyStage = null;
const getEmptyStage = () => (emptyStage ??= new PIXI.Container());

function updateMask(source) {
  if (!shouldSoften(source)) { setEnabled(source, false); return; }
  const st = (source[KEY] ??= {});
  const spec = st.spec ?? (st.spec = softSpec(source));
  const heights = spec.heights;
  const { from, edges, low } = lightEdges(source, heights, spec);
  if (from === "none") { logOnce("edges", "no edges for this light; left hard-edged"); setEnabled(source, false); return; }

  const t0 = performance.now();
  // Static walls: the cached graph while this light's static edges (and their heights) stay the same.
  const staticEdges = [], dynamicEdges = [];
  const now = performance.now();
  for (const e of edges) (isDynamicEdge(e, now) ? dynamicEdges : staticEdges).push(e);
  pruneEdgeMotion(now);
  // 0.53.8: the default wall height too (walls with no top of their own take it): changing it kept the old shadows.
  const staticKey = `${wallEpoch}|${Number(setting("wallHeight")) || 0}|${from}|${heights.z}|${heights.floor}|${spec.skipBounds}|${edgeKey(staticEdges)}`;
  let cache, segments;
  if (st.staticKey === staticKey && st.cache && !st.cache.destroyed) {
    cache = st.cache;
    segments = st.segments;
    perf.keyHits++;
  } else {
    // 0.53.9: a light rebuilt (a new source, same walls): its walls' cache found by the same key, not by sorting a
    // string per wall again (a light seeing 3000 walls: ~10 ms).
    const known = staticKeys.get(staticKey), hit = known && wallCaches.get(known.sig);
    if (hit && !hit.destroyed) {
      cache = hit; segments = known.segments;
      wallCaches.delete(known.sig); wallCaches.set(known.sig, hit);
      perf.hits++;
    } else {
      segments = edgesToSegments(staticEdges, from, heights, spec.skipBounds);
      cache = getWallCache(segments);
      if (staticKeys.size > 32) staticKeys.clear();
      staticKeys.set(staticKey, { sig: cache.sig, segments });
    }
    st.staticKey = staticKey;
    st.segments = segments;
  }
  if (st.cache !== cache) {
    if (st.cache) st.cache.users--;
    cache.users++;
    st.cache = cache;
  }
  // Dynamic walls: a small graph of their own (this light's), rebuilt only when they change.
  const dynSegments = edgesToSegments(dynamicEdges, from, heights, spec.skipBounds);
  const dynSig = dynSegments.length ? segmentSignature(dynSegments) : null;
  if ((st.dyn?.sig ?? null) !== dynSig) {
    if (st.dyn) { st.dyn.hull?.mesh?.destroy(); st.dyn.hull?.geometry?.destroy(); releaseDynCache(st.dyn.cache); }
    st.dyn = dynSig ? { sig: dynSig, cache: acquireDynCache(dynSegments, dynSig), hull: null } : null;
  }
  st.edgesFrom = from;
  const { x, y, bulb, range } = spec;
  // A far light's parallel rays (see segmentOcclusion): [x, y, distance], or none.
  const farDir = spec.hull && spec.farDir ? spec.farDir : null;
  const loc = locateLight(cache.graph, x, y);
  // Closed rooms from the whole level (0.50.37): the fill (sealed off: no light at all) comes from these.
  let rooms = null;
  try { rooms = roomCacheFor(source, heights, spec); } catch (err) { logOnce("rooms", `rooms failed: ${err.message}`); }
  if (st.rooms !== rooms) { if (st.rooms) st.rooms.users--; if (rooms) rooms.users++; st.rooms = rooms; }
  const rloc = rooms ? locateLight(rooms.graph, x, y) : loc;

  // The mask covers spec.rect (an ordinary light: its bounding square, the
  // same square vUvs spans), grown to a rect on a stable texel grid (see
  // stableMaskRect: a spotlight's pool moving with its target used to shift
  // and rescale the texels every frame, so its shadows shimmered and jumped).
  // About one texel per scene pixel, capped.
  const fitted = stableMaskRect(spec.rect, spec.maxTexels, st.texelSize, quality().maskTexel ?? 1);
  st.texelSize = fitted.size;
  const maskRect = fitted.rect;
  const [rx, ry, rw, rh] = maskRect;
  const { tw, th } = fitted;
  if (!st.rt || st.rt.destroyed) {
    // 0.53.2: a light rebuilt (Wall Height rebuilds every light on any token change) takes over its old mask, shown
    // until its own is drawn: a new, blank mask read as lit everywhere for a frame (a flash, and Foundry's fog
    // recorded the shadowed floor as explored).
    const old = takeOverMask(source, tw, th);
    if (old) { st.rt = old.rt; if (old.uvRect) st.uvRect = old.uvRect; }
    else st.rt = PIXI.RenderTexture.create({ width: tw, height: th, resolution: 1 });
    st.rtGen = (st.rtGen ?? 0) + 1;
    ownMask(source, st.rt);
  }
  else if (st.rt.width !== tw || st.rt.height !== th) { st.rt.resize(tw, th); st.rtGen = (st.rtGen ?? 0) + 1; }
  const rect = new Float32Array(maskRect);
  const texels = new Float32Array([tw, th]);
  // Where the mask sits in the light's own vUvs (its bounding square).
  const r = sourceRadius(source), sx = source.data.x - r, sy = source.data.y - r;
  // 0.50.41: the light's layers move to a new mask rect when the mask is drawn there (drawMask), not before: a
  // view-following mask refit on a pan was read at its new place a frame before it was drawn (shadows jumped).
  const uvRect = new Float32Array([(rx - sx) / (2 * r), (ry - sy) / (2 * r), rw / (2 * r), rh / (2 * r)]);
  if (!st.uvRect || !st.drawnKey) st.uvRect = uvRect;

  // Far lights: per-light coverage polygons (cached while light and walls stay put).
  let hull = null;
  if (spec.hull) {
    const key = `${cache.sig}|${x.toFixed(1)},${y.toFixed(1)},${bulb.toFixed(2)}|${maskRect.map(v => v.toFixed(1)).join(",")}`;
    if (st.hull?.key !== key || st.hull.cache !== cache) {
      st.hull?.mesh?.destroy();
      st.hull?.geometry?.destroy();
      const b = buildHullBuffers(cache.graph, { x, y, r: bulb, dir: farDir }, maskRect);
      let mesh = null, geometry = null;
      if (cache.graph.edges.length) {
        geometry = new PIXI.Geometry()
          .addAttribute("aSegment", b.aSegment, 4)
          .addAttribute("aInfo", b.aInfo, 4)
          .addAttribute("aFaces", b.aFaces, 2)
          .addAttribute("aBounds", b.aBounds, 4)
          .addAttribute("aPos", b.aPos, 2)
          .addIndex(b.index);
        cache.hullShader ??= PIXI.Shader.from(WEDGE_VERT_HULL, WEDGE_FRAG, {
          uRect: new Float32Array(4), uSize: new Float32Array(2), uLight: new Float32Array(4), uFar: new Float32Array(3), uCFace: 0, uLightZ: 1e30, uFloor: 0, uMaxSteps: FINITE_STEPS
        });
        mesh = makeMesh(geometry, cache.hullShader, PIXI.BLEND_MODES.ADD);
      }
      st.hull = { key, cache, mesh, geometry };
    }
    hull = st.hull;
  }
  // The dynamic walls' hull (far lights): rebuilt with them, or when the light / mask moves.
  let dyn = null;
  if (st.dyn) {
    const dc = st.dyn.cache;
    dyn = { cache: dc, loc: locateLight(dc.graph, x, y), hull: null };
    if (spec.hull && dc.graph.edges.length) {
      const key = `${st.dyn.sig}|${x.toFixed(1)},${y.toFixed(1)},${bulb.toFixed(2)}|${maskRect.map(v => v.toFixed(1)).join(",")}`;
      if (st.dyn.hull?.key !== key) {
        st.dyn.hull?.mesh?.destroy();
        st.dyn.hull?.geometry?.destroy();
        const b = buildHullBuffers(dc.graph, { x, y, r: bulb, dir: farDir }, maskRect);
        const geometry = new PIXI.Geometry()
          .addAttribute("aSegment", b.aSegment, 4)
          .addAttribute("aInfo", b.aInfo, 4)
          .addAttribute("aFaces", b.aFaces, 2)
          .addAttribute("aBounds", b.aBounds, 4)
          .addAttribute("aPos", b.aPos, 2)
          .addIndex(b.index);
        dc.hullShader ??= PIXI.Shader.from(WEDGE_VERT_HULL, WEDGE_FRAG, {
          uRect: new Float32Array(4), uSize: new Float32Array(2), uLight: new Float32Array(4), uFar: new Float32Array(3), uCFace: 0, uLightZ: 1e30, uFloor: 0, uMaxSteps: FINITE_STEPS
        });
        st.dyn.hull = { key, mesh: makeMesh(geometry, dc.hullShader, PIXI.BLEND_MODES.ADD), geometry };
      }
      dyn.hull = st.dyn.hull;
    }
  }

  const k = pxPerUnit();
  st.heights = { ...heights, low, finite: [...segments, ...dynSegments].filter(sg => Number.isFinite(sg.topA) || Number.isFinite(sg.botA)).length, dynamic: dynSegments.length };
  st.wallReport = debug || st.wantReport ? wallReport(source, edges, heights, spec) : null;
  const lightZ = heights.z != null ? heights.z * k : 1e30, floorPx = heights.floor * k;
  // 0.53.3: a lamp's or spotlight's walls below its bulb (or hanging), for the rules' short-wall shadows (inPointShadow).
  st.lowWalls = !farDir && heights.z != null ? {
    lx: x, ly: y, H: heights.z, floor: heights.floor,
    walls: [...segments, ...dynSegments].filter(sg => Number.isFinite(sg.topA) || Number.isFinite(sg.botA))
      .map(sg => ({ ax: sg.ax, ay: sg.ay, bx: sg.bx, by: sg.by, top: Number.isFinite(sg.topA) ? sg.topA / k : Infinity, bottom: Number.isFinite(sg.botA) ? sg.botA / k : -Infinity }))
  } : null;
  // Nothing that changes the mask changed (a lighting refresh with the same walls, a tile turning): keep the drawn one.
  const drawKey = `${cache.sig}|${rooms?.sig ?? ""}|${rloc.face}|${rloc.containing.join(",")}|${dynSig}|${loc.face}|${loc.containing.join(",")}|${maskRect.join(",")}|${tw}x${th}|${x},${y},${bulb},${range}|${farDir?.join(",") ?? ""}|${lightZ}|${floorPx}|${hull?.key ?? ""}|${dyn?.hull?.key ?? ""}|${st.rtGen ?? 0}`;
  if (st.drawnKey === drawKey && !st.job) {
    perf.unchanged++;
  } else {
    // The static part alone: while only moving walls change, it's copied from its own texture, not redrawn.
    const baseKey = `${cache.sig}|${rooms?.sig ?? ""}|${rloc.face}|${rloc.containing.join(",")}|${loc.face}|${loc.containing.join(",")}|${maskRect.join(",")}|${tw}x${th}|${x},${y},${bulb},${range}|${farDir?.join(",") ?? ""}|${lightZ}|${floorPx}|${hull?.key ?? ""}|${st.rtGen ?? 0}`;
    st.job = { uvRect, cache, loc, rooms, rloc, rect, texels, hull, dyn, light: new Float32Array([x, y, bulb, range]), far: new Float32Array(farDir ?? [0, 0, 0]), lightZ, floor: floorPx, key: drawKey, baseKey };
    queueDraw(source);
  }

  st.rect = rect;
  // In v14 the layer shaders may not exist yet (built when meshes are drawn);
  // the _drawMesh wrapper hands them the mask then.
  const patched = setEnabled(source, true).replace(/^0\/0$/, "pending");
  if (!st.wantReport) recordTiming(source, st, performance.now() - t0);
  drawDebugSprite(source);
  if (debug) {
    log(`mask light=${source.sourceId} x=${x.toFixed(0)} y=${y.toFixed(0)} range=${range.toFixed(0)} bulb=${bulb.toFixed(1)}`
      + ` face=${loc.face} level=${source.level?.id ?? "none"} walls=${cache.graph.edges.length} edges=${from} texels=${tw}x${th}${spec.hull ? " hull" : ""}`
      + ` z=${heights.z ?? "off"} floor=${heights.floor} finite=${st.heights.finite} added=${low}`
      + ` shaders=${patched} ms=${(performance.now() - t0).toFixed(2)}`);
  }
}

/*
 * Masks are drawn once per frame, from a ticker callback that runs just before
 * Foundry renders the canvas, never from inside initialize(). PIXI's render()
 * into a texture leaves that texture bound (and fires pre/postrender), so
 * drawing in the middle of Foundry's own work could redirect its drawing. This
 * also batches a light initialized several times in one frame into one draw.
 */
const pendingDraws = new Set();
let drawTickerOn = false;
/** Mask drawing per frame, ms: past it, the remaining lights are drawn next frame (from their latest state). */
const DRAW_BUDGET_MS = 6;

/*
 * Timing (diagnose().perf, api.perf()): per light, how long its mask update
 * takes; overall, wall cache hits / misses, builds, draws, unchanged masks
 * kept and draws deferred to the next frame.
 */
const perf = { since: performance.now(), hits: 0, misses: 0, keyHits: 0, builds: 0, buildMs: 0, dynBuilds: 0, draws: 0, unchanged: 0, deferred: 0, shapeMs: 0, shapes: 0, sweepsSkipped: 0 };
function resetPerf() {
  for (const k of Object.keys(perf)) perf[k] = 0;
  perf.since = performance.now();
  for (const src of canvas?.effects?.lightSources?.values?.() ?? []) if (src?.[KEY]) src[KEY].perf = null;
}
/** What kind of light a source is, for timing. */
function sourceKind(source) {
  const name = source?.constructor?.name ?? "";
  if (/Spot/i.test(name)) return "spot";
  if (/Directional/i.test(name)) return "directional";
  if (/Bounce/i.test(name)) return "bounce";
  if (source?.object?.document?.documentName === "Token") return "token";
  return "point";
}
function recordTiming(source, st, ms) {
  const p = (st.perf ??= { n: 0, ms: 0, max: 0, last: 0, shapeMs: 0, shapes: 0 });
  p.n++; p.ms += ms; p.last = ms; p.max = Math.max(p.max, ms);
}
function perfReport() {
  const secs = Math.max(0.001, (performance.now() - perf.since) / 1000);
  const lights = [], byKind = {};
  for (const src of canvas?.effects?.lightSources?.values?.() ?? []) {
    const p = src?.[KEY]?.perf;
    if (!p?.n) continue;
    const kind = sourceKind(src);
    lights.push({ id: src.sourceId, kind, updates: p.n, perSec: +(p.n / secs).toFixed(1), avgMs: +(p.ms / p.n).toFixed(2), lastMs: +p.last.toFixed(2), maxMs: +p.max.toFixed(2),
      shapeAvgMs: p.shapes ? +(p.shapeMs / p.shapes).toFixed(2) : 0, walls: src[KEY].cache?.graph.edges.length ?? 0, dynamicWalls: src[KEY].dyn?.cache.graph.edges.length ?? 0,
      mask: src[KEY].rt ? `${src[KEY].rt.width}x${src[KEY].rt.height}` : "none" });
    const k = (byKind[kind] ??= { lights: 0, updates: 0, ms: 0, shapeMs: 0, shapes: 0 });
    k.lights++; k.updates += p.n; k.ms += p.ms; k.shapeMs += p.shapeMs; k.shapes += p.shapes;
  }
  for (const k of Object.values(byKind)) {
    k.avgMaskMs = +(k.ms / Math.max(1, k.updates)).toFixed(2);
    k.avgShapeMs = +(k.shapeMs / Math.max(1, k.shapes)).toFixed(2);
    delete k.ms; delete k.shapeMs;
  }
  const rate = v => +(v / secs).toFixed(1);
  return {
    seconds: +secs.toFixed(1),
    cache: { hitsPerSec: rate(perf.hits + perf.keyHits), missesPerSec: rate(perf.misses), staticBuilds: perf.builds, avgBuildMs: perf.builds ? +(perf.buildMs / perf.builds).toFixed(2) : 0, dynamicBuilds: perf.dynBuilds, cached: wallCaches.size },
    masks: { drawnPerSec: rate(perf.draws), unchangedPerSec: rate(perf.unchanged), deferredPerSec: rate(perf.deferred) },
    shapes: { perSec: rate(perf.shapes), avgMs: perf.shapes ? +(perf.shapeMs / perf.shapes).toFixed(2) : 0, sweepsSkipped: perf.sweepsSkipped },
    byKind, lights
  };
}

function queueDraw(source) {
  pendingDraws.add(source);
  const ticker = canvas?.app?.ticker;
  if (!drawTickerOn && ticker) {
    // Application's render runs at UPDATE_PRIORITY.LOW; run just before it.
    ticker.add(flushDraws, null, (PIXI.UPDATE_PRIORITY?.LOW ?? -25) + 1);
    drawTickerOn = true;
  }
}

function stopDrawTicker() {
  canvas?.app?.ticker?.remove(flushDraws, null);
  drawTickerOn = false;
  pendingDraws.clear();
}

function flushDraws() {
  const renderer = canvas?.app?.renderer;
  if (!renderer) return;
  if (!pendingDraws.size) return;
  const sources = [...pendingDraws];
  pendingDraws.clear();
  const prev = renderer.renderTexture.current ?? null;
  const t0 = performance.now();
  try {
    // Never trail: past the frame budget, the rest wait for the next frame. Each light keeps only its
    // latest job, so the states in between are dropped and shadows catch up with the walls at once.
    for (let i = 0; i < sources.length; i++) {
      if (i > 0 && performance.now() - t0 > DRAW_BUDGET_MS) {
        for (const s of sources.slice(i)) pendingDraws.add(s);
        perf.deferred += sources.length - i;
        break;
      }
      try { drawMask(renderer, sources[i]); }
      catch (err) { fail(sources[i], err); }
    }
  } finally {
    // Put back whatever was bound, unless it has been destroyed meanwhile.
    const ok = prev && !prev.destroyed && prev.baseTexture && !prev.baseTexture.destroyed;
    try { renderer.renderTexture.bind(ok ? prev : null); } catch { renderer.renderTexture.bind(null); }
  }
}

function drawMask(renderer, source) {
  const st = source[KEY];
  const job = st?.job;
  if (!job || !st.rt || st.rt.destroyed || job.cache.destroyed || source.destroyed || job.hull?.mesh?.destroyed) { if (st) st.drawnKey = null; return; }
  st.job = null;
  const { cache, loc, rect, texels } = job;
  const dw = job.dyn ? (job.dyn.hull ? job.dyn.hull.mesh : job.dyn.cache.wedge) : null;
  const hasDyn = !!(dw && !dw.destroyed && !job.dyn.cache.destroyed);
  // Moving walls (a door swinging): the static walls are drawn once into a base texture and copied each
  // frame, then only the moving ones are drawn on top. Redrawing every static wedge (with its finite-height
  // strips) for every light near the door, every frame, was the lag on opening and closing doors.
  if (hasDyn) {
    const tw = st.rt.width, th = st.rt.height;
    if (!st.baseRt || st.baseRt.destroyed) { st.baseRt = PIXI.RenderTexture.create({ width: tw, height: th, resolution: 1 }); st.baseKey = null; }
    else if (st.baseRt.width !== tw || st.baseRt.height !== th) { st.baseRt.resize(tw, th); st.baseKey = null; }
    if (st.baseKey !== job.baseKey) {
      drawStatic(renderer, st.baseRt, job);
      st.baseKey = job.baseKey;
      perf.baseDraws = (perf.baseDraws ?? 0) + 1;
    } else perf.baseCopies = (perf.baseCopies ?? 0) + 1;
    const copy = (st.baseSprite ??= new PIXI.Sprite());
    copy.texture = st.baseRt;
    copy.blendMode = PIXI.BLEND_MODES.NONE ?? PIXI.BLEND_MODES.NORMAL;
    setClearColor(st.rt, 0);
    renderer.render(copy, { renderTexture: st.rt, clear: true });
  } else {
    if (st.baseRt) { st.baseRt.destroy(true); st.baseRt = null; st.baseKey = null; }
    drawStatic(renderer, st.rt, job);
  }
  // The dynamic walls (moving door panels), added on top: their own small graph, no fill.
  if (hasDyn) {
    const u = dw.shader.uniforms;
    u.uRect = rect; u.uSize = texels;
    u.uLight = job.light;
    u.uFar = job.far;
    u.uCFace = job.dyn.loc.face;
    u.uLightZ = job.lightZ;
    u.uFloor = job.floor;
    u.uMaxSteps = quality().finiteSteps ?? FINITE_STEPS;
    renderer.render(dw, { renderTexture: st.rt, clear: false });
  }
  st.drawnKey = job.key;
  st.drawnAt = performance.now();
  if (job.uvRect && (!st.uvRect || st.uvRect.some((v, i) => v !== job.uvRect[i]))) { st.uvRect = job.uvRect; applyMaskUniforms(source); }
  // Bounce's halo reads this mask: tell it (instead of it re-syncing every frame).
  try { softHooks.onMaskDrawn?.(source); } catch (err) { console.error(`${MODULE_ID} | soft-shadows | mask listener failed`, err); }
  // Its soft vision edge reads this mask (0.50.39): Foundry's vision drawn again on the next frame.
  // 0.50.41: and its mesh reads the mask where it now lies (a view-following mask moves on a pan or zoom: with the
  // old rect the soft vision edge was drawn offset until Foundry next redrew its vision).
  const sv = softVision.meshes.get(source);
  if (sv && !sv.mesh.destroyed) {
    const u = sv.mesh.shader.uniforms;
    u.uMask = st.rt; u.uRect = job.rect;
    if (canvas?.masks?.vision) canvas.masks.vision.renderDirty = true;
  }
  perf.draws++;
}

/** The static walls of a mask job into a render texture: clear, room fill, wedges. */
function drawStatic(renderer, target, job) {
  const { rect, texels } = job;
  // The closed rooms (0.50.37: the whole level's, else the light's own walls').
  const cache = job.rooms && !job.rooms.destroyed ? job.rooms : job.cache, loc = job.rooms && !job.rooms.destroyed ? job.rloc : job.loc;
  // Clear: dark everywhere if the light is in a closed room (its room is
  // erased back to clear below), otherwise clear.
  setClearColor(target, loc.face ? 1 : 0);
  renderer.render(getEmptyStage(), { renderTexture: target, clear: true });
  if (cache.fill) {
    const u = cache.fillShader.uniforms;
    u.uRect = rect; u.uSize = texels;
    const skip = new Float32Array(MAX_CONTAINING).fill(-1);
    loc.containing.slice(0, MAX_CONTAINING).forEach((id, i) => { skip[i] = id; });
    u.uSkip = skip;
    if (loc.face) {
      u.uOnly = loc.face;
      renderer.render(cache.fillErase, { renderTexture: target, clear: false });
    }
    u.uOnly = -1;
    renderer.render(cache.fill, { renderTexture: target, clear: false });
  }
  const wedge = job.hull ? job.hull.mesh : job.cache.wedge;
  if (wedge) {
    const u = wedge.shader.uniforms;
    u.uRect = rect; u.uSize = texels;
    u.uLight = job.light;
    u.uFar = job.far;
    u.uCFace = job.loc.face;
    u.uLightZ = job.lightZ;
    u.uFloor = job.floor;
    u.uMaxSteps = quality().finiteSteps ?? FINITE_STEPS;
    renderer.render(wedge, { renderTexture: target, clear: false });
  }
}

/** Alpha must be 1 with red: PIXI premultiplies the clear colour by its alpha. Dark here is sealed too (blue, 0.50.34). */
function setClearColor(rt, red) {
  const c = [red, 0, red, red];
  const base = rt.baseTexture;
  if (base.clear?.setValue) base.clear.setValue(c);
  else base.clearColor = c;
}

/** The shaders currently used by a source's layers (v14: on the layer or its mesh). */
function layerShaders(source) {
  const out = [];
  for (const layer of Object.values(source?.layers ?? {})) {
    const sh = layer?.shader ?? layer?.mesh?.shader;
    if (sh?.uniforms) out.push(sh);
  }
  return out;
}

/** Point patched shaders at the source's mask, or switch them off. */
function applyMaskUniforms(source, shaders = layerShaders(source)) {
  const st = source?.[KEY];
  const on = !!(st?.on && st.rt && !st.rt.destroyed);
  for (const sh of shaders) {
    const u = sh?.uniforms;
    if (!u || !("penumbraEnabled" in u)) continue;
    // Encodes the shadow darkness too (see injectMask): 2 - darkness, 1 = fully dark.
    u.penumbraEnabled = on ? 2 - lightConfig(source).darkness : 0;
    u.penumbraMask = on ? st.rt : PIXI.Texture.WHITE;
    u.penumbraRect = on && st.uvRect ? st.uvRect : new Float32Array([0, 0, 1, 1]);
  }
  applyBrightness(source, shaders);
}

/**
 * A light's Brightness on its curve (0.50, general.brightnessAt): its illumination's part above the darkness
 * (penumbraLevelCut, in penumbraMix) and its coloration's tint (penumbraTintCut) × brightnessScale(its Brightness). The
 * background layer (the map brightened past 0.5) is left as core. Never the global light. An illumination shader
 * without the hook gets the tint instead (brightest-wins keeps the darkness under it).
 */
function applyBrightness(source, shaders) {
  const global = !source || source.isGlobal || /global/i.test(source.constructor?.name ?? "");
  const k = global ? 1 : brightnessScale(luminosityOf(source));
  for (const [id, layer] of Object.entries(source?.layers ?? {})) {
    const sh = layer?.shader ?? layer?.mesh?.shader;
    const u = sh?.uniforms;
    if (!u || !("penumbraLevelCut" in u) || (shaders && !shaders.includes(sh))) continue;
    const mixes = id === "illumination" && String(sh.program?.fragmentSrc ?? "").includes("penumbraMix(");
    u.penumbraLevelCut = mixes ? 1 - k : 0;
    u.penumbraTintCut = id === "coloration" || (id === "illumination" && !mixes) ? 1 - k : 0;
  }
  // A gobo in the background layer by the same Brightness (0.50.13; also on each uniform update, gobo.js).
  if (!global) applyFilterLevel(source, shaders);
}

/**
 * Lights adding up (0.49, general.lightBlend): each light whose illumination shader took the hook (penumbraMix)
 * gets a companion drawn just before it in the illumination layer (shared.js makeCompanion). Never the global light
 * (the scene's daylight itself). Foundry empties and refills the layer on each lighting refresh: placed again then.
 */
function syncCompanions() {
  const box = canvas?.effects?.illumination?.lights;
  if (!box?.children) return;
  const on = lightBlend() > 0;
  for (const c of [...box.children]) if (c?._pnCompanion && c._pnLight && (!on || c.target?.parent !== box || c.target?.destroyed)) box.removeChild(c);
  if (!on) return;
  for (const src of canvas.effects?.lightSources?.values?.() ?? []) {
    if (!src || src.isGlobal || /global/i.test(src.constructor?.name ?? "")) continue;
    const mesh = src.layers?.illumination?.mesh;
    if (!mesh || mesh.parent !== box || !String(mesh.shader?.program?.fragmentSrc ?? "").includes("penumbraMix(")) continue;
    const st = (src[KEY] ??= {});
    if (st.companion?.target !== mesh || st.companion.destroyed) { st.companion = makeCompanion(mesh, "penumbraAdd"); st.companion._pnLight = true; }
    placeCompanion(st.companion);
  }
}

/** Switch the mask on or off for a source. Returns "patched/layers" (for the log). */
function setEnabled(source, on) {
  const st = (source[KEY] ??= {});
  st.on = on;
  const shaders = layerShaders(source);
  applyMaskUniforms(source, shaders);
  const patched = shaders.filter(sh => "penumbraEnabled" in sh.uniforms).length;
  if (on && shaders.length && patched < shaders.length) {
    logOnce(`shaders-${source.sourceId}`, `light=${source.sourceId}: ${patched} of ${shaders.length} layer shaders patched; the rest stay hard-edged`);
  }
  return `${patched}/${shaders.length}`;
}

/**
 * After Foundry draws a layer mesh: if its shader isn't mask-aware, swap in the
 * mask variant of the same class (copying uniform values), then set the mask.
 */
function ensureMaskShader(source, layerId, mesh) {
  const sh = mesh?.shader;
  if (!sh?.uniforms) return;
  if (!("penumbraEnabled" in sh.uniforms)) {
    const Cls = maskShaderFor(sh.constructor);
    if (Cls !== sh.constructor && typeof Cls.create === "function") {
      const ns = Cls.create();
      for (const [k, v] of Object.entries(sh.uniforms)) if (k in ns.uniforms) ns.uniforms[k] = v;
      mesh.shader = ns;
      const layer = typeof layerId === "string" ? source.layers?.[layerId] : null;
      if (layer && "shader" in layer) layer.shader = ns;
      shaderSwaps.count++;
      logOnce(`swap-${sh.constructor.name}`, `shader swapped at draw: ${sh.constructor.name} -> ${Cls.name}`);
    }
  }
  applyMaskUniforms(source, [mesh.shader]);
}

/*
 * Masks handed from a light to its rebuilt copy (0.53.2), by source id: { rt, uvRect, owner, at }. A light being
 * destroyed leaves its mask here (owner null) for up to MASK_HANDOVER_MS; its copy, if it comes, takes it over and shows
 * it until its own is drawn (Foundry v14 destroys the old source before it builds the new one). Never a drag preview's.
 */
const maskHandover = new Map();
const MASK_HANDOVER_MS = 1000;
const handoverId = source => (source?.isPreview ? null : source?.sourceId ?? null);
function ownMask(source, rt) {
  const id = handoverId(source);
  if (!id) return;
  const was = maskHandover.get(id);
  if (was && was.rt !== rt && !was.owner && !was.rt.destroyed) was.rt.destroy(true);
  maskHandover.set(id, { rt, uvRect: null, owner: source, at: 0 });
}
function takeOverMask(source, tw, th) {
  const id = handoverId(source), e = id ? maskHandover.get(id) : null;
  if (!e || e.owner || e.rt.destroyed || e.rt.width !== tw || e.rt.height !== th) return null;
  return { rt: e.rt, uvRect: e.uvRect };
}
/** True when this light's mask now belongs to another light (its copy): leave it alive. */
function handMaskOver(source, st) {
  const id = handoverId(source), e = id ? maskHandover.get(id) : null;
  if (!e || e.rt !== st?.rt || (e.owner && e.owner !== source)) return false;
  e.owner = null; e.uvRect = st.uvRect ?? null; e.at = performance.now();
  setTimeout(sweepHandover, MASK_HANDOVER_MS + 50);
  return true;
}
function sweepHandover(all = false) {
  const now = performance.now();
  for (const [id, e] of maskHandover) {
    if (e.owner && !all) continue;
    if (all || e.rt.destroyed || now - e.at >= MASK_HANDOVER_MS) {
      if (!e.owner && !e.rt.destroyed) e.rt.destroy(true);
      // A light torn down with the canvas still owns its mask: it destroys it itself.
      maskHandover.delete(id);
    }
  }
}

function releaseMask(source) {
  setEnabled(source, false);
  const sv = softVision.meshes.get(source);
  if (sv) { sv.mesh.destroy(); sv.geometry.destroy(); softVision.meshes.delete(source); if (canvas?.masks?.vision) canvas.masks.vision.renderDirty = true; }
  const st = source[KEY];
  if (st?.rt && !handMaskOver(source, st)) st.rt.destroy(true);
  if (st) st.rt = null;
  st?.baseRt?.destroy(true);
  st?.baseSprite?.destroy();
  if (st) { st.baseRt = null; st.baseSprite = null; st.baseKey = null; }
  if (st?.dyn) { st.dyn.hull?.mesh?.destroy(); st.dyn.hull?.geometry?.destroy(); releaseDynCache(st.dyn.cache); st.dyn = null; }
  if (st?.cache) { st.cache.users--; st.cache = null; }
  if (st?.rooms) { st.rooms.users--; st.rooms = null; }
  if (st?.hull) { st.hull.mesh?.destroy(); st.hull.geometry?.destroy(); st.hull = null; }
  pendingDraws.delete(source);
  const sprite = debugSprites.get(source);
  if (sprite) { sprite.destroy(); debugSprites.delete(source); }
}

/* -------------------------------------------- */
/*  Shader injection                            */
/* -------------------------------------------- */

/** Mask variants of Foundry's light shader classes, built once per class. */
const maskShaders = new Map();
/** Why a shader class couldn't be patched, by class name (for diagnose()). */
const shaderFailures = {};
/** How often a mesh got its shader swapped at draw time (for diagnose()). */
const shaderSwaps = { count: 0 };

const MASK_UNIFORMS = () => ({ penumbraMask: PIXI.Texture.WHITE, penumbraEnabled: 0, penumbraRect: new Float32Array([0, 0, 1, 1]), penumbraAdd: 0, penumbraExpo: 0, penumbraLevelCut: 0, penumbraTintCut: 0 });

/**
 * The fragment source a shader class builds. v14 builds it in the static
 * method _createFragmentShader() from chunks; older versions had a static
 * fragmentShader string. (Same finding as Penumbra – Spot 0.3.2.)
 */
function baseFragment(Base) {
  if (typeof Base._createFragmentShader === "function") return { via: "_createFragmentShader", src: Base._createFragmentShader() };
  if (typeof Base.fragmentShader === "string") return { via: "fragmentShader", src: Base.fragmentShader };
  return { via: "none", src: undefined };
}

function maskShaderFor(Base) {
  if (!Base || Base.penumbraMask) return Base;
  if (maskShaders.has(Base)) return maskShaders.get(Base);
  let Derived = Base;
  try {
    const { via, src } = baseFragment(Base);
    const frag = injectMask(src);
    if (frag) {
      const cls = via === "_createFragmentShader"
        ? class extends Base {
          static penumbraMask = true;
          static _createFragmentShader(...args) {
            const out = super._createFragmentShader(...args);
            return injectMask(out) ?? out;
          }
          static get defaultUniforms() { return { ...(super.defaultUniforms ?? {}), ...MASK_UNIFORMS() }; }
        }
        : class extends Base {
          static penumbraMask = true;
          static fragmentShader = frag;
          static get defaultUniforms() { return { ...(super.defaultUniforms ?? {}), ...MASK_UNIFORMS() }; }
        };
      // A unique name, in case anything caches programs by class name.
      Object.defineProperty(cls, "name", { value: `PenumbraSoft${Base.name || "Shader"}` });
      Derived = cls;
      log(`shader patched ${Base.name} via ${via}`);
    } else {
      shaderFailures[Base.name] = typeof src === "string"
        ? `unexpected fragment source (via ${via})`
        : `no fragment source (_createFragmentShader: ${typeof Base._createFragmentShader}, fragmentShader: ${typeof Base.fragmentShader})`;
      log(`shader not patched ${Base.name}: ${shaderFailures[Base.name]}`);
    }
  } catch (err) {
    shaderFailures[Base?.name] = String(err);
    console.error(`${MODULE_ID} | soft-shadows | failed to patch ${Base?.name}`, err);
  }
  maskShaders.set(Base, Derived);
  return Derived;
}

/* -------------------------------------------- */
/*  Debug overlay                               */
/* -------------------------------------------- */

/** Source -> sprite showing its mask (red = blocked by full walls, green = limited). */
const debugSprites = new Map();

function drawDebugSprite(source) {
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
  const w = Math.max(1.5, canvas.dimensions.size / 40);
  for (const sw of st.sweeps ?? []) if (sw.flat.length >= 6) g.lineStyle(w * 0.5, 0xffffff, 0.35).drawPolygon(sw.flat);
  const hard = st.hardShape ?? source.shape;
  if (hard?.points?.length >= 6) g.lineStyle(w, 0xffd400, 0.9).drawPolygon(hard.points);
  if (st.detectShape?.points?.length >= 6) g.lineStyle(w, 0x00e5ff, 0.9).drawPolygon(st.detectShape.points);
}

function clearDebugSprites() {
  for (const s of debugSprites.values()) s.destroy();
  debugSprites.clear();
}

/* -------------------------------------------- */
/*  API                                         */
/* -------------------------------------------- */

/** Console helper: how a light's layer shaders look. Prints a JSON line to copy. */
function diagnose(source) {
  const all = [...(canvas.effects?.lightSources?.values?.() ?? [])];
  source ??= canvas.lighting?.controlled?.[0]?.lightSource
    ?? all.filter(s => s?.[KEY]?.on).sort((a, b) => (b[KEY].cache?.graph.edges.length ?? 0) - (a[KEY].cache?.graph.edges.length ?? 0))[0]
    ?? all[0];
  // A placeable (canvas.lighting.controlled[0]) works too: its light source.
  if (source && !source.data && "lightSource" in source) source = source.lightSource;
  if (!source?.data) return console.log(`${MODULE_ID} | soft-shadows | no light source found (light off or out of reach?)`);
  const st = source[KEY];
  const out = {
    source: source.sourceId, class: source.constructor?.name, softened: shouldSoften(source),
    maskOn: !!st?.on, maskSize: st?.rt ? `${st.rt.width}x${st.rt.height}` : "none",
    edgesFrom: st?.edgesFrom ?? "none", walls: st?.cache?.graph.edges.length ?? 0, faces: st?.cache?.graph.faces.length ?? 0, rooms: st?.rooms ? { faces: st.rooms.graph.faces.length, inside: locateLight(st.rooms.graph, source.data.x, source.data.y).face } : null,
    polygonEdges: source.shape?.edges ? (source.shape.edges.size ?? source.shape.edges.length) : "absent",
    shape: st?.shapeInfo ?? "none", hardPoints: (st?.hardShape?.points.length ?? 0) / 2, shapePoints: (source.shape?.points?.length ?? 0) / 2,
    clipper: !!globalThis.ClipperLib, preview: Object.fromEntries([...preview].map(([k, v]) => [k.replace(`${FEATURE}.`, ""), v])), pendingDraws: pendingDraws.size,
    config: lightConfig(source), flags: storedFlags(lightDocument(source)),
    heights: st?.heights ?? null, pxPerUnit: pxPerUnit(),
    walls: (() => { if (st) { st.wantReport = true; try { updateMask(source); } finally { st.wantReport = false; } } return st?.wallReport ?? null; })(),
    wallHeightModule: !!game.modules.get?.("wall-height")?.active,
    areas: {
      hard: Math.round(polyArea(st?.hardShape?.points ?? source.shape?.points ?? [])),
      shape: Math.round(polyArea(source.shape?.points ?? [])),
      detect: Math.round(polyArea(st?.detectShape?.points ?? [])),
      circle: Math.round(Math.PI * sourceRadius(source) ** 2)
    },
    center: [Math.round(source.data?.x), Math.round(source.data?.y)], radius: Math.round(sourceRadius(source)), sweepRadius: Math.round(st?.hardShape?.config?.radius ?? source.shape?.config?.radius ?? NaN), maxR: Math.round(canvas.dimensions?.maxR ?? NaN), bulb: Math.round(bulbRadius(source)),
    sweeps: (st?.sweeps ?? []).map(({ flat, ...rest }) => rest),
    spec: st?.spec ? { x: Math.round(st.spec.x), y: Math.round(st.spec.y), bulb: Math.round(st.spec.bulb), range: Math.round(st.spec.range), rect: st.spec.rect.map(Math.round), hull: st.spec.hull, detect: st.spec.detect, heights: st.spec.heights } : null,
    maskRect: st?.uvRect ? [...st.uvRect].map(v => +v.toFixed(4)) : null,
    failures: { ...shaderFailures }, drawSwaps: shaderSwaps.count, layers: {}, exposure: exposure.diagnose(), visionPatched,
    perf: perfReport()
  };
  for (const [name, layer] of Object.entries(source.layers ?? {})) {
    const sh = layer?.shader ?? layer?.mesh?.shader;
    const base = sh?.constructor?.penumbraMask ? Object.getPrototypeOf(sh.constructor) : sh?.constructor;
    let frag;
    try { frag = base ? baseFragment(base).src : undefined; } catch (err) { frag = String(err); }
    out.layers[name] = {
      shaderClass: sh?.constructor?.name ?? "none",
      meshShaderSame: layer?.mesh ? layer.mesh.shader === layer.shader : "no mesh",
      layerKeys: Object.keys(layer ?? {}).join(","),
      fragHas: typeof frag === "string"
        ? { vUvs: frag.includes("vUvs"), main: /void\s+main/.test(frag), glFragColor: frag.includes("gl_FragColor"),
          outVec4: (frag.match(/out\s+(?:\w+\s+)?vec4\s+\w+/) ?? [null])[0], es300: /#version\s+300/.test(frag), length: frag.length }
        : typeof frag,
      patched: !!sh?.uniforms && "penumbraEnabled" in sh.uniforms,
      enabled: sh?.uniforms?.penumbraEnabled,
      maskBound: !!st?.rt && sh?.uniforms?.penumbraMask === st.rt
    };
  }
  console.log(`${MODULE_ID} | soft-shadows | diagnose`, out);
  console.log(JSON.stringify(out));
  return out;
}

/** The feature's API: game.modules.get("penumbra").api.softShadows. */
/** Internals for the Node tests (test/soft-heights.test.mjs). */
export const _test = { KEY, lowShadowTest, lowWallHides, eyeAt, revealEyes, tokenPictureCorners, syncSoftVision, withVisionShapes, softVision, lightConfig, wallBounds, edgeHeightBounds, isOpenDoor, inLineWith, lightEdges, edgesToSegments, isDynamicEdge, perfReport, resetPerf, perf: () => perf, settleEdges: () => seedEdgeMotion(), stateOf: source => source?.[KEY] ?? null };

/** A world that changed the old default bulb (a radius) gets it as a diameter, once (active GM). */
function migrateBulb() {
  try {
    if (!game.user?.isGM || game.settings.get(MODULE_ID, S("bulbMigrated"))) return;
    const old = Number(game.settings.get(MODULE_ID, S("lightSize")));
    const tasks = [game.settings.set(MODULE_ID, S("bulbMigrated"), true)];
    if (Number.isFinite(old) && old !== 0.25 && Number(game.settings.get(MODULE_ID, S("bulbSize"))) === 0.5) tasks.push(game.settings.set(MODULE_ID, S("bulbSize"), old * 2));
    Promise.all(tasks).catch(err => console.error(`${MODULE_ID} | soft-shadows | bulb size migration`, err));
  } catch { /* settings not ready */ }
}

export function ready() {
  migrateBulb();
  return {
    /** Re-initialize all lights (e.g. after changing settings from a macro). */
    refresh: () => canvas.perception.update({ initializeLighting: true }),
    /** The mask texture of a light source (debugging). */
    maskFor: source => source?.[KEY]?.rt ?? null,
    /** The world rect [x, y, w, h] a light source's mask covers (its texels on a stable grid, so a little larger than asked). */
    maskRect: source => (source?.[KEY]?.rect ? [...source[KEY].rect] : null),
    /** The wall graph (segments and closed faces) a light source's mask was drawn from (debugging). */
    graph: source => source?.[KEY]?.cache?.graph ?? null,
    /** A light source's effective Penumbra config: { mode, on, size, darkness }. */
    config: source => lightConfig(source),
    /** Draw any pending masks now (normally done just before each canvas render). */
    flush: () => flushDraws(),
    /** A light's bulb as gobos read it (0.50.35, for checking): { px, h } (radius, height px), { deg }, or null. */
    bulb: source => { try { return softHooks.bulbOf?.(source?.lightSource ?? source) ?? null; } catch (err) { return String(err); } },
    /** Print and return shader diagnostics for a light source (default: the first softened one). */
    diagnose,
    /** Timing since the last reset: mask updates per light and per kind, wall cache hits / misses per second, draws. perf(true) resets. */
    perf: (reset = false) => { const out = perfReport(); if (reset) resetPerf(); console.log(`${MODULE_ID} | soft-shadows | perf`, out); return out; },
    resetPerf,
    /** How far (px) what tokens see of a softened light is pulled in off walls; visionInset(px) sets it (this client, until reload). */
    /** How far (mask texels) what tokens see reads the shadow mask towards the light; visionNudge(n) sets it (this client, until reload). */
    /** Tokens revealed over a low wall's shadow by their eyes (revealEyes): reveal(false) turns it off (this client, until reload), to tell it apart from other modules' sight. */
    reveal: on => { if (on !== undefined) { REVEAL_ON = !!on; canvas.perception.update({ refreshVision: true }); } return REVEAL_ON; },
    visionNudge: n => { if (Number.isFinite(Number(n))) { VISION_NUDGE = Math.max(0, Number(n)); canvas.perception.update({ refreshLighting: true, refreshVision: true }); } return VISION_NUDGE; },
    /** Log each "is this point lit?" test that lands in a directional light's low-wall shadow (elevation passed, eye used, result). */
    lowWallLog: on => { lightTest.log = on !== false; return lightTest.log; },
    visionInset: px => { if (Number.isFinite(Number(px))) { VISION_INSET = Math.max(0, Number(px)); canvas.perception.update({ refreshLighting: true, refreshVision: true }); } return VISION_INSET; }
  };
}
