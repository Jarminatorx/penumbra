import { FLAGS } from "../../../core/flag-schema.js";
import { reportError } from "../../../core/report.js";
import { defineFeature } from "../../../host/lifecycle/feature.js";
import { flagChanged, flagField } from "../../../host/scene/flags.js";
import { onLightEvent, rebuildLight } from "../../../host/scene/light-events.js";
import { onTearDown } from "../../../host/lifecycle/lifetime.js";
import { documentOf, lightType } from "../../../host/scene/lights.js";
import { unpeelLight } from "../../marker/control-icon.js";
import { typeState } from "../../descriptor.js";
import { registerLightType } from "../base.js";
import { clearLive, dropLive, moveLive } from "./aim.js";
import { createSpotlight, deleteTargetIfUnused, makeOrdinary, makeSpotlight, targetNameFor } from "./create.js";
import { diagnose } from "./diagnose.js";
import { beamConfig, isSource, isSpotPart, isTarget, spotFlags } from "./flags.js";
import { key, registerEnabled, watchDebug } from "./setup.js";
import { peelAmbientLight } from "./marker.js";
import { clearOverlay, scheduleOverlay } from "./overlay.js";
import { endPlacement } from "./placement.js";
import { installSweeps, reaimFor, stopSweeps, updateSweeps } from "./reaim.js";
import { SPOT_TYPE } from "./type.js";

// A spotlight's name from preUpdate, by id, for the update hook.
const oldNames = new Map();

function registerSettings() {
  registerEnabled();
}

function init() {
  watchDebug();

  registerLightType(SPOT_TYPE);

  installHooks();
}

const MOVE_REFRESHES = ["refreshPosition", "refreshElevation", "refreshState"];
const PLACE_KEYS = ["x", "y", "elevation"];

const isDraggedTarget = (light, flags) => light.isPreview && isTarget(light.document) && MOVE_REFRESHES.some(name => flags[name]);

function refreshControls(light, flags) {
  const doc = light.document;
  if (!isSpotPart(doc)) return;
  peelAmbientLight(light);
  // Refreshes also come for hover and state, so only a move re-aims.
  if (isDraggedTarget(light, flags) && moveLive(doc.id, { x: doc.x, y: doc.y, elevation: doc.elevation })) reaimFor(doc.id, true);
  scheduleOverlay();
}

// A renamed spotlight renames its target while the target still has the name it was given with it.
function keepOldName(doc, changes) {
  if ("name" in changes && isSource(doc)) oldNames.set(doc.id, doc.name ?? "");
}

function renameTarget(doc, changes, userId) {
  if (!("name" in changes) || !oldNames.has(doc.id)) return;
  const before = oldNames.get(doc.id);
  oldNames.delete(doc.id);
  const target = doc.parent.lights.get(spotFlags(doc)?.targetId);
  if (!target || userId !== game.user.id) return;
  const name = targetNameFor(before, doc.name, target.name);
  if (name) target.update({ name }).catch(err => reportError(`spot | renaming the target failed`, err));
}

function reaimMovedTarget(doc, changes) {
  if (!isTarget(doc) || !PLACE_KEYS.some(k => k in changes)) return;
  dropLive(doc.id);
  reaimFor(doc.id);
}

// Foundry skips re-initializing a light on a flags-only update.
function redrawChangedPart(doc, changes) {
  const light = doc.object;
  if (!light || !flagChanged(changes, FLAGS.spot)) return;
  rebuildLight(light);
  // A light that became or stopped being a spotlight part redraws its controls.
  if (isSpotPart(doc)) peelAmbientLight(light);
  else if (lightType(doc) === "point") unpeelLight(light);
  light.renderFlags.set({ refresh: true });
}

function onChanged(doc, changes, options, userId) {
  renameTarget(doc, changes, userId);
  reaimMovedTarget(doc, changes);
  redrawChangedPart(doc, changes);
  scheduleOverlay();
  updateSweeps();
}

function installHooks() {
  installSweeps();
  onLightEvent("drawAmbientLight", "spot.controls", light => { if (isSpotPart(light.document)) peelAmbientLight(light); });

  onLightEvent("refreshAmbientLight", "spot.controls", refreshControls);

  onLightEvent("destroyAmbientLight", "spot.dragEnd", light => {
    if (light.isPreview && dropLive(light.document.id)) reaimFor(light.document.id);
    scheduleOverlay();
  });

  onLightEvent("preUpdateAmbientLight", "spot.rename", keepOldName);
  onLightEvent("updateAmbientLight", "spot.changed", onChanged);

  onLightEvent("createAmbientLight", "spot.sweeps", () => { scheduleOverlay(); updateSweeps(); });
  onLightEvent("deleteAmbientLight", "spot.sweeps", () => updateSweeps());
  // Foundry fires canvasTearDown only for a canvas that was ready, so a failed draw skips the disposer and this repeats its reset.
  Hooks.on("canvasReady", () => { clearLive(); scheduleOverlay(); updateSweeps(); });
  onTearDown("spot.aim", () => { clearLive(); clearOverlay(); stopSweeps(); });
  // follow.js moves a linked target's document locally, so its spotlights re-aim here at once.
  Hooks.on("penumbraFollowMoved", doc => {
    if (!isTarget(doc)) return;
    dropLive(doc.id);
    reaimFor(doc.id, true);
    if (doc.object) peelAmbientLight(doc.object);
  });

  // Deleting a source deletes its target unless another source points at it; a deleted target leaves its sources dark.
  onLightEvent("deleteAmbientLight", "spot.target", (doc, options, userId) => {
    dropLive(doc.id);
    scheduleOverlay();
    if (userId !== game.user.id || !isSource(doc)) return;
    deleteTargetIfUnused(doc.parent, spotFlags(doc).targetId, doc.id);
  }, { everyScene: true });

  Hooks.on("penumbraVisualize", () => scheduleOverlay());
  onTearDown("spot.placement", () => endPlacement());
}

// The feature's API: game.modules.get("penumbra").api.spot.
function ready() {
  return {
    // Options: x, y, elevation, targetX, targetY, targetElevation, and beam settings.
    createSpotlight,
    // Returns the new target.
    makeSpotlight,
    // Deletes the target when no other spotlight uses it.
    makeOrdinary,
    getBeam: light => beamConfig(documentOf(light)),
    // Pool geometry (px), as last computed on this client.
    getSpot: light => typeState(light, "spot"),
    setTarget: (source, target) => {
      const doc = documentOf(source);
      // Writing the whole object keeps the role of a light that still carries the standalone module's flags.
      return doc.update({ [flagField(FLAGS.spot)]: { ...(spotFlags(doc) ?? {}), targetId: documentOf(target)?.id ?? target } });
    },
    diagnose
  };
}

export const feature = defineFeature({ id: "spot", toggle: key("enabled"), registerSettings, init, ready, diagnose });
