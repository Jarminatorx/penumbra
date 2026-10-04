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
 * - lightKind(doc): what an Ambient Light is to Penumbra.
 * - softHooks: Soft Shadows registers finishShapes here, so Spot and
 *   Directional can soften their sources without importing it.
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
export const FEATURES = ["softShadows", "spot", "directional"];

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

/** Handlers per wrapped path: one real wrapper per method, however many features hook it. */
const chains = new Map();

/**
 * Wrap a method by dotted path (libWrapper when available, a plain wrapper
 * otherwise). `fn(wrapped, ...args)` must always call `wrapped`.
 *
 * libWrapper allows one wrapper per method per package, and Spot and
 * Directional both wrap AmbientLight#initializeLightSource and
 * #_getLightSourceData. So each path gets a single wrapper that runs every
 * handler registered for it in turn (first registered = outermost), the last
 * one calling the original.
 * @returns {boolean} whether the method was found and wrapped.
 */
export function wrapPath(path, fn, onMissing) {
  const known = chains.get(path);
  if (known) { known.push(fn); return true; }
  const parts = path.split(".");
  const method = parts.pop();
  const owner = parts.reduce((o, k) => o?.[k], globalThis);
  if (typeof owner?.[method] !== "function") {
    onMissing?.(path);
    return false;
  }
  const chain = [fn];
  chains.set(path, chain);
  const dispatch = function (wrapped, ...args) {
    const self = this;
    const step = (i, ...a) => (i < chain.length ? chain[i].call(self, (...b) => step(i + 1, ...b), ...a) : wrapped(...a));
    return step(0, ...args);
  };
  if (globalThis.libWrapper) {
    libWrapper.register(MODULE_ID, path, dispatch, "WRAPPER");
    return true;
  }
  const original = owner[method];
  owner[method] = function (...args) {
    return dispatch.call(this, original.bind(this), ...args);
  };
  return true;
}

/* -------------------------------------------- */
/*  Lights                                      */
/* -------------------------------------------- */

/**
 * What an Ambient Light document is to Penumbra: "directional" (flags.penumbra.directional),
 * "spot" / "target" (flags.penumbra.spot, or the standalone module's), or "point".
 * A null flag means "not that kind" and wins over the standalone module's flag.
 */
export function lightKind(doc) {
  if (!doc?.flags) return "point";
  const dir = doc.flags[MODULE_ID]?.directional;
  if (dir && typeof dir === "object") return "directional";
  const spot = readFlag(doc, "spot", LEGACY_IDS.spot);
  if (spot?.role === "source") return "spot";
  if (spot?.role === "target") return "target";
  return "point";
}

/**
 * Hooks between features that mustn't import each other.
 * finishShapes(source): set by Soft Shadows when it's on. Spot and Directional
 * call it at the end of their own _createShapes.
 */
export const softHooks = { finishShapes: null };

/** Pixels per scene distance unit (e.g. per foot). */
export function pxPerUnit() {
  const d = canvas.dimensions;
  return d.distancePixels ?? (d.size / (d.distance || 1));
}
