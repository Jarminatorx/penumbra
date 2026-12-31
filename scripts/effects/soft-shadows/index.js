import { MODULE_ID } from "../../core/ids.js";
import { FLAGS } from "../../core/flag-schema.js";
import { circle } from "../../core/polygon.js";
import { errorOnce, reportError } from "../../core/report.js";
import { defineFeature, isRunning } from "../../host/lifecycle/feature.js";
import { flagChanged } from "../../host/scene/flags.js";
import { sourceRadius, lightSources } from "../../host/scene/lights.js";
import { onLightSurfacesChanged } from "../../host/scene/surfaces.js";
import { onTerrainChanged } from "../../host/scene/terrain.js";
import { patchedShader } from "../../host/render/shader-patch.js";
import { onShapesFinished } from "../../light/shape/finish.js";
import { provideMaskService } from "../../light/shape/mask-service.js";
import { reinit, schedulePreviewRefresh, sheetClosed, rebuildSourcesOf, lightConfig, shouldSoften } from "./config.js";
import { logLowWallTests, eyeAt, lowWallHides, lowShadowTest, patchDetection, finishShapes } from "./detection.js";
import { diagnose, perfReading, perfReport, resetPerf } from "./diagnose.js";
import { cancelViewRefit, scheduleViewRefit, fail, updateMask, installMaskDraws, startMaskDraws, stopMaskDraws, flushDraws, sweepHandover, releaseMask, onMaskUpdated, onMaskDrawn, onMaskReleased } from "./mask.js";
import { applyMaskUniforms, ensureMaskShader } from "./mask-shader.js";
import { drawBulbRings, clearRings, patchFieldOutline, clearViz, scheduleViz, clearDebugSprites, drawDebugSprite, dropDebugSprite } from "./overlays.js";
import { dropGroundShades } from "./ground-shade.js";
import { MASK_SERVICE } from "./service.js";
import { FEATURE, KEY, S, setDebug, perf } from "./state.js";
import { softVision, syncSoftVision, refitSoftVision, dropSoftVision, tokenPictureCorners, revealEyes, withVisionShapes, patchVision, clearSoftVision, reveal, visionNudge, visionInset } from "./vision.js";
import { inLineWith, lightEdges, edgesToSegments, clearWallCaches } from "./walls.js";
import { visualized } from "../../light/marker/visualize.js";

export { MIN_BULB, MIN_BULB_DEG } from "./config.js";
export { spotOutlines } from "./overlays.js";

const CLASS_PATH = "foundry.canvas.sources.PointLightSource";

// Registered whether or not the feature is on, so the values and the master toggle stay visible.
function registerSettings() {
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
  // bulbSize is a diameter; lightSize, a radius, stays registered and hidden for migrateBulb.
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
  // Stays registered and hidden: the migration from the standalone module writes it.
  game.settings.register(MODULE_ID, S("shadowStrength"), { scope: "world", config: false, type: Number, default: 1 });
  // Foundry registers keybindings only during init; this one is inert while the feature is off.
  game.keybindings.register(MODULE_ID, "softShadowsToggle", {
    name: "PENUMBRA.SoftShadows.Toggle",
    editable: [{ key: "KeyS", modifiers: ["Shift", "Alt"] }],
    onDown: () => {
      if (!isRunning("softShadows")) return false;
      const on = !game.settings.get(MODULE_ID, S("thisClient"));
      game.settings.set(MODULE_ID, S("thisClient"), on);
      ui.notifications?.info(game.i18n.localize(`PENUMBRA.SoftShadows.Toggled${on ? "On" : "Off"}`));
      return true;
    }
  });
}

let services = null;

// key: the settings window changed an unsaved value; dropped: it closed and dropped those it held.
function onSettingsPreview(key, dropped) {
  const keys = key ? [key] : dropped;
  if (keys.some(k => k.startsWith(`${FEATURE}.`))) schedulePreviewRefresh();
}

function init(host) {
  services = host;
  setDebug(host.debugOn());
  host.on("penumbraDebug", v => { setDebug(v); reinit(); });
  host.on("penumbraQuality", reinit);
  host.on("penumbraSettingsPreview", onSettingsPreview);

  patchLightSource(host);
  // Exposure follows Soft Shadows in penumbra.js's list, so the masks draw ahead of it in the draw slot.
  installMaskDraws(host);
  onMaskUpdated(drawDebugSprite);
  onMaskDrawn(refitSoftVision);
  onMaskReleased(dropSoftVision);
  onMaskReleased(dropDebugSprite);
  patchDetection(host);
  patchVision(host);
  patchFieldOutline(host);
  installHooks(host);
  onShapesFinished(finishShapes);
  provideMaskService(MASK_SERVICE);
}

