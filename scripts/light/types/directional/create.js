import { FLAGS } from "../../../core/flag-schema.js";
import { MODULE_ID } from "../../../core/ids.js";
import { flagData } from "../../../host/scene/flags.js";
import { numberedName, renamedFor } from "../../names.js";
import { convertType, revertType } from "../conversion.js";
import { createLights } from "../scaffold.js";
import { DEFAULTS, dirFlags, isDirectional, norm } from "./flags.js";
import { FEATURE, L } from "./setup.js";

const KEPT = ["altitude", "orbit", "speed", "dayLength"];

/** The flags for a new directional light (clock anchored now). */
function newFlags(options = {}) {
  const f = {};
  for (const k of KEPT) f[k] = options[k] ?? DEFAULTS[k];
  f.epoch = options.epoch ?? Date.now();
  f.worldEpoch = options.worldEpoch ?? game.time?.worldTime ?? 0;
  return f;
}

/**
 * Create a directional light at the centre of the view (or options.x, y).
 * Options: rotation, altitude, orbit, speed, dayLength, color, alpha, luminosity.
 */
export async function createDirectional(options = {}) {
  if (!game.user.isGM) {
    console.warn(`${MODULE_ID} | directional | createDirectional is GM only`);
    return null;
  }
  const scene = options.scene ?? canvas.scene;
  const view = canvas.stage?.pivot ?? { x: 0, y: 0 };
  const unit = Number(scene.grid?.distance) || 5;
  const data = {
    name: numberedName(scene, L("Name")),
    x: Math.round(options.x ?? view.x), y: Math.round(options.y ?? view.y),
    rotation: norm(options.rotation ?? 45), walls: true, vision: false,
    // Radius is only a placeholder (non-zero so the light is enabled): it covers the scene itself.
    // Colour, intensity and the rest: core's defaults, as for any new light.
    config: { bright: unit, dim: 2 * unit, ...Object.fromEntries(["color", "alpha", "luminosity"].filter(k => options[k] !== undefined).map(k => [k, options[k]])) },
    flags: flagData({ [FLAGS.directional.key]: newFlags(options) })
  };
  // On every level by default: an empty levels list means "every level" in v14
  // (CanvasDocument#includedInLevel), so a directional light lights each floor with that
  // floor's walls, without a copy per level. options.levels: a list to limit it.
  const levels = Array.isArray(options.levels) ? options.levels : [];
  const created = await createLights(scene, [data], canvas.level ? levels : null, FEATURE);
  if (scene === canvas.scene) {
    if (canvas.lighting && !canvas.lighting.active) canvas.lighting.activate();
    canvas.lighting?.get(created[0]?.id)?.control({ releaseOthers: true });
  }
  return created[0];
}

/**
 * Turn an ordinary Ambient Light into a directional light (keeps its rotation, colour, animation).
 * Was it a directional light before? Its altitude and orbit come back (flags.penumbra.directionalKept).
 */
export function makeDirectional(lightDoc, options = {}) {
  return convertType(lightDoc, {
    flag: FLAGS.directional,
    keptFlag: FLAGS.directionalKept,
    build(doc, kept) {
      const name = renamedFor(doc, "directional");
      return { flags: newFlags({ ...(kept ?? {}), ...options }), changes: name ? { name } : {} };
    }
  });
}

/** Turn a directional light back into an ordinary light (flags null). */
export async function makeOrdinary(lightDoc) {
  await revertType(lightDoc, {
    isType: isDirectional,
    flag: FLAGS.directional,
    keptFlag: FLAGS.directionalKept,
    keep(doc) {
      const f = dirFlags(doc) ?? {};
      return Object.fromEntries(KEPT.filter(k => f[k] !== undefined).map(k => [k, f[k]]));
    }
  });
}
