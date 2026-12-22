import { FLAGS } from "../../core/flag-schema.js";
import { flagField, readFlag } from "../../host/scene/flags.js";
import { lightType } from "../../host/scene/lights.js";
import { renamedFor } from "../names.js";

/** The document of a light given as a placeable or as its document. */
export const documentOf = light => light?.document ?? light;

/*
 * Spotlights and directional lights don't use the light's radius (core still
 * draws it in places, e.g. while dragging), so converting one sets a small
 * placeholder radius and keeps the ordinary light's own in
 * flags.penumbra.pointRadius; turning it back into an ordinary light puts it
 * back.
 */
/** Update data for a light becoming a spotlight or directional light. */
function stashRadius(doc) {
  const unit = Number(doc?.parent?.grid?.distance) || 5;
  const kept = readFlag(doc, FLAGS.pointRadius);
  return {
    "config.bright": unit, "config.dim": 2 * unit,
    ...(kept ? {} : { [flagField(FLAGS.pointRadius)]: { bright: Number(doc?.config?.bright) || 0, dim: Number(doc?.config?.dim) || 0 } })
  };
}

/** Update data for a light becoming ordinary again. */
function restoreRadius(doc) {
  const kept = readFlag(doc, FLAGS.pointRadius);
  if (!kept) return {};
  return { "config.bright": Number(kept.bright) || 0, "config.dim": Number(kept.dim) || 0, [flagField(FLAGS.pointRadius)]: null };
}

/** The point light a GM may convert, with what it held when it last was this type (`kept`); null for a player or a light of another type. */
export function convertible(light, keptFlag) {
  const doc = documentOf(light);
  if (!game.user.isGM || !doc || lightType(doc) !== "point") return null;
  return { doc, kept: readFlag(doc, keptFlag) ?? null };
}

/** Saves a point light as a type: its flags, any other changes, its radius stashed and what it kept cleared. */
export async function applyType(doc, { flag, keptFlag, kept, flags, changes = {} }) {
  const saved = await doc.update({
    ...changes,
    ...stashRadius(doc),
    [flagField(flag)]: flags,
    ...(kept ? { [flagField(keptFlag)]: null } : {})
  });
  // Foundry resolves with nothing, without throwing, when a preUpdate hook refuses the save.
  if (!saved) throw new Error(`light ${doc.id}: the save that changes its type was refused`);
  return doc;
}

/** Turns a point light into a type: `build(doc, kept)` gives the type's flags and any other changes. Null when it cannot be converted. */
export async function convertType(light, { flag, keptFlag, build }) {
  const found = convertible(light, keptFlag);
  if (!found) return null;
  return applyType(found.doc, { flag, keptFlag, kept: found.kept, ...await build(found.doc, found.kept) });
}

/** Turns a light of a type back into a point light, keeping `keep(doc)` for a later conversion. Null when it is not of the type. */
export async function revertType(light, { isType, flag, keptFlag, keep }) {
  const doc = documentOf(light);
  if (!game.user.isGM || !isType(doc)) return null;
  const name = renamedFor(doc, "point");
  await doc.update({ ...(name ? { name } : {}), ...restoreRadius(doc), [flagField(flag)]: null, [flagField(keptFlag)]: keep(doc) });
  return doc;
}
