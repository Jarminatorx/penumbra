import { FLAGS, normalAltitude } from "../../../core/flag-schema.js";
import { reportError } from "../../../core/report.js";
import { flagField } from "../../../host/scene/flags.js";
import { altitudeOf, currentRotation, isDirectional, norm } from "./flags.js";

// Q / E turn the altitude down / up by `step` degrees; true when any selected light is directional.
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

// Ctrl (15°) or Shift (45°) with the wheel turns directional lights; the canvas never sees the event, so the view keeps its zoom.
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
    // Snap to the next step in the direction turned.
    const next = dir > 0 ? Math.floor(r / snap + 1e-6) * snap + snap : Math.ceil(r / snap - 1e-6) * snap - snap;
    return { _id: l.id, rotation: norm(next) };
  });
  canvas.scene.updateEmbeddedDocuments("AmbientLight", updates).catch(err => reportError("directional | couldn't save the new direction", err));
}