export { perfReading };

function installHooks(host) {
  installRingHooks(host);
  installWallHooks(host);
  installSheetHooks(host);
  installViewHooks(host);
}

function installRingHooks(host) {
  // Dotted rings at point lights' bulb sizes follow the sheet's live preview through lighting refreshes.
  for (const h of ["drawAmbientLight", "refreshAmbientLight", "deleteAmbientLight", "controlAmbientLight"]) host.onLightEvent(h, "softShadows.rings", drawBulbRings);
  for (const h of ["lightingRefresh", "canvasReady", "activateLightingLayer", "deactivateLightingLayer", "activateCanvasLayer"]) host.on(h, drawBulbRings);
  host.onTearDown("softShadows.rings", () => { clearRings(); sweepHandover(true); });
}

const tokenMoved = flags => Boolean(flags.refreshPosition || flags.refreshElevation || flags.refreshSize);

function anyLowShadow() {
  for (const src of lightSources()) if (lowShadowTest(src)) return true;
  return false;
}

function installWallHooks(host) {
  // A token whose eyes clear a low wall's shadow is drawn into vision, so vision refreshes as one moves or changes height.
  host.onLightEvent("refreshToken", "softShadows.revealEyes", (token, flags) => {
    if (tokenMoved(flags) && anyLowShadow()) canvas.perception.update({ refreshVision: true });
  });
  // Lighting initializes on a later frame, after the edge clock has advanced the wall epoch.
  host.onDefaultWallHeightChanged(() => reinit());
  onLightSurfacesChanged("softShadows.surfaces", reinit);
  onTerrainChanged(reinit);
  host.onTearDown("softShadows.caches", () => {
    clearViz();
    cancelViewRefit();
    stopMaskDraws();
    dropGroundShades();
    clearWallCaches();
    clearSoftVision();
    clearDebugSprites();
  });
}

// Foundry skips re-initializing a light on a flag-only update.
function rebuildOnFlagChange(doc, changes) {
  if (flagChanged(changes, FLAGS.shadows)) rebuildSourcesOf(doc);
}

function installSheetHooks(host) {
  for (const hook of ["closeAmbientLightConfig", "closeTokenConfig"]) host.on(hook, app => sheetClosed(app.document));
  for (const hook of ["updateAmbientLight", "updateToken"]) host.onLightEvent(hook, "softShadows.settings", rebuildOnFlagChange);
}

function installViewHooks(host) {
  host.on("lightingRefresh", () => { if (visualized.size) scheduleViz(); });
  host.on("penumbraVisualize", () => scheduleViz());
  // Directional lights' masks follow the view.
  host.on("canvasPan", () => scheduleViewRefit());
  host.on("canvasReady", startMaskDraws);
}

const missing = "that part of Soft Shadows is off";

function patchLightSource(host) {
  if (!foundry.canvas.sources.PointLightSource) {
    errorOnce("soft.noPointLightSource", "soft-shadows | PointLightSource not found; Soft Shadows is off", new Error(CLASS_PATH));
    return;
  }
  const wrap = (method, fn) => host.wrap(`${CLASS_PATH}.prototype.${method}`, fn, missing);
  wrap("_configureShaders", configureMaskShaders);
  wrap("_updateGeometry", updateCircleGeometry);
  wrap("_drawMesh", drawMaskedMesh);
  wrap("_updateCommonUniforms", commonUniformsWithMask);
  wrap("initialize", initializeWithMask);
  wrap("destroy", destroyWithMask);
}

// The wrappers below run with a PointLightSource as `this`.

function configureMaskShaders(wrapped, ...args) {
  const shaders = wrapped(...args);
  for (const k of Object.keys(shaders)) shaders[k] = patchedShader(shaders[k], ["mask"]);
  return shaders;
}

const keepsOwnGeometry = source => !shouldSoften(source) || !source.shape || Boolean(source[KEY]?.hardShape);

