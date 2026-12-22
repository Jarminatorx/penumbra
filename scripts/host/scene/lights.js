import { FLAGS } from "../../core/flag-schema.js";
import { errorOnce } from "../../core/report.js";
import { readFlag } from "./flags.js";
import { gridSize } from "./canvas.js";
import { isRunning } from "../lifecycle/feature.js";

// A light's document, given the document or its placeable.
export const documentOf = light => light?.document ?? light;

const NO_COPIES = Object.freeze([]);

// The lights Foundry is dragging or placing. No lighting layer is drawn between scenes.
export function dragCopies() {
  const preview = globalThis.canvas?.lighting?.preview;
  return preview ? preview.children : NO_COPIES;
}

export function lightSources() {
  return globalThis.canvas?.effects?.lightSources.values() ?? [];
}

// "directional", "spot" / "target" (the spot flag's role) or "point".
// A null Penumbra flag overrides the standalone module's flag and clears that type.
export function lightType(doc) {
  if (!doc?.flags) return "point";
  const dir = readFlag(doc, FLAGS.directional);
  if (dir && typeof dir === "object") return "directional";
  const spot = readFlag(doc, FLAGS.spot);
  if (spot?.role === "source") return "spot";
  if (spot?.role === "target") return "target";
  return "point";
}

// With its feature off, Foundry draws a spot or directional light as an ordinary light, and the effects follow.
export function typeInForce(doc) {
  const flagged = lightType(doc);
  if (flagged === "spot" || flagged === "directional") return isRunning(flagged) ? flagged : "point";
  return flagged;
}

// Foundry's scene-wide light: it has no placeable, no radius and no walls.
export const isGlobalLight = source => source.constructor.sourceType === "GlobalLight";

export const emits = source => source.active !== false && !source.data?.disabled;

// In pixels: Foundry's own, the larger of its bright and dim radii.
export function sourceRadius(source) {
  const d = source.data ?? {};
  return Number(source.radius) || Math.max(Number(d.bright) || 0, Number(d.dim) || 0, Number(d.radius) || 0);
}

// How far inside its edge Foundry fades a light, in scene px; 0 where it draws the edge hard (a dragged preview, a circle no wall cuts).
export function softEdge(source) {
  const soft = source._flags?.renderSoftEdges;
  if (typeof soft !== "boolean") {
    errorOnce("lights.softEdge", "Foundry no longer says whether a light's edge is soft; the air ends in a hard line there", new Error("no renderSoftEdges flag"));
    return 0;
  }
  return soft ? Math.abs(source.constructor.EDGE_OFFSET) * gridSize() / 100 : 0;
}

// destroy() alone leaves the source in canvas.effects' collections, where a switched-off darkness source keeps darkening.
export function dropLightSource(light) {
  const src = light?.lightSource;
  if (!src) return;
  const id = src.sourceId ?? light.sourceId;
  try { src.destroy(); } catch (err) { errorOnce("lights.drop.destroy", "a dropped light source couldn't be destroyed", err); }
  for (const c of [canvas?.effects?.lightSources, canvas?.effects?.darknessSources]) {
    try { if (id && c?.get?.(id) === src) c.delete(id); } catch (err) { errorOnce("lights.drop.collection", `dropped source left in Foundry's collection`, err); }
  }
  try { light.lightSource = undefined; } catch (err) { errorOnce("lights.drop.light", `dropped source still set on its light`, err); }
}
