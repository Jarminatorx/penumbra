/**
 * Penumbra – Spot (feature of the merged module; was penumbra-spot 0.3.4)
 *
 * A 3D spotlight faked in 2D. A light at (x, y, elevation) points at a target
 * at (x, y, elevation). Its cone meets the floor (the plane at the target's
 * elevation) as an oval: a circle straight down, stretching away from the light
 * as it tilts, growing as the light climbs. Maya-style controls: cone angle,
 * penumbra angle, dropoff.
 *
 * Placeables
 * - Foundry doesn't let modules add new placeable types, so a spotlight is a
 *   pair of Ambient Lights linked by flags:
 *     source: flags.penumbra.spot = { role: "source", targetId, cone, ... }
 *     target: flags.penumbra.spot = { role: "target" }
 *   (was flags["penumbra-spot"].spot; still read as a fallback.)
 *   Both are real placeables: select, drag, arrow keys, copy, delete, elevation,
 *   the light config sheet, Foundry's own sync to players.
 * - The source emits the spotlight (its colour, intensity, luminosity and
 *   animation come from its own light config). The target emits nothing.
 * - Several sources may point at one target.
 * - Q / E (ui/canvas/nudge.js) raise and lower selected lights, spotlight parts included.
 * - Any Ambient Light can be made a spotlight from its sheet (a target is
 *   created for it), and turned back into an ordinary light.
 *
 * How the look is faked
 * - The source's light source is a SpotLightSource (a PointLightSource
 *   subclass), swapped in by wrapping AmbientLight#initializeLightSource. Its
 *   data (from AmbientLight#_getLightSourceData) is rewritten: uniform light
 *   out to a radius covering the pool, origin at the light's x, y, elevation =
 *   the target's (the floor the pool lands on).
 * - Walls: Foundry's normal sweep from the light's x, y. With Soft Shadows on,
 *   the spotlight gets soft shadows and finite (Wall Profile) shadows like any
 *   light: its bulb at the light's height, its floor at the target's.
 * - _createShapes() clips the swept polygon to the pool (outer cone ∩ range),
 *   so rendering, token vision and detection only count the pool as lit.
 * - Each of the light's shaders (background, coloration, illumination) gets a
 *   function that works out, per pixel, the 3D angle between the beam axis and
 *   the line from the light to that floor point, and scales the output: full in
 *   the cone, soft across the penumbra, cos^dropoff, optional physical falloff,
 *   and a fade at the range. The oval appears on its own.
 *
 * Architecture (shared Penumbra conventions)
 * - One flags object per feature (flags.penumbra.spot), written only on
 *   explicit user action (sheet, Q/E, drag, create).
 * - Pure geometry lives in core/spot-geometry.js (Node-tested).
 * - flags.js reads the flags; aim.js works out the pool; shader.js is the beam's patch; type.js the light type;
 *   reaim.js keeps sources on their targets; marker.js, placement.js, create.js, overlay.js and diagnose.js as named.
 * - Elevations are absolute, in scene units.
 *
 * Targets Foundry v14 only.
 */


import { FLAGS } from "../../../core/flag-schema.js";
import { MODULE_ID } from "../../../core/ids.js";
import { reportError } from "../../../core/report.js";
import { defineFeature } from "../../../host/feature.js";
import { flagChanged, flagField } from "../../../host/flags.js";
import { onLightEvent, rebuildLight } from "../../../host/light-events.js";
import { onTearDown } from "../../../host/lifetime.js";
import { lightType } from "../../../host/lights.js";
import { debugOn } from "../../../host/settings.js";
import { unpeelLight } from "../../control-icon.js";
import { typeState } from "../../descriptor.js";
import { registerLightType } from "../base.js";
import { clearLive, dropLive, moveLive } from "./aim.js";
import { createSpotlight, deleteTargetIfUnused, makeOrdinary, makeSpotlight, targetNameFor } from "./create.js";
import { diagnose } from "./diagnose.js";
import { beamConfig, isSource, isSpotPart, isTarget, spotFlags } from "./flags.js";
import { setDebug } from "./log.js";
import { peelAmbientLight } from "./marker.js";
import { clearOverlay, scheduleOverlay } from "./overlay.js";
import { endPlacement } from "./placement.js";
import { installSweeps, reaimFor, stopSweeps, updateSweeps } from "./reaim.js";
import { SPOT_TYPE } from "./type.js";

const FEATURE = "spot";
const S = k => `${FEATURE}.${k}`;

/** A spotlight's name before a rename (preUpdate → update), by id. */
const oldNames = new Map();

