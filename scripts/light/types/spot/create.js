import { FLAGS } from "../../../core/flag-schema.js";
import { MODULE_ID } from "../../../core/ids.js";
import { errorOnce, reportError } from "../../../core/report.js";
import { gridSize } from "../../../host/canvas.js";
import { flagData, flagField, ownFlags, readFlag } from "../../../host/flags.js";
import { lightType, pairedNumber, renamedFor, restoreRadius, stashRadius } from "../../../host/lights.js";
import { followOf } from "../../follow.js";
import { BEAM_DEFAULTS, beamFrom, isSource, spotFlags } from "./flags.js";
import { L } from "./log.js";

/**
 * A target's new name after its spotlight was renamed from `before` to `after`, or null to leave it: only a
 * target still named after its spotlight (or the default "Spotlight target (n)") follows. "Name (10)" →
 * "Name target (10)"; the number is the spotlight's, else the target's own.
 */
export function targetNameFor(before, after, current) {
  const parse = n => { const m = String(n ?? "").trim().match(/^(.*?)\s*\((\d+)\)\s*$/); return m ? { base: m[1].trim(), num: m[2] } : { base: String(n ?? "").trim(), num: null }; };
  const word = L("TargetName").replace(/^\S+\s*/, "") || "target";   // "Spotlight target" → "target"
  const make = (base, num) => `${base} ${word}${num ? ` (${num})` : ""}`.trim();
  const b = parse(before), a = parse(after), t = parse(current);
  const auto = new Set([make(b.base, b.num), make(b.base, t.num), `${L("TargetName")}${t.num ? ` (${t.num})` : ""}`]);
  if (!auto.has(String(current ?? "").trim()) || !a.base) return null;
  const next = make(a.base, a.num ?? t.num);
  return next === String(current).trim() ? null : next;
}

/** Delete a target light unless a source other than `exceptId` still points at it. */
export function deleteTargetIfUnused(scene, targetId, exceptId) {
  if (!targetId || !scene?.lights?.has(targetId)) return;
  const stillUsed = scene.lights.some(l => l.id !== exceptId && isSource(l) && spotFlags(l).targetId === targetId);
  if (!stillUsed) scene.deleteEmbeddedDocuments("AmbientLight", [targetId]).catch(err => reportError("spot | couldn't delete a spotlight's unused target", err));
}

/** Create Ambient Lights on the viewed level (retrying without levels if this scene refuses them). */
async function createLights(scene, docs) {
  const level = canvas.level?.id;
  try {
    return await scene.createEmbeddedDocuments("AmbientLight",
      level ? docs.map(d => ({ ...d, levels: [level] })) : docs, { keepId: true });
  } catch (err) {
    if (!level) throw err;
    errorOnce("spot.create-levels", "creating lights on the viewed level failed; created without levels", err);
    return scene.createEmbeddedDocuments("AmbientLight", docs, { keepId: true });
  }
}

/** A target light's data. */
function targetData(id, x, y, elevation, unit, name = L("TargetName")) {
  return {
    _id: id, name, x, y, elevation, walls: false, vision: false,
    // Non-zero radius so the placeable has a normal size; it emits nothing.
    config: { bright: 0, dim: unit },
    flags: flagData({ [FLAGS.spot.key]: { role: "target" } })
  };
}

/**
 * Create a spotlight: a source light and its target. Defaults: target at the
 * centre of the view on the floor (elevation 0), light four squares west of it
 * at twelve squares up.
 */
export async function createSpotlight(options = {}) {
  if (!game.user.isGM) {
    console.warn(`${MODULE_ID} | spot | createSpotlight is GM only`);
    return null;
  }
  const scene = canvas.scene;
  const g = gridSize();
  const unit = Number(scene.grid.distance) || 5;
  const view = canvas.stage.pivot;
  const tx = Math.round(options.targetX ?? view.x), ty = Math.round(options.targetY ?? view.y);
  const sx = Math.round(options.x ?? tx - 4 * g), sy = Math.round(options.y ?? ty);
  const tz = options.targetElevation ?? 0;
  const sz = options.elevation ?? tz + 12 * unit;

  const sourceId = foundry.utils.randomID(), targetId = foundry.utils.randomID();
  // Numbered like core's lights, a spotlight and its target with the same number: "Spotlight (12)", "Spotlight target (12)".
  const n = pairedNumber(scene, [L("SourceName"), L("TargetName")]);
  const sourceName = `${L("SourceName")} (${n})`, targetName = `${L("TargetName")} (${n})`;
  // Colour, intensity and the rest: core's defaults, as for any new light
  // (options.color etc. override). Radius is only a placeholder: the
  // spotlight sizes itself to its pool.
  const config = { bright: unit, dim: 2 * unit };
  for (const k of ["color", "alpha", "luminosity"]) if (options[k] !== undefined) config[k] = options[k];
  const docs = [
    {
      _id: sourceId, name: sourceName, x: sx, y: sy, elevation: sz, walls: true, vision: false, config,
      flags: flagData({ [FLAGS.spot.key]: { role: "source", targetId, ...beamFrom(options) } })
    },
    targetData(targetId, tx, ty, tz, unit, targetName)
  ];
  const created = await createLights(scene, docs);
  if (canvas.lighting && !canvas.lighting.active) canvas.lighting.activate();
  canvas.lighting?.get(sourceId)?.control({ releaseOthers: true });
  return created;
}

