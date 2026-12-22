import { FLAGS } from "../../../core/flag-schema.js";
import { reportError } from "../../../core/report.js";
import { defineFeature } from "../../../host/lifecycle/feature.js";
import { flagChanged, flagField } from "../../../host/scene/flags.js";
import { onLightEvent, rebuildLight } from "../../../host/scene/light-events.js";
import { onTearDown } from "../../../host/lifecycle/lifetime.js";
import { lightType } from "../../../host/scene/lights.js";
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

function installHooks() {
  installSweeps();
  onLightEvent("drawAmbientLight", "spot.controls", light => { if (isSpotPart(light.document)) peelAmbientLight(light); });

  onLightEvent("refreshAmbientLight", "spot.controls", (light, flags) => {
    const doc = light.document;
    if (!isSpotPart(doc)) return;
    peelAmbientLight(light);
    if (light.isPreview && isTarget(doc) && (flags?.refreshPosition || flags?.refreshElevation || flags?.refreshState)) {
      // Refreshes also come for hover and state, so only a move re-aims.
      if (moveLive(doc.id, { x: doc.x, y: doc.y, elevation: Number(doc.elevation) || 0 })) reaimFor(doc.id, true);
    }
    scheduleOverlay();
  });

  onLightEvent("destroyAmbientLight", "spot.dragEnd", light => {
    if (light.isPreview && dropLive(light.document?.id)) reaimFor(light.document.id);
    scheduleOverlay();
  });

  // A renamed spotlight renames its target while the target still has the name it was given with it.
  onLightEvent("preUpdateAmbientLight", "spot.rename", (doc, changes) => {
    if ("name" in (changes ?? {}) && isSource(doc)) oldNames.set(doc.id, doc.name ?? "");
  });
  onLightEvent("updateAmbientLight", "spot.changed", (doc, changes, options, userId) => {
    if ("name" in (changes ?? {}) && oldNames.has(doc.id)) {
      const before = oldNames.get(doc.id);
      oldNames.delete(doc.id);
      const target = canvas.scene?.lights?.get(spotFlags(doc)?.targetId);
      const name = target && userId === game.user?.id ? targetNameFor(before, doc.name, target.name) : null;
      if (name) target.update({ name }).catch(err => reportError(`spot | renaming the target failed`, err));
    }
    if (isTarget(doc)) {
      const moved = "x" in changes || "y" in changes || "elevation" in changes;
      if (moved) { dropLive(doc.id); reaimFor(doc.id); }
    }
    // Foundry skips re-initializing a light on a flags-only update.
    if (flagChanged(changes, FLAGS.spot) && doc.object) {
      rebuildLight(doc.object);
      // A light that became or stopped being a spotlight part redraws its controls.
      if (isSpotPart(doc)) peelAmbientLight(doc.object);
      else if (lightType(doc) === "point") unpeelLight(doc.object);
      doc.object.renderFlags.set({ refresh: true });
    }
    scheduleOverlay();
    updateSweeps();
  });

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
    getBeam: light => beamConfig(light?.document ?? light),
    // Pool geometry (px), as last computed on this client.
    getSpot: light => typeState(light, "spot"),
    setTarget: (source, target) => {
      const doc = source?.document ?? source;
      // Writing the whole object keeps the role of a light that still carries the standalone module's flags.
      return doc.update({ [flagField(FLAGS.spot)]: { ...(spotFlags(doc) ?? {}), targetId: (target?.document ?? target)?.id ?? target } });
    },
    diagnose
  };
}

export const feature = defineFeature({ id: "spot", toggle: key("enabled"), registerSettings, init, ready, diagnose });
