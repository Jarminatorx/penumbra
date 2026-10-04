/**
 * Penumbra: what the features share.
 *
 * - MODULE_ID, and the old standalone ids (penumbra-soft-shadows, penumbra-spot,
 *   penumbra-sun) for reading their flags until the migration has run.
 * - Per-feature debug logging (plain one-line strings, silent unless debug).
 * - Flag reading with a legacy fallback. Reads go through the raw flags object:
 *   doc.getFlag() throws for a scope whose module isn't active, which the old
 *   standalone modules won't be.
 * - libWrapper-or-plain wrapping.
 * - isPenumbraSource(): Penumbra's own light sources (Sun, Spot), which Soft
 *   Shadows leaves alone.
 *
 * Terms (shared across heightmap-elevation, slow-doors and penumbra):
 *   Wall = WallDocument (persisted). Edge = canvas.edges entry (client-local).
 *   Segment = plain {ax, ay, bx, by} geometry. Sense = move/sight/light/sound.
 */

export const MODULE_ID = "penumbra";

/** Old standalone module ids, by feature. */
export const LEGACY_IDS = {
  softShadows: "penumbra-soft-shadows",
  spot: "penumbra-spot",
  sun: "penumbra-sun"
};

/** Features, in the order they appear in settings and on the light sheet. */
export const FEATURES = ["softShadows", "spot", "sun"];

/* -------------------------------------------- */
/*  Settings                                    */
/* -------------------------------------------- */

/** game.settings.get for this module. */
export const getSetting = key => game.settings.get(MODULE_ID, key);

/** Is a feature switched on for this world (its master toggle)? */
export function featureOn(feature) {
  try { return getSetting(`${feature}.enabled`) !== false; }
  catch { return true; }
}

/* -------------------------------------------- */
/*  Logging                                     */
/* -------------------------------------------- */

/**
 * A logger for one feature. `log(...)` prints one plain line when that
 * feature's debug setting is on; `logOnce(key, ...)` once per session.
 * `debug` is read through `isOn`, so the feature controls it.
 */
export function makeLogger(tag, isOn) {
  const once = new Set();
  const log = (...parts) => {
    if (!isOn()) return;
    console.log(`${MODULE_ID} | ${tag} | ${parts.join(" ")}`);
  };
  const logOnce = (key, ...parts) => {
    if (once.has(key)) return;
    once.add(key);
    log(...parts);
  };
  return { log, logOnce };
}

/* -------------------------------------------- */
/*  Flags                                       */
/* -------------------------------------------- */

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

/* -------------------------------------------- */
/*  Patching                                    */
/* -------------------------------------------- */

/**
 * Wrap a method by dotted path (libWrapper when available, a plain wrapper
 * otherwise). `fn(wrapped, ...args)` must always call `wrapped`.
 * @returns {boolean} whether the method was found and wrapped.
 */
export function wrapPath(path, fn, onMissing) {
  const parts = path.split(".");
  const method = parts.pop();
  const owner = parts.reduce((o, k) => o?.[k], globalThis);
  if (typeof owner?.[method] !== "function") {
    onMissing?.(path);
    return false;
  }
  if (globalThis.libWrapper) {
    libWrapper.register(MODULE_ID, path, fn, "WRAPPER");
    return true;
  }
  const original = owner[method];
  owner[method] = function (...args) {
    return fn.call(this, original.bind(this), ...args);
  };
  return true;
}

/* -------------------------------------------- */
/*  Sources                                     */
/* -------------------------------------------- */

/**
 * Penumbra's own light sources: the Sun and Spot classes set a static
 * `penumbraOwn`; the sun's sourceId also starts with "penumbra.".
 */
export function isPenumbraSource(source) {
  if (!source) return false;
  if (source.constructor?.penumbraOwn) return true;
  const id = String(source.sourceId ?? "");
  return id.startsWith(`${MODULE_ID}.`) || id.startsWith("penumbra-");
}

/** Pixels per scene distance unit (e.g. per foot). */
export function pxPerUnit() {
  const d = canvas.dimensions;
  return d.distancePixels ?? (d.size / (d.distance || 1));
}