/**
 * Turn an existing Ambient Light into a spotlight: create a target two grid
 * squares east of it on the floor below, and raise the light to at least six
 * squares above that floor. Its colour, animation and the rest stay as they are.
 */
export async function makeSpotlight(lightDoc, options = {}) {
  const doc = lightDoc?.document ?? lightDoc;
  if (!game.user.isGM || !doc || lightType(doc) !== "point") return null;
  const scene = doc.parent;
  const g = gridSize();
  const unit = Number(scene?.grid?.distance) || 5;
  // Was it a spotlight before? Its beam, and its target where it was (relative to the light), come back.
  const kept = readFlag(doc, FLAGS.spotKept) ?? null;
  const floor = options.targetElevation ?? kept?.target?.elevation ?? 0;
  const tx = options.targetX ?? (kept?.target ? doc.x + kept.target.dx : doc.x + 2 * g);
  const ty = options.targetY ?? (kept?.target ? doc.y + kept.target.dy : doc.y);
  const targetId = foundry.utils.randomID();
  // The target takes the spotlight's number: a default name ("Ambient Light (5)") becomes "Spotlight (n)" with
  // n free for both; a name the user chose keeps it, and the target takes its number if it has one.
  let name = renamedFor(doc, "spot");
  const numOf = v => Number(String(v ?? "").match(/\((\d+)\)\s*$/)?.[1]);
  let n;
  if (name) { n = pairedNumber(scene, [L("SourceName"), L("TargetName")], numOf(name)); name = `${L("SourceName")} (${n})`; }
  else n = pairedNumber(scene, [L("TargetName")], numOf(doc.name));
  const target = targetData(targetId, Math.round(tx), Math.round(ty), floor, unit, `${L("TargetName")} (${n})`);
  if (kept?.target?.follow) target.flags = flagData({ ...ownFlags(target), [FLAGS.follow.key]: typeof kept.target.follow === "string" ? { token: kept.target.follow, dx: 0, dy: 0, dz: 0 } : kept.target.follow });
  await createLights(scene, [target]);
  const elevation = kept ? (Number(doc.elevation) || 0) : Math.max(Number(doc.elevation) || 0, floor + 6 * unit);
  await doc.update({
    elevation,
    ...(name ? { name } : {}),
    ...stashRadius(doc),
    [flagField(FLAGS.spot)]: { role: "source", targetId, ...beamFrom({ ...(kept?.beam ?? {}), ...options }) },
    ...(kept ? { [flagField(FLAGS.spotKept)]: null } : {})
  });
  return scene.lights.get(targetId) ?? null;
}

/*
 * A spotlight turned into another type keeps what it was in
 * flags.penumbra.spotKept: { beam, target: { dx, dy, elevation, follow } }
 * (the target's place relative to the light), so turning it back into a
 * spotlight restores its beam and puts its target back.
 */

/**
 * Turn a spotlight back into an ordinary light: its spot flags become null
 * (so the standalone module's old flags, if any, aren't read either), what
 * it was is kept (spotKept), and its target is deleted unless another
 * spotlight points at it.
 */
export async function makeOrdinary(lightDoc) {
  const doc = lightDoc?.document ?? lightDoc;
  if (!game.user.isGM || !isSource(doc)) return;
  const f = spotFlags(doc);
  const targetId = f.targetId;
  const t = doc.parent?.lights?.get(targetId);
  const beam = {};
  for (const k of Object.keys(BEAM_DEFAULTS)) if (f[k] !== undefined) beam[k] = f[k];
  const kept = {
    beam,
    target: t ? { dx: t.x - doc.x, dy: t.y - doc.y, elevation: Number(t.elevation) || 0, follow: followOf(t) ? (({ legacy, ...f }) => f)(followOf(t)) : null } : null
  };
  const name = renamedFor(doc, "point");
  await doc.update({ ...(name ? { name } : {}), ...restoreRadius(doc), [flagField(FLAGS.spot)]: null, [flagField(FLAGS.spotKept)]: kept });
  deleteTargetIfUnused(doc.parent, targetId, doc.id);
}
