/**
 * Penumbra – Directional (replaces Penumbra – Sun)
 *
 * A directional light: light arriving from one direction across the whole
 * scene, with truly parallel shadows: daylight, moonlight, an off-screen lava field.
 * Any number per scene.
 *
 * Placeable
 * - Modules can't add placeable types, so a directional light is an Ambient
 *   Light with flags.penumbra.directional = { altitude, orbit, speed,
 *   dayLength, epoch, worldEpoch }. A null flag = not directional.
 * - Its Rotation is its direction (0 = light travelling south, like an
 *   emission cone's rotation), so the usual controls turn it (Shift + mouse
 *   wheel, the sheet). Its position only places its icon: an arrow pointing
 *   the way the light travels, filled with the light's tint.
 * - Altitude: degrees above the horizon (90 = straight down, high noon). A
 *   wall with a Wall Profile top casts a shadow height / tan(altitude) long
 *   (needs Soft Shadows on for this light: the mask draws it). Walls without
 *   a top cast full shadows.
 * - Orbit (optional): real time (degrees per real minute) or world time (a
 *   full turn per N in-game hours), from the Rotation saved at `epoch`. Each
 *   client derives the current direction from its own clock; nothing is
 *   written while it turns. Saving a change re-anchors the clock.
 * - Colour, intensity, luminosity, animation: the light's own core fields.
 *   Radius, emission angle, attenuation and elevation are ignored.
 *
 * Light source
 * - DirectionalLightSource (a PointLightSource subclass) is swapped in by
 *   wrapping AmbientLight#initializeLightSource (as Spot does). Its data is
 *   rewritten: placed in the scene padding upstream of the scene (so
 *   Foundry's sweep sees every edge, with one-way walls judged from the right
 *   side), radius covering the scene, uniform light.
 * - _createShapes lets the sweep run and replaces the polygon with the
 *   parallel lit area (directional-geometry.js); everything downstream
 *   (meshes, vision, detection) reads source.shape. Then Soft Shadows (if on)
 *   softens it: a bulb far away in the light's direction, its size an angle.
 *
 * Targets Foundry v14 only.
 */

import { FLAGS } from "../../../core/flag-schema.js";
import { MODULE_ID } from "../../../core/ids.js";
import { defineFeature, isRunning } from "../../../host/lifecycle/feature.js";
import { wrapPath } from "../../../host/lifecycle/wrap.js";
import { flagChanged } from "../../../host/scene/flags.js";
import { onLightEvent, rebuildLight } from "../../../host/scene/light-events.js";
import { lightType } from "../../../host/scene/lights.js";
import { describeLight, typeState } from "../../descriptor.js";
import { unpeelLight } from "../../marker/control-icon.js";
import { isTypeSource, registerLightType } from "../base.js";
import { onWheel } from "./controls.js";
import { createDirectional, makeDirectional, makeOrdinary } from "./create.js";
import { altitudeText, currentRotation, dirFlags, isDirectional } from "./flags.js";
import { directionalLights, markLight, refreshAllMarks } from "./marker.js";
import { forgetTurn, installOrbit, orbitRunning, syncOrbit } from "./orbit.js";
import { FEATURE, key, registerEnabled, watchDebug } from "./setup.js";
import { DIRECTIONAL_TYPE } from "./type.js";

function registerSettings() {
  registerEnabled();
}

/** The feature is on for this world: install everything (called during init). */
function init() {
  // After watchDebug's own listener, so the marks are redrawn with the new setting.
  watchDebug();
  Hooks.on("penumbraDebug", () => { if (isRunning(FEATURE)) refreshAllMarks(); });
  const P = "foundry.canvas.placeables.AmbientLight.prototype";

  registerLightType(DIRECTIONAL_TYPE);

  // Core's tooltip shows a light's elevation; a directional light's is meaningless: its altitude instead.
  wrapPath(`${P}._getTooltipText`, function (wrapped, ...args) {
    const text = wrapped(...args);   // always chain (libWrapper requires it)
    return isDirectional(this.document) ? altitudeText(this.document) : text;
  }, "a directional light's tooltip shows its elevation, as core's");

  installHooks();
}

function installHooks() {
  installOrbit();
  onLightEvent("drawAmbientLight", "directional.mark", light => { if (isDirectional(light.document)) markLight(light); });
  onLightEvent("refreshAmbientLight", "directional.mark", light => { if (isDirectional(light.document)) markLight(light); });

  onLightEvent("updateAmbientLight", "directional.changed", (doc, changes) => {
    const touched = flagChanged(changes, FLAGS.directional);
    const light = doc.object;
    if (light) {
      // Flags-only updates (altitude, orbit, conversion) don't re-initialize the light.
      if (touched) rebuildLight(light);
      if (isDirectional(doc)) markLight(light);
      else if (touched && lightType(doc) === "point") unpeelLight(light);
      forgetTurn(doc.id);
    }
    syncOrbit();
  });

  Hooks.on("penumbraVisualize", id => { const l = canvas.lighting?.get?.(id); if (l && isDirectional(l.document)) markLight(l); });

  // Capture phase on window: runs before the canvas's own wheel handler (zoom).
  globalThis.addEventListener?.("wheel", onWheel, { capture: true, passive: false });
}

/** Console helper: a directional light's state. Prints a JSON line to copy. */
function diagnose(light) {
  light ??= canvas.lighting?.controlled?.find(l => isDirectional(l.document)) ?? directionalLights()[0];
  if (!light) return console.log(`${MODULE_ID} | directional | no directional light found`);
  const src = light.lightSource;
  const out = {
    light: light.id, flags: dirFlags(light.document), rotation: light.document.rotation,
    current: typeState(light, "directional"),
    sourceClass: src?.constructor?.name ?? "none",
    isDirectionalSource: isTypeSource(src, DIRECTIONAL_TYPE),
    source: src ? { x: Math.round(src.data?.x), y: Math.round(src.data?.y), radius: Math.round(src.radius ?? 0), shapePoints: (src.shape?.points?.length ?? 0) / 2, segments: describeLight(src).segments?.length ?? null } : null,
    orbitTicker: orbitRunning()
  };
  console.log(`${MODULE_ID} | directional | diagnose`, out);
  console.log(JSON.stringify(out));
  return out;
}

/** The feature's API: game.modules.get("penumbra").api.directional. */
function ready() {
  return {
    /** Create a directional light. Options: x, y, rotation, altitude, orbit, speed, dayLength, color, alpha, luminosity. */
    create: createDirectional,
    /** Turn an Ambient Light (placeable or document) into a directional light. */
    makeDirectional,
    /** Turn a directional light back into an ordinary light. */
    makeOrdinary,
    /** A directional light's current rotation on this client (0 = travelling south). */
    getRotation: light => currentRotation(light?.document ?? light),
    /** Print and return the state of the selected (or first) directional light. */
    diagnose
  };
}

export const feature = defineFeature({ id: FEATURE, toggle: key("enabled"), registerSettings, init, ready, diagnose });
