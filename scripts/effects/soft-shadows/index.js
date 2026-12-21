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
 * Finite shadows: with Wall Profile tops, a wall below the light's bulb casts a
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
 * finishShapes (light/shape-finish.js) themselves. Soft Shadows reads each through
 * describeLight(source) (light/descriptor.js): softSpec(spec, cfg) (bulb,
 * heights, mask rect, ...), clipShape(points) (detection and lit area clipped
 * to a spot's pool), potential with potentialUniforms() (how strongly the
 * light lights a point, for the soft vision edge), sizeUnit "deg" (bulb size
 * as an angle).
 *
 * Settings: softShadows.* (see registerSettings). Per light:
 *   flags.penumbra.shadows = { mode, bulb, size, tint } on Ambient Lights and Tokens
 *   (was flags["penumbra-soft-shadows"].shadows; still read as a fallback).
 *
 * Targets Foundry v14 only.
 */

import * as exposure from "../../exposure.js";
import { MODULE_ID } from "../../core/ids.js";
import { FLAGS } from "../../core/flag-schema.js";
import { errorOnce } from "../../core/report.js";
import { flagChanged } from "../../host/flags.js";
import { onDefaultWallHeightChanged } from "../../host/heights.js";
import { onLightEvent } from "../../host/light-events.js";
import { onTearDown } from "../../host/lifetime.js";
import { sourceRadius, visualized } from "../../host/lights.js";
import { debugOn } from "../../host/settings.js";
import { patchedShader } from "../../host/shader-patch.js";
import { wrapPath } from "../../host/wrap.js";
import { onShapesFinished } from "../../light/shape-finish.js";
import { provideMaskService } from "../../light/mask-service.js";
import { preview, reinit, schedulePreviewRefresh, onSettingsInput, sheetPreview, previewOff, rebuildSourcesOf, refreshLights, lightConfig, shouldSoften } from "./config.js";
import { lightTest, eyeAt, lowWallHides, lowShadowTest, patchDetection, finishShapes } from "./detection.js";
import { diagnose, perfReading, perfReport, resetPerf } from "./diagnose.js";
import { cancelViewRefit, scheduleViewRefit, fail, updateMask, installMaskDraws, startMaskDraws, stopMaskDraws, flushDraws, sweepHandover, releaseMask, onMaskUpdated, onMaskDrawn, onMaskReleased } from "./mask.js";
import { applyMaskUniforms, applyBrightness, syncCompanions, ensureMaskShader } from "./mask-shader.js";
import { drawBulbRings, clearRings, patchFieldOutline, clearViz, scheduleViz, clearDebugSprites, drawDebugSprite, dropDebugSprite } from "./overlays.js";
import { MASK_SERVICE } from "./service.js";
import { injectTokenSheet } from "./sheet.js";
import { KEY, S, active, setActive, setDebug, perf } from "./state.js";
import { softVision, syncSoftVision, refitSoftVision, dropSoftVision, tokenPictureCorners, revealEyes, withVisionShapes, patchVision, clearSoftVision, reveal, visionNudge, visionInset } from "./vision.js";
import { inLineWith, lightEdges, edgesToSegments, clearWallCaches } from "./walls.js";

export { MIN_BULB, MIN_BULB_DEG } from "./config.js";
export { spotOutlines } from "./overlays.js";
export { buildSheetSection, setSheetUI } from "./sheet.js";
export { setSheetPreview } from "./config.js";

const CLASS_PATH = "foundry.canvas.sources.PointLightSource";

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
  // The default bulb's diameter. lightSize (a radius, before) stays registered, hidden: a world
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
  // Shadow Darkness is gone (shadows are all of a light's light kept out; Shadow Tint lifts them instead).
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
  setDebug(debugOn());
  Hooks.on("penumbraDebug", v => { setDebug(v); reinit(); });
  Hooks.on("penumbraQuality", reinit);
  // How lights combine changed (saved, or previewed in the settings window): every light's uniforms and blend again.
  const reblend = () => {
    syncCompanions();
    for (const src of canvas?.effects?.lightSources?.values?.() ?? []) {
      try { applyBrightness(src); }
      catch (err) { errorOnce("soft.reblend", "a light's brightness couldn't be blended again; it keeps the last blend", err); }
    }
    if (canvas?.ready) canvas.perception.update({ refreshLighting: true });
  };
  Hooks.on("penumbraLightBlend", reblend);
  Hooks.on("lightingRefresh", () => { try { syncCompanions(); } catch (err) { console.error(`${MODULE_ID} | soft-shadows | lights adding up`, err); } });
  Hooks.on("penumbraSettingsPreview", key => { if (!key || key === "general.lightBlend" || key === "general.brightnessAt") reblend(); });

  patchLightSource();
  // Ahead of Exposure in the draw slot, the order a drawn scene gave them.
  installMaskDraws();
  onMaskUpdated(drawDebugSprite);
  onMaskDrawn(refitSoftVision);
  onMaskReleased(dropSoftVision);
  onMaskReleased(dropDebugSprite);
  exposure.init();
  patchDetection();
  patchVision();
  patchFieldOutline();
  installHooks();
  onShapesFinished(finishShapes);
  provideMaskService(MASK_SERVICE);
  setActive();
}

