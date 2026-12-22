import { FLAGS } from "../../../core/flag-schema.js";
import { readFlag } from "../../../host/scene/flags.js";

export const BEAM_DEFAULTS = FLAGS.spot.defaults;

/** The spot flags object, or null (merged module first, then the standalone module's). */
export function spotFlags(doc) {
  return readFlag(doc, FLAGS.spot) ?? null;
}
export const isSource = doc => spotFlags(doc)?.role === "source";
export const isTarget = doc => spotFlags(doc)?.role === "target";
export const isSpotPart = doc => isSource(doc) || isTarget(doc);

/** Does the pool count as dim light? The checkbox (`dim`), else the old "Pool light" select (`pool`). */
export const isDim = cfg => (typeof cfg?.dim === "boolean" ? cfg.dim : cfg?.pool === "dim");

export function beamConfig(doc) {
  return { ...BEAM_DEFAULTS, ...(spotFlags(doc) ?? {}) };
}

/** The beam defaults, overridden by any of `options`. */
export function beamFrom(options = {}) {
  const beam = {};
  for (const k of Object.keys(BEAM_DEFAULTS)) beam[k] = options[k] ?? BEAM_DEFAULTS[k];
  return beam;
}
