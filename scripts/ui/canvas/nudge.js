import { FLAGS, normalAltitude } from "../../core/flag-schema.js";
import * as keys from "../../core/light-keys.js";
import { errorOnce, reportError } from "../../core/report.js";
import { gridSize } from "../../host/scene/canvas.js";
import { flagField, readFlag } from "../../host/scene/flags.js";
import { nudgeAltitude } from "../../light/types/directional/controls.js";
import { currentRotation } from "../../light/types/directional/flags.js";
import { snapMode } from "./snap.js";
import { effectiveType } from "../light-sheet/type.js";

let mover = null;
/** The key mover for the Lighting layer (light-keys.js), made on first use. */
export function lightMover() {
  return mover ??= keys.keyMover({
    active: () => !!(game.user?.isGM && canvas?.ready && canvas.lighting?.active),
    controlled: () => (canvas.lighting?.controlled ?? []).map(l => l.document),
    isDirectional: d => effectiveType(d) === "directional",
    altitudeOf: d => normalAltitude(readFlag(d, FLAGS.directional)?.altitude),
    rotationOf: d => {
      try { return currentRotation(d); }
      catch (err) { errorOnce("lightConfig.rotation", "a directional light's turn couldn't be read; keys turn it from its saved rotation", err); return Number(d.rotation) || 0; }
    },
    snapMode: () => snapMode(),
    size: gridSize,
    snap: p => canvas.lighting.getSnappedPoint(p),
    flagPath: flagField(FLAGS.directional, "altitude"),
    update: updates => canvas.scene.updateEmbeddedDocuments("AmbientLight", updates).catch(err => reportError("light config | couldn't save the nudged lights", err))
  });
}

/**
 * Q / E: the selected lights up or down. Directional lights: altitude by
 * ALTITUDE_STEP degrees (their elevation means nothing). Any other light
 * (ordinary, spotlight, target): elevation by one grid distance. Nothing
 * selected on the Lighting layer: the key passes on.
 */
export function nudgeLights(direction) {
  if (!game.user.isGM || !canvas?.ready || !canvas.lighting?.active) return false;
  const docs = (canvas.lighting.controlled ?? []).map(l => l.document).filter(d => d && !d.locked);
  if (!docs.length) return false;
  const dirs = docs.filter(d => effectiveType(d) === "directional");
  if (dirs.length) nudgeAltitude(dirs, direction * keys.ALTITUDE_STEP);
  const rest = docs.filter(d => !dirs.includes(d));
  if (rest.length) {
    const step = Number(canvas.scene.grid.distance) || 1;
    const updates = rest.map(d => ({ _id: d.id, elevation: Math.round(((Number(d.elevation) || 0) + direction * step) * 100) / 100 }));
    canvas.scene.updateEmbeddedDocuments("AmbientLight", updates).catch(err => reportError("light config | couldn't save the new elevation", err));
  }
  return true;
}