export const isActive = () => active;
export { perfReading };

function installHooks() {
  // Dotted rings at point lights' bulb sizes (follow the sheet's live preview through lighting refreshes).
  for (const h of ["drawAmbientLight", "refreshAmbientLight", "deleteAmbientLight", "controlAmbientLight"]) onLightEvent(h, "softShadows.rings", drawBulbRings);
  for (const h of ["lightingRefresh", "canvasReady", "activateLightingLayer", "deactivateLightingLayer", "activateCanvasLayer"]) Hooks.on(h, drawBulbRings);
  onTearDown("softShadows.rings", () => { clearRings(); sweepHandover(true); });
  // Tokens whose eyes clear a low wall's shadow are drawn into vision (revealEyes): drawn again as one moves or
  // changes height, while a directional light has low-wall shadows.
  onLightEvent("refreshToken", "softShadows.revealEyes", (token, flags) => {
    if (!(flags?.refreshPosition || flags?.refreshElevation || flags?.refreshSize)) return;
    for (const src of canvas?.effects?.lightSources?.values?.() ?? []) if (lowShadowTest(src)) { canvas.perception.update({ refreshVision: true }); return; }
  });
  // Lighting initializes on a later frame, after the edge clock has advanced the wall epoch.
  onDefaultWallHeightChanged(() => reinit());
  onTearDown("softShadows.caches", () => {
    clearViz();
    cancelViewRefit();
    stopMaskDraws();
    clearWallCaches();
    clearSoftVision();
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
    onLightEvent(hook, "softShadows.settings", (doc, changes) => {
      if (flagChanged(changes, FLAGS.shadows)) rebuildSourcesOf(doc);
    });
  }

  Hooks.on("lightingRefresh", () => { if (visualized.size) scheduleViz(); });
  Hooks.on("penumbraVisualize", () => scheduleViz());
  // View-following masks (directional lights) are redrawn when the view leaves them.
  Hooks.on("canvasPan", () => scheduleViewRefit());
  Hooks.on("canvasReady", startMaskDraws);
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

  // Swap each layer's shader class for one that multiplies by the mask.
  wrap(cls, "_configureShaders", function (wrapped, ...args) {
    const shaders = wrapped(...args);
    for (const k of Object.keys(shaders ?? {})) shaders[k] = patchedShader(shaders[k], ["mask"]);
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

/** Internals for the tests. */
export const _test = { KEY, lowShadowTest, lowWallHides, eyeAt, revealEyes, tokenPictureCorners, syncSoftVision, withVisionShapes, softVision, lightConfig, inLineWith, lightEdges, edgesToSegments, perfReport, resetPerf, perf: () => perf, stateOf: source => source?.[KEY] ?? null };

/** A world that changed the old default bulb (a radius) gets it as a diameter, once (active GM). */
function migrateBulb() {
  if (!game.user.isGM || game.settings.get(MODULE_ID, S("bulbMigrated"))) return;
  const old = game.settings.get(MODULE_ID, S("lightSize"));
  const tasks = [game.settings.set(MODULE_ID, S("bulbMigrated"), true)];
  if (old !== 0.25 && game.settings.get(MODULE_ID, S("bulbSize")) === 0.5) tasks.push(game.settings.set(MODULE_ID, S("bulbSize"), old * 2));
  Promise.all(tasks).catch(err => console.error(`${MODULE_ID} | soft-shadows | bulb size migration`, err));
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
    bulb: source => MASK_SERVICE.bulbOf(source?.lightSource ?? source),
    /** Print and return shader diagnostics for a light source (default: the first softened one). */
    diagnose: source => diagnose(source, exposure.diagnose),
    /** Timing since the last reset: mask updates per light and per kind, wall cache hits / misses per second, draws. perf(true) resets. */
    perf: (reset = false) => { const out = perfReport(); if (reset) resetPerf(); console.log(`${MODULE_ID} | soft-shadows | perf`, out); return out; },
    resetPerf,
    perfReading,
    reveal,
    visionNudge,
    /** Log each "is this point lit?" test that lands in a directional light's low-wall shadow (elevation passed, eye used, result). */
    lowWallLog: on => { lightTest.log = on !== false; return lightTest.log; },
    visionInset
  };
}
