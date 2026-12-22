import { FLAGS } from "../core/flag-schema.js";
import { errorOnce } from "../core/report.js";
import { flagField, readFlag } from "./flags.js";
import { running } from "./settings.js";
import { gridSize } from "./canvas.js";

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
  if (flagged === "spot" || flagged === "directional") return running.has(flagged) ? flagged : "point";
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

/** Labels light names start with: core's ("Ambient Light") and Penumbra's types. */
export function lightLabels() {
  const L = k => game.i18n.localize(k);
  const core = globalThis.CONFIG?.AmbientLight?.documentClass?.metadata?.label;
  return {
    point: L(core ?? "DOCUMENT.AmbientLight"),
    spot: L("PENUMBRA.Spot.SourceName"),
    target: L("PENUMBRA.Spot.TargetName"),
    directional: L("PENUMBRA.Directional.Name")
  };
}

function namesTaken(scene) {
  const lights = scene?.lights;
  const all = lights?.contents ?? (typeof lights?.[Symbol.iterator] === "function" ? [...lights] : []);
  return all.map(l => l?.name);
}

/**
 * A new light's name the way core numbers them: "<label> (n)", n = the
 * number of lights in the scene + 1, raised past any name already taken.
 * `extra`: names about to be created alongside (so two new lights differ).
 */
export function numberedName(scene, label, extra = []) {
  const taken = new Set([...namesTaken(scene), ...extra]);
  let n = (scene?.lights?.size ?? 0) + 1 + extra.length;
  while (taken.has(`${label} (${n})`)) n++;
  return `${label} (${n})`;
}

/**
 * One number free for every label (a spotlight and its target: "Spotlight (12)"
 * and "Spotlight target (12)"), starting at `prefer` (else after the scene's lights).
 */
export function pairedNumber(scene, labels, prefer = null) {
  const taken = new Set(namesTaken(scene));
  let n = Number.isFinite(prefer) && prefer > 0 ? prefer : (scene?.lights?.size ?? 0) + 1;
  while (labels.some(l => taken.has(`${l} (${n})`))) n++;
  return n;
}

/**
 * A light's name after it becomes another type: a default name ("Ambient
 * Light (5)", "Spotlight", empty) takes the new type's label and keeps its
 * number; a name the user chose is kept (null = leave as is).
 */
export function renamedFor(doc, toType) {
  const labels = lightLabels();
  const label = labels[toType];
  if (!label) return null;
  const name = String(doc?.name ?? "").trim();
  const known = Object.values(labels);
  const m = name.match(/^(.*) \((\d+)\)$/);
  if (m && known.includes(m[1])) return m[1] === label ? null : `${label} (${m[2]})`;
  if (!name || known.includes(name)) return numberedName(doc.parent, label);
  return null;
}

/**
 * Ids of the Ambient Lights whose workings are drawn on the canvas (each
 * feature draws its own: spot pool and aim, directional parallel shape and
 * walls, soft-shadow shapes and bulb). Not saved; GM only.
 */
export const visualized = new Set();

/** Switch a light's visualization on or off; features redraw on the "penumbraVisualize" hook. */
export function setVisualized(id, on) {
  if (!id) return;
  if (on) visualized.add(id); else visualized.delete(id);
  Hooks.callAll("penumbraVisualize", id, !!on);
}

/*  A light's own radius, kept while it's ours  */
/*
 * Spotlights and directional lights don't use the light's radius (core still
 * draws it in places, e.g. while dragging), so converting one sets a small
 * placeholder radius and keeps the ordinary light's own in
 * flags.penumbra.pointRadius; turning it back into an ordinary light puts it
 * back.
 */
/** Update data for a light becoming a spotlight or directional light. */
export function stashRadius(doc) {
  const unit = Number(doc?.parent?.grid?.distance) || 5;
  const kept = readFlag(doc, FLAGS.pointRadius);
  return {
    "config.bright": unit, "config.dim": 2 * unit,
    ...(kept ? {} : { [flagField(FLAGS.pointRadius)]: { bright: Number(doc?.config?.bright) || 0, dim: Number(doc?.config?.dim) || 0 } })
  };
}

/** Update data for a light becoming ordinary again. */
export function restoreRadius(doc) {
  const kept = readFlag(doc, FLAGS.pointRadius);
  if (!kept) return {};
  return { "config.bright": Number(kept.bright) || 0, "config.dim": Number(kept.dim) || 0, [flagField(FLAGS.pointRadius)]: null };
}
