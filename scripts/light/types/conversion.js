import { FLAGS } from "../../core/flag-schema.js";
import { flagField, readFlag } from "../../host/scene/flags.js";
import { lightType } from "../../host/scene/lights.js";
import { renamedFor } from "../names.js";

export const documentOf = light => light?.document ?? light;

// Core still draws the radius of a spotlight or directional light, so a placeholder stands in and the light's own waits in pointRadius.
function stashRadius(doc) {
  const unit = Number(doc?.parent?.grid?.distance) || 5;
  const kept = readFlag(doc, FLAGS.pointRadius);
  return {
    "config.bright": unit, "config.dim": 2 * unit,
    ...(kept ? {} : { [flagField(FLAGS.pointRadius)]: { bright: Number(doc?.config?.bright) || 0, dim: Number(doc?.config?.dim) || 0 } })
  };
}

function restoreRadius(doc) {
  const kept = readFlag(doc, FLAGS.pointRadius);
  if (!kept) return {};
  return { "config.bright": Number(kept.bright) || 0, "config.dim": Number(kept.dim) || 0, [flagField(FLAGS.pointRadius)]: null };
}

// The point light a GM may convert, with what it kept from its last time as this type; null otherwise.
export function convertible(light, keptFlag) {
  const doc = documentOf(light);
  if (!game.user.isGM || !doc || lightType(doc) !== "point") return null;
  return { doc, kept: readFlag(doc, keptFlag) ?? null };
}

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

// `build(doc, kept)` gives the type's flags and any other changes. Null when the light cannot be converted.
export async function convertType(light, { flag, keptFlag, build }) {
  const found = convertible(light, keptFlag);
  if (!found) return null;
  return applyType(found.doc, { flag, keptFlag, kept: found.kept, ...await build(found.doc, found.kept) });
}

// `keep(doc)` is saved for a later conversion. Null when the light is of another type.
export async function revertType(light, { isType, flag, keptFlag, keep }) {
  const doc = documentOf(light);
  if (!game.user.isGM || !isType(doc)) return null;
  const name = renamedFor(doc, "point");
  await doc.update({ ...(name ? { name } : {}), ...restoreRadius(doc), [flagField(flag)]: null, [flagField(keptFlag)]: keep(doc) });
  return doc;
}
