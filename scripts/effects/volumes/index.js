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

  // Foundry registers keybindings only during init; this one stays inert while the feature is off.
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

function ready() {
  return {
    // Rebuilds every light's volume at once.
    refresh: () => { scheduleSync(); tick(); },
    ELEMENTS, FALLOFF: Object.keys(FALLOFF),
    DEFAULTS: FLAGS.volumes.defaults,
    // Takes a placeable or a document.
    getVolume: light => volumeOf(light?.document ?? light),
    // GM only: { enabled, brightness, falloff, distance, rays: { brightness, density, scale, drift, tint }, motes, mist }.
    setVolume: (light, values) => (light?.document ?? light).update({ [flagField(FLAGS.volumes)]: values }),
    diagnose,
    // Logs what the renderer sees once a second for a minute: watch(), watch(false).
    watch
  };
}

export const feature = defineFeature({ id: FEATURE, toggle: settingKey("enabled"), registerSettings, init, ready, diagnose });

export const _test = { entries: entriesById, volumeOf, viewRect, tokenCut, cutSprites, sceneTargets: () => [cutTarget(), sightTarget()] };
