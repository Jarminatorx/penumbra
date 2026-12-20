import { MODULE_ID } from "../core/ids.js";

const ROOT = `flags.${MODULE_ID}`;

/**
 * A flag's stored value: flags.penumbra[key], else the standalone module's copy the schema names.
 * Reads the raw object because doc.getFlag() throws for a scope whose module is inactive.
 */
export function readFlag(doc, flag, { legacy = true } = {}) {
  const flags = doc?.flags;
  if (!flags) return undefined;
  const own = flags[MODULE_ID]?.[flag.key];
  if (own !== undefined) return own;
  return legacy && flag.legacy ? flags[flag.legacy.id]?.[flag.legacy.key] : undefined;
}

export const ownFlags = doc => doc?.flags?.[MODULE_ID] ?? {};

/** A document's `flags` value that holds `values` as Penumbra's own. */
export const flagData = values => ({ [MODULE_ID]: values });

/** The update path and form field name of a flag, or of `sub` inside it ("flags.penumbra.spot.cone"). */
export const flagField = (flag, sub) => (sub === undefined ? `${ROOT}.${flag.key}` : `${ROOT}.${flag.key}.${sub}`);

/** What the field names inside a flag start with; with no flag, what every Penumbra field name starts with. */
export const flagPrefix = flag => (flag ? `${ROOT}.${flag.key}.` : `${ROOT}.`);

export const writeFlag = (doc, flag, value) => doc.setFlag(MODULE_ID, flag.key, value);
export const clearFlag = (doc, flag) => doc.unsetFlag(MODULE_ID, flag.key);

/** Does an update touch the flag? `removal: false` leaves out the update that deletes it. */
export function flagChanged(changes, flag, { removal = true } = {}) {
  return foundry.utils.hasProperty(changes, `${ROOT}.${flag.key}`)
    || (removal && foundry.utils.hasProperty(changes, `${ROOT}.-=${flag.key}`));
}

/** The flag's value in an update that is still pending, whether its keys are nested or dotted. */
export const incomingFlag = (changes, flag) => foundry.utils.getProperty(changes, `${ROOT}.${flag.key}`);

export const setIncomingFlag = (changes, flag, sub, value) => foundry.utils.setProperty(changes, `${ROOT}.${flag.key}.${sub}`, value);

/** Source text for a world macro, which cannot import this file: the flag as read from a document. */
export const flagSource = (flag, { optional = true } = {}) => `${ROOT}${optional ? "?." : "."}${flag.key}`;
