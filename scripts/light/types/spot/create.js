import { FLAGS } from "../../../core/flag-schema.js";
import { MODULE_ID } from "../../../core/ids.js";
import { reportError } from "../../../core/report.js";
import { gridSize } from "../../../host/scene/canvas.js";
import { documentOf } from "../../../host/scene/lights.js";
import { flagData, ownFlags } from "../../../host/scene/flags.js";
import { followOf } from "../../animate/follow.js";
import { BEAM_DEFAULTS, beamFrom, isSource, spotFlags } from "./flags.js";
import { L } from "./setup.js";
import { createLights } from "../scaffold.js";
import { pairedNumber, renamedFor } from "../../names.js";
import { applyType, convertible, revertType } from "../conversion.js";

// A target's new name after its spotlight's rename from `before` to `after`; null leaves it.
// Only a target still named after its spotlight, or with the default name, follows the rename.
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

// Deletes a target unless a source other than `exceptId` still points at it.
export function deleteTargetIfUnused(scene, targetId, exceptId) {
  if (!targetId || !scene?.lights?.has(targetId)) return;
  const stillUsed = scene.lights.some(l => l.id !== exceptId && isSource(l) && spotFlags(l).targetId === targetId);
  if (!stillUsed) scene.deleteEmbeddedDocuments("AmbientLight", [targetId]).catch(err => reportError("spot | couldn't delete a spotlight's unused target", err));
}

const viewedLevel = () => (canvas.level?.id ? [canvas.level.id] : null);

function targetData(id, x, y, elevation, unit, name = L("TargetName")) {
  return {
    _id: id, name, x, y, elevation, walls: false, vision: false,
    // A non-zero radius gives the placeable a normal size; the target emits nothing.
    config: { bright: 0, dim: unit },
    flags: flagData({ [FLAGS.spot.key]: { role: "target" } })
  };
}

// Defaults: the target at the centre of the view on the floor, the light four squares west of it and twelve squares up.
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
  // A spotlight and its target share one number, numbered as core's lights.
  const n = pairedNumber(scene, [L("SourceName"), L("TargetName")]);
  const sourceName = `${L("SourceName")} (${n})`, targetName = `${L("TargetName")} (${n})`;
  // The radius is a placeholder: the spotlight sizes itself to its pool.
  const config = { bright: unit, dim: 2 * unit };
  for (const k of ["color", "alpha", "luminosity"]) if (options[k] !== undefined) config[k] = options[k];
  const docs = [
    {
      _id: sourceId, name: sourceName, x: sx, y: sy, elevation: sz, walls: true, vision: false, config,
      flags: flagData({ [FLAGS.spot.key]: { role: "source", targetId, ...beamFrom(options) } })
    },
    targetData(targetId, tx, ty, tz, unit, targetName)
  ];
  const created = await createLights(scene, docs, viewedLevel(), "spot");
  if (canvas.lighting && !canvas.lighting.active) canvas.lighting.activate();
  canvas.lighting?.get(sourceId)?.control({ releaseOthers: true });
  return created;
}

// Creates a target two squares east on the floor below and raises the light to at least six squares above that floor.
// A light that was a spotlight before gets its beam and its target's place back.
export async function makeSpotlight(lightDoc, options = {}) {
  const found = convertible(lightDoc, FLAGS.spotKept);
  if (!found) return null;
  const { doc, kept } = found;
  const scene = doc.parent;
  const unit = Number(scene?.grid?.distance) || 5;
  const floor = options.targetElevation ?? kept?.target?.elevation ?? 0;
  const names = pairNames(doc);
  const target = targetData(foundry.utils.randomID(), ...targetPlace(doc, kept, options), floor, unit, names.target);
  if (kept?.target?.follow) target.flags = flagData({ ...ownFlags(target), [FLAGS.follow.key]: followFlag(kept.target.follow) });
  await createLights(scene, [target], viewedLevel(), "spot");
  const elevation = kept ? (Number(doc.elevation) || 0) : Math.max(Number(doc.elevation) || 0, floor + 6 * unit);
  try {
    await applyType(doc, {
      flag: FLAGS.spot, keptFlag: FLAGS.spotKept, kept,
      flags: { role: "source", targetId: target._id, ...beamFrom({ ...(kept?.beam ?? {}), ...options }) },
      changes: { elevation, ...(names.source ? { name: names.source } : {}) }
    });
  } catch (err) {
    // The light stayed ordinary, so its new target has no spotlight.
    await scene.deleteEmbeddedDocuments("AmbientLight", [target._id])
      .catch(gone => reportError("spot | the target of a light that could not become a spotlight was left on the scene", gone));
    throw err;
  }
  return scene.lights.get(target._id) ?? null;
}

function targetPlace(doc, kept, options) {
  const tx = options.targetX ?? (kept?.target ? doc.x + kept.target.dx : doc.x + 2 * gridSize());
  const ty = options.targetY ?? (kept?.target ? doc.y + kept.target.dy : doc.y);
  return [Math.round(tx), Math.round(ty)];
}

// A kept link may be a bare token id, which reads as a link with no offset.
const followFlag = follow => (typeof follow === "string" ? { token: follow, dx: 0, dy: 0, dz: 0 } : follow);

// A default name becomes "Spotlight (n)" with n free for both; a chosen name stays and the target takes its number.
function pairNames(doc) {
  const numOf = v => Number(String(v ?? "").match(/\((\d+)\)\s*$/)?.[1]);
  const renamed = renamedFor(doc, "spot");
  const n = renamed
    ? pairedNumber(doc.parent, [L("SourceName"), L("TargetName")], numOf(renamed))
    : pairedNumber(doc.parent, [L("TargetName")], numOf(doc.name));
  return { source: renamed ? `${L("SourceName")} (${n})` : null, target: `${L("TargetName")} (${n})` };
}

// spotKept holds the beam and the target's place relative to the light, for turning it back into a spotlight.
function keptOf(doc) {
  const f = spotFlags(doc);
  const t = doc.parent?.lights?.get(f.targetId);
  const beam = {};
  for (const k of Object.keys(BEAM_DEFAULTS)) if (f[k] !== undefined) beam[k] = f[k];
  const follow = t && followOf(t);
  return {
    beam,
    target: t ? { dx: t.x - doc.x, dy: t.y - doc.y, elevation: Number(t.elevation) || 0, follow: follow ? (({ legacy, ...rest }) => rest)(follow) : null } : null
  };
}

// Null spot flags also keep the standalone module's flags from being read; the target goes unless another spotlight uses it.
export async function makeOrdinary(lightDoc) {
  const targetId = spotFlags(documentOf(lightDoc))?.targetId;
  const doc = await revertType(lightDoc, { isType: isSource, flag: FLAGS.spot, keptFlag: FLAGS.spotKept, keep: keptOf });
  if (doc) deleteTargetIfUnused(doc.parent, targetId, doc.id);
}
