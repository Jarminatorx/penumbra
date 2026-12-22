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

function init() {
  watchDebug();
  // This listener registers after watchDebug's own, so the marks redraw with the new setting.
  Hooks.on("penumbraDebug", () => { if (isRunning(FEATURE)) refreshAllMarks(); });
  const P = "foundry.canvas.placeables.AmbientLight.prototype";

  registerLightType(DIRECTIONAL_TYPE);

  // A directional light's elevation means nothing, so the tooltip shows its altitude.
  wrapPath(`${P}._getTooltipText`, function (wrapped, ...args) {
    const text = wrapped(...args);   // libWrapper requires the chained call.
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
      // Foundry skips re-initializing a light on a flags-only update.
      if (touched) rebuildLight(light);
      if (isDirectional(doc)) markLight(light);
      else if (touched && lightType(doc) === "point") unpeelLight(light);
      forgetTurn(doc.id);
    }
    syncOrbit();
  });

  Hooks.on("penumbraVisualize", id => { const l = canvas.lighting?.get?.(id); if (l && isDirectional(l.document)) markLight(l); });

  // The capture phase on window runs before the canvas's own wheel handler, which zooms.
  globalThis.addEventListener?.("wheel", onWheel, { capture: true, passive: false });
}

// Console helper: prints a JSON line to copy.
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

// The feature's API: game.modules.get("penumbra").api.directional.
function ready() {
  return {
    // Options: x, y, rotation, altitude, orbit, speed, dayLength, color, alpha, luminosity.
    create: createDirectional,
    makeDirectional,
    makeOrdinary,
    // The current rotation on this client (0 = travelling south).
    getRotation: light => currentRotation(light?.document ?? light),
    diagnose
  };
}

export const feature = defineFeature({ id: FEATURE, toggle: key("enabled"), registerSettings, init, ready, diagnose });
