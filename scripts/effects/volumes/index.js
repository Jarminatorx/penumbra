/**
 * Volumetrics (feature "volumes"): rays, motes and mist in the air of an Ambient Light, tinted by the light.
 *   point        rays radiating from the light, cut by walls (its lit shape)
 *   spotlight    a visible beam from the light to its pool
 *   directional  parallel shafts across the scene, through gaps in walls
 *
 * - One entry per light with volumes on (entries.js): a procedural fragment shader (shader.js), ADD blend. Lights
 *   with volumes off cost nothing; an element too faint to see is skipped.
 * - Clipped to the light's lit polygon (build.js; the hull of light + pool for a spotlight) and, where the light has
 *   a shadow mask, shaded by it (draw.js). A spotlight's beam is stopped by the walls in it (spotWalls).
 *   Walls, edges and perception are read, never changed.
 * - Each light is checked cheaply (changeKey) when a hook reports a change, and every CHECK_MS; only a light that
 *   changed is rebuilt. Drag clones are drawn instead of the saved light while they exist (lights.js); an open
 *   sheet's Volumetrics tab is read every frame (sheets.js; its Preview switch, when off, shows the saved values).
 * - Drawn in the interface group after the token layer (order.js), and kept inside what the viewer sees by
 *   a texture of Foundry's vision (sight.js), or a mask of the sight lines where that can't be drawn.
 *
 * Per light: flags.penumbra.volumes (flags["penumbra-volumes"].volume, the standalone module's, still read until
 * migrated).
 * Settings: volumes.enabled (world master toggle), volumes.thisClient, volumes.daylight, volumes.defaultOn,
 * volumes.look. Shift+Alt+V toggles this client.
 * API: game.modules.get("penumbra").api.volumes.
 *
 * Targets Foundry v14 only.
 */

import { FLAGS } from "../../core/flag-schema.js";
import { MODULE_ID } from "../../core/ids.js";
import { ELEMENTS, FALLOFF } from "../../core/volume-geometry.js";
import { defineFeature, isRunning } from "../../host/lifecycle/feature.js";
import { flagField } from "../../host/scene/flags.js";
import { volumeOf } from "./config.js";
import { diagnose, stopWatch, watch } from "./diagnose.js";
import { tick, viewRect } from "./draw.js";
import { drawRoot, leaveScene, runsIn, volumeRoot } from "./root.js";
import { onLightChange, setSheetPreview, sheetClosed } from "./sheets.js";
import { applyVisionFilter, sightTarget } from "./sight.js";
import { FEATURE, label, settingKey, setDebug, setting } from "./setup.js";
import { checkLights, scheduleSync } from "./sync.js";
import { orderSoon } from "./order.js";
import { cutSprites, cutTarget, tokenCut } from "./tokens.js";
import { entriesById } from "./entries.js";

function registerSettings() {
  const reg = (key, data) => game.settings.register(MODULE_ID, settingKey(key), {
    name: `PENUMBRA.Volumes.Settings.${key}.Name`, hint: `PENUMBRA.Volumes.Settings.${key}.Hint`, config: true, ...data
  });
  reg("enabled", { scope: "world", type: Boolean, default: true, requiresReload: true });
  reg("thisClient", { scope: "client", type: Boolean, default: true, onChange: scheduleSync });
  reg("daylight", { scope: "world", type: Number, default: 0.3, range: { min: 0, max: 1, step: 0.05 } });
  reg("defaultOn", { scope: "world", type: Boolean, default: false, onChange: scheduleSync });
  // The look lights using defaults get (Volumetrics tab → Save as world default).
  game.settings.register(MODULE_ID, settingKey("look"), { scope: "world", config: false, type: Object, default: {}, onChange: scheduleSync });

  // Keybindings can only be registered during init; inert while the feature is off.
  game.keybindings.register(MODULE_ID, "volumesToggle", {
    name: "PENUMBRA.Volumes.Settings.toggle.Name",
    editable: [{ key: "KeyV", modifiers: ["Shift", "Alt"] }],
    onDown: () => {
      if (!isRunning(FEATURE)) return false;
      const on = !setting("thisClient");
      game.settings.set(MODULE_ID, settingKey("thisClient"), on);
      ui.notifications?.info(label(on ? "ToggledOn" : "ToggledOff"));
      return true;
    }
  });
}

/** The feature is on for this world: install everything (called during init). */
function init(host) {
  setDebug(host.debugOn());
  runsIn(host.everyFrame("update", "volumes.air", tick));
  host.on("penumbraDebug", setDebug);
  // Live: the settings window's unsaved values, and the world switch without a reload (it hides / shows).
  host.on("penumbraSettingsPreview", key => { if (!key || key.startsWith(`${FEATURE}.`)) scheduleSync(); });
  host.liveSwitch(FEATURE, scheduleSync);
  host.on("penumbraQuality", scheduleSync);
  host.on("canvasReady", drawRoot);
  host.onTearDown("volumes", () => { leaveScene(); stopWatch(); });
  host.on("sightRefresh", () => applyVisionFilter(volumeRoot()));
  for (const h of ["createToken", "drawToken"]) host.onLightEvent(h, "volumes.order", orderSoon);
  host.onLightEvent("updateAmbientLight", "volumes.changed", (...args) => { checkLights(); onLightChange(...args); });
  for (const h of ["refreshAmbientLight", "createAmbientLight", "deleteAmbientLight", "destroyAmbientLight"]) host.onLightEvent(h, "volumes.check", checkLights);
  for (const h of ["lightingRefresh", "penumbraLive", "penumbraSheetPreview"]) host.on(h, checkLights);
  host.on("updateScene", (scene) => { if (scene === canvas.scene) scheduleSync(); });
  host.on("closeAmbientLightConfig", app => {
    checkLights();
    const id = (app.document ?? app.object)?.id;
    if (id) sheetClosed(id);
  });
  // The light sheet's Preview switch (ui/light-sheet/session.js).
  host.on("penumbraSheetPreview", (doc, on) => { if (doc?.id) setSheetPreview(doc.id, on); });
}

/** The feature's API: game.modules.get("penumbra").api.volumes. */
function ready() {
  return {
    /** Rebuild every light's volume now. */
    refresh: () => { scheduleSync(); tick(); },
    /** Element keys and falloff modes. */
    ELEMENTS, FALLOFF: Object.keys(FALLOFF),
    /** Defaults for a light's volume settings. */
    DEFAULTS: FLAGS.volumes.defaults,
    /** A light's (placeable or document) effective volume settings. */
    getVolume: light => volumeOf(light?.document ?? light),
    /** Set a light's volume settings (GM): { enabled, brightness, falloff, distance, rays: { brightness, density, scale, drift, tint }, motes, mist }. */
    setVolume: (light, values) => (light?.document ?? light).update({ [flagField(FLAGS.volumes)]: values }),
    diagnose,
    /** Log what the renderer sees once a second (for a minute): watch(), watch(false). */
    watch
  };
}

export const feature = defineFeature({ id: FEATURE, toggle: settingKey("enabled"), registerSettings, init, ready, diagnose });

/** For tests. */
export const _test = { entries: entriesById, volumeOf, viewRect, tokenCut, cutSprites, sceneTargets: () => [cutTarget(), sightTarget()] };