function registerSettings() {
  game.settings.register(MODULE_ID, S("enabled"), {
    name: "PENUMBRA.Spot.Feature.Name",
    hint: "PENUMBRA.Spot.Feature.Hint",
    scope: "world", config: true, type: Boolean, default: true, requiresReload: true
  });
  // No longer used (Visualize is per light now, from its sheet); kept so the
  // migration from the standalone module has somewhere to write.
  game.settings.register(MODULE_ID, S("visualize"), {
    scope: "client", config: false, type: Boolean, default: false
  });
}

/** The feature is on for this world: install everything (called during init). */
function init() {
  setDebug(debugOn());
  Hooks.on("penumbraDebug", setDebug);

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
      // Refreshes come for other reasons too (hover, state): re-aim only on a move.
      if (moveLive(doc.id, { x: doc.x, y: doc.y, elevation: Number(doc.elevation) || 0 })) reaimFor(doc.id, true);
    }
    scheduleOverlay();
  });

  onLightEvent("destroyAmbientLight", "spot.dragEnd", light => {
    if (light.isPreview && dropLive(light.document?.id)) reaimFor(light.document.id);
    scheduleOverlay();
  });

  // Renaming a spotlight renames its target to match, while the target still has the name it was given
  // with it ("Spotlight (10)" → "Spotlight test (10)": "Spotlight target (10)" → "Spotlight test target (10)").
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
    // Flags-only updates (beam settings, re-linking, conversion) don't re-initialize the light.
    if (flagChanged(changes, FLAGS.spot) && doc.object) {
      rebuildLight(doc.object);
      // A light that became (or stopped being) a spotlight part: redraw its controls.
      if (isSpotPart(doc)) peelAmbientLight(doc.object);
      else if (lightType(doc) === "point") unpeelLight(doc.object);
      doc.object.renderFlags.set({ refresh: true });
    }
    scheduleOverlay();
    updateSweeps();
  });

  onLightEvent("createAmbientLight", "spot.sweeps", () => { scheduleOverlay(); updateSweeps(); });
  onLightEvent("deleteAmbientLight", "spot.sweeps", () => updateSweeps());
  // Foundry fires canvasTearDown only for a canvas that was ready: after a failed draw the disposer never ran, so the reset is repeated here.
  Hooks.on("canvasReady", () => { clearLive(); scheduleOverlay(); updateSweeps(); });
  onTearDown("spot.aim", () => { clearLive(); clearOverlay(); stopSweeps(); });
  // A linked target moved with its token (follow.js moves its document locally): re-aim its spotlights at once.
  Hooks.on("penumbraFollowMoved", doc => {
    if (!isTarget(doc)) return;
    dropLive(doc.id);
    reaimFor(doc.id, true);
    if (doc.object) peelAmbientLight(doc.object);
  });

  /*
   * Deleting a source also deletes its target, unless another source still
   * points at it. Deleting a target leaves its sources dark (Visualize says so).
   */
  onLightEvent("deleteAmbientLight", "spot.target", (doc, options, userId) => {
    dropLive(doc.id);
    scheduleOverlay();
    if (userId !== game.user.id || !isSource(doc)) return;
    deleteTargetIfUnused(doc.parent, spotFlags(doc).targetId, doc.id);
  }, { everyScene: true });

  Hooks.on("penumbraVisualize", () => scheduleOverlay());
  onTearDown("spot.placement", () => endPlacement());
}

/** The feature's API: game.modules.get("penumbra").api.spot. */
function ready() {
  return {
    /** Create a source + target pair. Options: x, y, elevation, targetX, targetY, targetElevation, and beam settings. */
    createSpotlight,
    /** Turn an Ambient Light (placeable or document) into a spotlight; returns the new target. */
    makeSpotlight,
    /** Turn a spotlight back into an ordinary light (deletes its target if unused). */
    makeOrdinary,
    /** Beam config of a source light (placeable or document). */
    getBeam: light => beamConfig(light?.document ?? light),
    /** Pool geometry (px) of a source light placeable, as last computed on this client. */
    getSpot: light => typeState(light, "spot"),
    /** Point a source at another target light. */
    setTarget: (source, target) => {
      const doc = source?.document ?? source;
      // The whole object, so a light still on the standalone module's flags keeps its role.
      return doc.update({ [flagField(FLAGS.spot)]: { ...(spotFlags(doc) ?? {}), targetId: (target?.document ?? target)?.id ?? target } });
    },
    /** Print and return shader diagnostics for the selected (or first) spotlight. */
    diagnose
  };
}

export const feature = defineFeature({ id: FEATURE, toggle: S("enabled"), registerSettings, init, ready, diagnose });