// Foundry's shape would cut each penumbra at the hard edge and turn the umbra into fog, so source.shape becomes the full circle.
// Detection takes the area the bulb reaches; the hard polygon is kept for its walls.
// The render mesh spans the full circle so the penumbra can pass the hard edge; source.shape stays the hard polygon here.
function updateCircleGeometry(wrapped, ...args) {
  if (keepsOwnGeometry(this)) return wrapped(...args);
  const hard = this.shape;
  this.shape = circleShape(this);
  try { return wrapped(...args); }
  finally { this.shape = hard; }
}

// Foundry creates layer shaders from defaultUniforms when it draws the meshes, after initialize.
function drawMaskedMesh(wrapped, layerId, ...args) {
  const mesh = wrapped(layerId, ...args);
  try { ensureMaskShader(this, layerId, mesh); }
  catch (err) { errorOnce("soft.patchMesh", `soft-shadows | failed to patch a light mesh`, err); }
  return mesh;
}

function commonUniformsWithMask(wrapped, shader, ...args) {
  const result = wrapped(shader, ...args);
  try { if ("penumbraEnabled" in shader.uniforms) applyMaskUniforms(this, [shader]); }
  catch (err) { errorOnce("soft.maskUniforms", `soft-shadows | failed to set mask uniforms`, err); }
  return result;
}

// Foundry has set up shaders and meshes for the new position by this point.
function initializeWithMask(wrapped, ...args) {
  const result = wrapped(...args);
  try { updateMask(this); } catch (err) { fail(this, err); }
  return result;
}

function destroyWithMask(wrapped, ...args) {
  try { releaseMask(this); } catch (err) { errorOnce("soft.release", "soft-shadows | a destroyed light kept its mask", err); }
  return wrapped(...args);
}

function circleShape(source) {
  const shape = new PIXI.Polygon(circle(source.data.x, source.data.y, sourceRadius(source), 64));
  // Other code reads origin and config off source polygons.
  shape.origin = source.shape.origin;
  shape.config = source.shape.config;
  return shape;
}

const stateOf = source => source?.[KEY] ?? null;
const maskFor = source => stateOf(source)?.rt ?? null;
const graphOf = source => stateOf(source)?.cache?.graph ?? null;

// The world rect [x, y, w, h] the mask covers: on a stable texel grid, so a little larger than asked.
function maskRectOf(source) {
  const rect = stateOf(source)?.rect;
  return rect ? [...rect] : null;
}

// perf(true) resets the timing.
function logPerf(reset = false) {
  const out = perfReport();
  if (reset) resetPerf();
  console.log(`${MODULE_ID} | soft-shadows | perf`, out);
  return out;
}

// Internals for the tests.
export const _test = { KEY, lowShadowTest, lowWallHides, eyeAt, revealEyes, tokenPictureCorners, syncSoftVision, withVisionShapes, softVision, lightConfig, inLineWith, lightEdges, edgesToSegments, perfReport, resetPerf, perf: () => perf, stateOf };

// lightSize holds a radius; bulbSize holds a diameter. The active GM converts a changed value.
function migrateBulb() {
  if (!game.user.isGM || game.settings.get(MODULE_ID, S("bulbMigrated"))) return;
  const old = game.settings.get(MODULE_ID, S("lightSize"));
  const tasks = [game.settings.set(MODULE_ID, S("bulbMigrated"), true)];
  if (old !== 0.25 && game.settings.get(MODULE_ID, S("bulbSize")) === 0.5) tasks.push(game.settings.set(MODULE_ID, S("bulbSize"), old * 2));
  Promise.all(tasks).catch(err => reportError(`soft-shadows | bulb size migration`, err));
}

function ready() {
  migrateBulb();
  return {
    refresh: () => canvas.perception.update({ initializeLighting: true }),
    maskFor,
    maskRect: maskRectOf,
    graph: graphOf,
    config: source => lightConfig(source),
    // Pending masks normally draw just before each canvas render.
    flush: () => flushDraws(),
    // A light's bulb as gobos read it: { px, h } (radius and height, px), { deg }, or null.
    bulb: source => MASK_SERVICE.bulbOf(source?.lightSource ?? source),
    diagnose: diagnoseLight,
    perf: logPerf,
    resetPerf,
    perfReading,
    reveal,
    visionNudge,
    // Logs each lit test that lands in a directional light's low-wall shadow.
    lowWallLog: logLowWallTests,
    visionInset
  };
}

const diagnoseLight = source => diagnose(source, () => services.diagnose("exposure"));

export const feature = defineFeature({ id: "softShadows", toggle: S("enabled"), registerSettings, init, ready, diagnose: diagnoseLight });
