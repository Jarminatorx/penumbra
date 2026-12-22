import { FLAGS } from "../../core/flag-schema.js";
import { errorOnce } from "../../core/report.js";
import { readFlag } from "./flags.js";
import { gridSize } from "./canvas.js";
import { isRunning } from "../lifecycle/feature.js";

/** Every light source on the canvas; none before a canvas exists. */
export function lightSources() {
  return globalThis.canvas?.effects?.lightSources.values() ?? [];
}

/**
 * What an Ambient Light document is to Penumbra: "directional" (flags.penumbra.directional),
 * "spot" / "target" (flags.penumbra.spot, or the standalone module's), or "point".
 * A null flag means "not that type" and wins over the standalone module's flag.
 */
export function lightType(doc) {
  if (!doc?.flags) return "point";
  const dir = readFlag(doc, FLAGS.directional);
  if (dir && typeof dir === "object") return "directional";
  const spot = readFlag(doc, FLAGS.spot);
  if (spot?.role === "source") return "spot";
  if (spot?.role === "target") return "target";
  return "point";
}

/**
 * What the effects take a light for. A spotlight or a directional light counts as such only while its feature runs;
 * with the feature off Foundry draws it as an ordinary light, and so do the effects. A spotlight's target stays a
 * target: no effect treats one as a light.
 */
export function typeInForce(doc) {
  const flagged = lightType(doc);
  if (flagged === "spot" || flagged === "directional") return isRunning(flagged) ? flagged : "point";
  return flagged;
}

/** Foundry's scene-wide light: it has no placeable, no radius and no walls. */
export const isGlobalLight = source => source.constructor.sourceType === "GlobalLight";

/** Whether a light source sheds light now: in Foundry's collection, not switched off, not suppressed. */
export const emits = source => source.active !== false && !source.data?.disabled;

/** A light source's radius in pixels: Foundry's own, which is the larger of its bright and dim radii. */
export function sourceRadius(source) {
  const d = source.data ?? {};
  return Number(source.radius) || Math.max(Number(d.bright) || 0, Number(d.dim) || 0, Number(d.radius) || 0);
}

/** How far inside its shape's edge Foundry fades a light, in scene px. 0 where Foundry draws the edge hard: a dragged preview, a circle no wall cuts. */
export function softEdge(source) {
  const soft = source._flags?.renderSoftEdges;
  if (typeof soft !== "boolean") {
    errorOnce("lights.softEdge", "Foundry no longer says whether a light's edge is soft; the air ends in a hard line there", new Error("no renderSoftEdges flag"));
    return 0;
  }
  return soft ? Math.abs(source.constructor.EDGE_OFFSET) * gridSize() / 100 : 0;
}

/**
 * Take a light's source away completely (0.53.5): destroyed and out of Foundry's active collections. Spot and
 * Directional swap a light's source class themselves (a darkness source, then a light again): only destroying it left
 * it in canvas.effects' collections, so a darkness source switched off stayed (a circle of darkness, vision greyed).
 */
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
