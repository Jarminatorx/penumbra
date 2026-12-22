import { FLAGS, normalAltitude } from "../../../core/flag-schema.js";
import { reportError } from "../../../core/report.js";
import { flagField } from "../../../host/scene/flags.js";
import { altitudeOf, currentRotation, isDirectional, norm } from "./flags.js";

/**
 * Q / E on directional lights: altitude down / up by `step` degrees.
 * Returns true if any selected light was a directional light.
 */
export function nudgeAltitude(docs, step) {
  const dirs = docs.filter(isDirectional);
  if (!dirs.length) return false;
  const updates = dirs.map(d => ({
    _id: d.id,
    [flagField(FLAGS.directional, "altitude")]: normalAltitude(Math.round(altitudeOf(d) + step))
  }));
  canvas.scene.updateEmbeddedDocuments("AmbientLight", updates).catch(err => reportError("directional | couldn't save the new altitude", err));
  return true;
}

/*
 * Mouse wheel over the canvas with Ctrl (15°) or Shift (45°): rotate the
 * selected directional lights (or the hovered one). Core doesn't rotate
 * Ambient Lights; caught before the canvas sees it, so the view doesn't zoom.
 */
export function onWheel(event) {
  if (!(event.ctrlKey || event.metaKey || event.shiftKey) || !canvas?.ready || !canvas.lighting?.active) return;
  if (event.target !== canvas.app?.view) return;
  let lights = (canvas.lighting.controlled ?? []).filter(l => isDirectional(l.document));
  if (!lights.length) lights = (canvas.lighting.placeables ?? []).filter(l => l.hover && isDirectional(l.document));
  if (!lights.length) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const delta = event.deltaY || event.deltaX;
  if (!delta) return;
  const snap = event.shiftKey ? 45 : 15;
  const dir = Math.sign(delta);
  const updates = lights.map(l => {
    const r = currentRotation(l.document);
    // Snap to the step in the direction turned (from an off-step angle, to the next step).
    const next = dir > 0 ? Math.floor(r / snap + 1e-6) * snap + snap : Math.ceil(r / snap - 1e-6) * snap - snap;
    return { _id: l.id, rotation: norm(next) };
  });
  canvas.scene.updateEmbeddedDocuments("AmbientLight", updates).catch(err => reportError("directional | couldn't save the new direction", err));
}
