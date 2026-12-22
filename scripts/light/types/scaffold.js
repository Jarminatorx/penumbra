import { MODULE_ID } from "../../core/ids.js";
import { FLAGS } from "../../core/flag-schema.js";
import { errorOnce } from "../../core/report.js";
import { flagField, readFlag } from "../../host/flags.js";
import { lightType } from "../../host/lights.js";
import { renamedFor } from "../names.js";
import { makeLogger } from "../../host/log.js";
import { debugOn } from "../../host/settings.js";

/** What Spot and Directional each need before they define anything: setting keys, labels, a debug log and the on / off setting. */
export function typeScaffold(id, labels) {
  let debug = false;
  const { log } = makeLogger(id, () => debug);
  const key = name => `${id}.${name}`;
  return {
    key,
    log,
    debugging: () => debug,
    label: name => game.i18n.localize(`PENUMBRA.${labels}.${name}`),
    registerEnabled() {
      game.settings.register(MODULE_ID, key("enabled"), {
        name: `PENUMBRA.${labels}.Feature.Name`,
        hint: `PENUMBRA.${labels}.Feature.Hint`,
        scope: "world", config: true, type: Boolean, default: true, requiresReload: true
      });
    },
    watchDebug() {
      debug = debugOn();
      Hooks.on("penumbraDebug", on => { debug = on; });
    }
  };
}

/** Light placeables, saved and dragged previews, whose document passes `test`. */
export function lightsWhere(test) {
  const layer = canvas.lighting;
  if (!layer) return [];
  return [...(layer.placeables ?? []), ...(layer.preview?.children ?? [])].filter(light => test(light.document));
}

/** Creates Ambient Lights on `levels`, and without levels when the scene refuses them. `levels` null: the scene has none. */
export async function createLights(scene, docs, levels, type) {
  if (!levels) return scene.createEmbeddedDocuments("AmbientLight", docs, { keepId: true });
  try {
    return await scene.createEmbeddedDocuments("AmbientLight", docs.map(doc => ({ ...doc, levels })), { keepId: true });
  } catch (err) {
    errorOnce(`${type}.create-levels`, `${type} | creating lights with levels failed; created without them`, err);
    return scene.createEmbeddedDocuments("AmbientLight", docs, { keepId: true });
  }
}

const documentOf = light => light?.document ?? light;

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

/**
 * Turns a point light into a type: `build(doc, kept)` gives the type's flags and any other changes, `kept` being what the
 * light held when it last was this type. Its radius is stashed. Null for a player, or a light of another type.
 */
export async function convertType(light, { flag, keptFlag, build }) {
  const doc = documentOf(light);
  if (!game.user.isGM || !doc || lightType(doc) !== "point") return null;
  const kept = readFlag(doc, keptFlag) ?? null;
  const { flags, changes = {} } = await build(doc, kept);
  await doc.update({
    ...changes,
    ...stashRadius(doc),
    [flagField(flag)]: flags,
    ...(kept ? { [flagField(keptFlag)]: null } : {})
  });
  return doc;
}

/** Turns a light of a type back into a point light, keeping `keep(doc)` for a later conversion. Null when it is not of the type. */
export async function revertType(light, { isType, flag, keptFlag, keep }) {
  const doc = documentOf(light);
  if (!game.user.isGM || !isType(doc)) return null;
  const name = renamedFor(doc, "point");
  await doc.update({ ...(name ? { name } : {}), ...restoreRadius(doc), [flagField(flag)]: null, [flagField(keptFlag)]: keep(doc) });
  return doc;
}
