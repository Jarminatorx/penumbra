import { FLAGS } from "../../../core/flag-schema.js";
import { readFlag } from "../../../host/scene/flags.js";

export const BEAM_DEFAULTS = FLAGS.spot.defaults;

export function spotFlags(doc) {
  return readFlag(doc, FLAGS.spot) ?? null;
}
export const isSource = doc => spotFlags(doc)?.role === "source";
export const isTarget = doc => spotFlags(doc)?.role === "target";
export const isSpotPart = doc => isSource(doc) || isTarget(doc);

// Some saved lights carry the "Pool light" select's `pool` value and no `dim` checkbox.
export const isDim = cfg => (typeof cfg?.dim === "boolean" ? cfg.dim : cfg?.pool === "dim");

export function beamConfig(doc) {
  return { ...BEAM_DEFAULTS, ...(spotFlags(doc) ?? {}) };
}

export function beamFrom(options = {}) {
  const beam = {};
  for (const k of Object.keys(BEAM_DEFAULTS)) beam[k] = options[k] ?? BEAM_DEFAULTS[k];
  return beam;
}
