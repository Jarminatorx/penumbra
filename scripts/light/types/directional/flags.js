import { FLAGS, normalAltitude } from "../../../core/flag-schema.js";
import { readFlag } from "../../../host/scene/flags.js";
import { lightType } from "../../../host/scene/lights.js";

export const DEFAULTS = FLAGS.directional.defaults;

/** The directional flags object (merged with defaults), or null. */
export function dirFlags(doc) {
  const f = readFlag(doc, FLAGS.directional);
  return f && typeof f === "object" ? { ...DEFAULTS, ...f } : null;
}
export const isDirectional = doc => lightType(doc) === "directional";

export const norm = a => ((a % 360) + 360) % 360;

/**
 * The light's current rotation (degrees, 0 = travelling south), on this
 * client's clock: its saved Rotation, plus how far it has orbited since.
 */
export function currentRotation(doc, f = dirFlags(doc)) {
  let a = Number(doc?.rotation) || 0;
  if (f?.orbit === "realtime") {
    a += (Number(f.speed) || 0) * (Date.now() - (f.epoch || Date.now())) / 60000;
  } else if (f?.orbit === "worldtime" && Number(f.dayLength) > 0) {
    a += 360 * ((game.time.worldTime - (f.worldEpoch ?? 0)) / 3600) / Number(f.dayLength);
  }
  return norm(a);
}

/**
 * Screen angle (degrees, 0 = east, 90 = south) pointing from the scene towards
 * the light: opposite to where it travels. Rotation 0 travels south (90°).
 */
export const toLightAngle = rotation => norm(rotation + 270);

export const altitudeOf = doc => normalAltitude(dirFlags(doc)?.altitude);
export const altitudeText = doc => `${Math.round(altitudeOf(doc))}°`;

/** On every level: no levels listed (v14: an empty list means every level). */
export function onAllLevels(doc) {
  const l = doc?.levels;
  return !l || (l.size ?? l.length ?? 0) === 0;
}
