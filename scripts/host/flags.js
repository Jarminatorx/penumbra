import { MODULE_ID } from "../core/ids.js";

/**
 * One feature flags object on a document: flags.penumbra[key], else the old
 * standalone module's flags[legacyId][legacyKey ?? key].
 */
export function readFlag(doc, key, legacyId, legacyKey = key) {
  const flags = doc?.flags;
  if (!flags) return undefined;
  const own = flags[MODULE_ID]?.[key];
  if (own !== undefined) return own;
  return legacyId ? flags[legacyId]?.[legacyKey] : undefined;
}

/** Form field name for a flag path (e.g. "shadows.mode"). */
export const flagField = path => `flags.${MODULE_ID}.${path}`;
