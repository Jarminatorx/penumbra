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
  sun: "penumbra-sun",
  volumes: "penumbra-volumes"
};

/** Features, in the order they appear in settings and on the light sheet. */
export const FEATURES = ["softShadows", "spot", "directional", "volumes", "bounce"];

/**
 * Features that started on this client (filled by penumbra.js at init). For a
 * feature that must not import another but behaves differently when it runs
 * (Volumetrics draws a spotlight as a beam only while Spotlights run).
 */
export const running = new Set();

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
/*  General settings: Quality, Debug            */
/* -------------------------------------------- */

/**
 * One quality setting for the whole module (this client), driving every
 * feature's cost: Soft Shadows' mask resolution cap, Volumetrics' resolution /
 * beam samples / noise layers, how often Bounce rebuilds and how finely a
 * directional light's orbit steps. "auto" follows Foundry's own Performance
 * Mode (Low → 2, Medium → 3, High → 4, Maximum → 5), so the two never fight;
 * 1 (Lowest) only when chosen.
 */
export const QUALITY_LEVELS = {
  // 0.17.0: every level one step cheaper (finite-height strips, mask size and density, volumetrics at the top).
  // 0.36.0 (performance pass): finite strips 6/8/12/16/20 → 5/6/8/12/16; the shadow overlay at a share of the
  // screen's density (overlay); volumetrics a little cheaper from Quality 3 up, their soft part drawn every
  // `every` frames; orbits stepped less often (orbitMs 500/250/100/50/16 → 500/300/150/100/50) and in bigger
  // steps at the top. Quality 5's largest mask 3072 → 2560.
  1: { finiteSteps: 5, softMask: 768, maskTexel: 3, overlay: 0.5, volumes: { resolution: 0.25, maxSamples: 4, octaves: 2, every: 3 }, bounceMs: 400, orbitBounceMs: 4000, orbitStep: 2, orbitMs: 500, motionMs: 100 },
  2: { finiteSteps: 6, softMask: 1024, maskTexel: 2, overlay: 0.5, volumes: { resolution: 0.25, maxSamples: 6, octaves: 2, every: 2 }, bounceMs: 250, orbitBounceMs: 3000, orbitStep: 1, orbitMs: 300, motionMs: 66 },
  3: { finiteSteps: 8, softMask: 1536, maskTexel: 2, overlay: 0.6, volumes: { resolution: 0.25, maxSamples: 6, octaves: 3, every: 2 }, bounceMs: 160, orbitBounceMs: 2000, orbitStep: 0.5, orbitMs: 150, motionMs: 50 },
  4: { finiteSteps: 12, softMask: 2048, maskTexel: 2, overlay: 0.75, volumes: { resolution: 0.4, maxSamples: 8, octaves: 3, every: 2 }, bounceMs: 110, orbitBounceMs: 1500, orbitStep: 0.25, orbitMs: 100, motionMs: 33 },
  5: { finiteSteps: 16, softMask: 2560, maskTexel: 1, overlay: 0.75, volumes: { resolution: 0.5, maxSamples: 12, octaves: 3, every: 2 }, bounceMs: 70, orbitBounceMs: 1000, orbitStep: 0.2, orbitMs: 50, motionMs: 16 }
};
const FROM_PERFORMANCE_MODE = { 0: 2, 1: 3, 2: 4, 3: 5 };

/** This client's quality level, 1–5. */
export function qualityLevel() {
  let v = "auto";
  try { v = getSetting("general.quality"); } catch { /* not registered (tests) */ }
  const n = Number(v);
  if (n >= 1 && n <= 5) return Math.round(n);
  let mode = null;
  try { mode = game.settings.get("core", "performanceMode"); } catch { /* none */ }
  return FROM_PERFORMANCE_MODE[mode] ?? 3;
}
/*
 * Interacting: while the GM drags a light sheet slider (or anything else that
 * rebuilds lights many times a second), Penumbra works cheaper: soft-shadow
 * masks coarser with fewer finite-height strips, and Bounce waits until it
 * stops. INTERACT_MS after the last step, everything is redrawn at full
 * quality once (settle listeners).
 */
export const INTERACT_MS = 350;
const interaction = { until: 0, timer: null, settle: new Set() };
export const isInteracting = (now = Date.now()) => now < interaction.until;
/**
 * A change that only alters how a light looks (its colour, brightness, grading,
 * animation), not where it reaches or what shadows it: while `fn` runs, the
 * light's rebuild is that (isLookOnly): Bounce doesn't replan for it (its save
 * still does, once).
 */
let lookOnly = 0;
export const isLookOnly = () => lookOnly > 0;
export function lookOnlyChange(fn) {
  lookOnly++;
  try { return fn(); } finally { lookOnly--; }
}

/** Mark a step of an interaction; `onSettle` runs once it's over (deduplicated by identity). */
export function markInteracting(onSettle) {
  interaction.until = Date.now() + INTERACT_MS;
  if (onSettle) interaction.settle.add(onSettle);
  clearTimeout(interaction.timer);
  interaction.timer = setTimeout(() => {
    interaction.timer = null;
    const fns = [...interaction.settle];
    interaction.settle.clear();
    for (const fn of fns) { try { fn(); } catch (err) { console.error(`${MODULE_ID} | interaction settle`, err); } }
    try { Hooks.callAll("penumbraInteractionEnd"); } catch { /* no hooks (tests) */ }
  }, INTERACT_MS + 10);
}

/** The current level's numbers (cheaper while interacting). */
export const quality = () => {
  const q = QUALITY_LEVELS[qualityLevel()];
  if (!isInteracting()) return q;
  return { ...q, finiteSteps: Math.min(q.finiteSteps, 6), softMask: Math.min(q.softMask, 1024), maskTexel: Math.max(q.maskTexel ?? 1, 2) };
};

/** Is debug mode on (this client, every feature)? */
export function debugOn() {
  try { return !!getSetting("general.debug"); } catch { return false; }
}

/* -------------------------------------------- */
/*  Settings window: live preview               */
/* -------------------------------------------- */

/**
 * Unsaved values from the open settings window, by key ("volumes.thisClient"),
 * for the features that preview live (Volumetrics, Bounce; Soft Shadows has its
 * own). Cleared when the window closes; saving applies them as usual.
 */
const settingsPreview = new Map();
const PREVIEW_PREFIXES = ["volumes.", "bounce."];

/** A setting's value, the settings window's unsaved one first. */
export function previewedSetting(key) {
  if (settingsPreview.has(key)) return settingsPreview.get(key);
  return game.settings.get(MODULE_ID, key);
}

/**
 * Watch the settings window: each change to a previewable field is kept and
 * announced (penumbraSettingsPreview, with the key); closing it drops them all
 * (announced with null).
 */
export function installSettingsPreview() {
  Hooks.on("renderSettingsConfig", (app, element) => {
    const root = typeof element?.addEventListener === "function" ? element : element?.[0];
    if (!root?.dataset || root.dataset.penumbraPreview) return;
    root.dataset.penumbraPreview = "1";
    const onInput = ev => {
      const el = ev.target?.closest?.("[name]");
      const name = el?.getAttribute?.("name") ?? "";
      if (!name.startsWith(`${MODULE_ID}.`)) return;
      const key = name.slice(MODULE_ID.length + 1);
      if (!PREVIEW_PREFIXES.some(p => key.startsWith(p))) return;
      let v = el.type === "checkbox" ? !!el.checked : el.value;
      if (typeof v === "string" && v !== "" && Number.isFinite(Number(v)) && el.type !== "text" && el.tagName !== "SELECT") v = Number(v);
      if (settingsPreview.get(key) === v) return;
      settingsPreview.set(key, v);
      Hooks.callAll("penumbraSettingsPreview", key);
    };
    root.addEventListener("input", onInput);
    root.addEventListener("change", onInput);
  });
  Hooks.on("closeSettingsConfig", () => {
    if (!settingsPreview.size) return;
    settingsPreview.clear();
    Hooks.callAll("penumbraSettingsPreview", null);
  });
}

/**
 * A running feature's on/off switch takes effect without a reload (it hides /
 * shows what it draws); a feature that didn't start still needs one to start.
 */
export function liveSwitch(feature, onChange) {
  const cfg = game.settings.settings?.get?.(`${MODULE_ID}.${feature}.enabled`);
  if (!cfg) return;
  cfg.requiresReload = false;
  cfg.onChange = onChange;
}

/**
 * Register the general settings (penumbra.js, during init). Changes are
 * announced with hooks the features listen to: penumbraQuality, penumbraDebug.
 */
export function registerGeneralSettings() {
  game.settings.register(MODULE_ID, "general.quality", {
    name: "PENUMBRA.General.Quality.Name",
    hint: "PENUMBRA.General.Quality.Hint",
    scope: "client", config: true, type: String, default: "auto",
    choices: {
      auto: "PENUMBRA.General.Quality.Auto",
      1: "PENUMBRA.General.Quality.L1", 2: "PENUMBRA.General.Quality.L2", 3: "PENUMBRA.General.Quality.L3",
      4: "PENUMBRA.General.Quality.L4", 5: "PENUMBRA.General.Quality.L5"
    },
    onChange: () => Hooks.callAll("penumbraQuality", qualityLevel())
  });
  game.settings.register(MODULE_ID, "general.debug", {
    name: "PENUMBRA.General.Debug.Name",
    hint: "PENUMBRA.General.Debug.Hint",
    scope: "client", config: true, type: Boolean, default: false,
    onChange: v => Hooks.callAll("penumbraDebug", !!v)
  });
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
 * otherwise). `fn(wrapped, ...args)` must always call `wrapped`, unless `type`
 * is "MIXED" (libWrapper's type for wrappers that may replace the call).
 *
 * libWrapper allows one wrapper per method per package, and Spot and
 * Directional both wrap AmbientLight#initializeLightSource and
 * #_getLightSourceData. So each path gets a single wrapper that runs every
 * handler registered for it in turn (first registered = outermost), the last
 * one calling the original.
 * @returns {boolean} whether the method was found and wrapped.
 */
export function wrapPath(path, fn, onMissing, type = "WRAPPER") {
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
    libWrapper.register(MODULE_ID, path, dispatch, type);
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
export const softHooks = { finishShapes: null, wallBounds: null, maskOf: null, hardShapeOf: null, edgesMovedAt: null, onMaskDrawn: null, extraLifts: null, liftsChanged: null, isSoft: null, bulbOf: null };

/** Pixels per scene distance unit (e.g. per foot). */
export function pxPerUnit() {
  const d = canvas.dimensions;
  return d.distancePixels ?? (d.size / (d.distance || 1));
}

/* -------------------------------------------- */
/*  Light names: "Spotlight (12)", like core    */
/* -------------------------------------------- */

/** Labels light names start with: core's ("Ambient Light") and Penumbra's kinds. */
export function lightLabels() {
  const L = k => game.i18n.localize(k);
  const core = globalThis.CONFIG?.AmbientLight?.documentClass?.metadata?.label;
  return {
    point: L(core ?? "DOCUMENT.AmbientLight"),
    spot: L("PENUMBRA.Spot.SourceName"),
    target: L("PENUMBRA.Spot.TargetName"),
    directional: L("PENUMBRA.Directional.Name")
  };
}

/**
 * A new light's name the way core numbers them: "<label> (n)", n = the
 * number of lights in the scene + 1, raised past any name already taken.
 * `extra`: names about to be created alongside (so two new lights differ).
 */
export function numberedName(scene, label, extra = []) {
  const lights = scene?.lights;
  const all = lights?.contents ?? (typeof lights?.[Symbol.iterator] === "function" ? [...lights] : []);
  const taken = new Set(all.map(l => l?.name).concat(extra));
  let n = (scene?.lights?.size ?? 0) + 1 + extra.length;
  while (taken.has(`${label} (${n})`)) n++;
  return `${label} (${n})`;
}

/**
 * The view as it is right now: canvas.stage's position, scale and pivot (the
 * same reading as Slow Doors' viewTransform). Not stage.worldTransform, which
 * is only brought up to date when the canvas renders, so it lags a frame
 * behind a pan. { a, d, tx, ty }: screen = world × (a, d) + (tx, ty); null
 * without a stage.
 */
export function viewTransform() {
  const st = globalThis.canvas?.stage;
  if (!st?.scale?.x) return null;
  const a = st.scale.x, d = st.scale.y;
  return { a, d, tx: st.position.x - (st.pivot?.x ?? 0) * a, ty: st.position.y - (st.pivot?.y ?? 0) * d };
}

/**
 * One number free for every label (a spotlight and its target: "Spotlight (12)"
 * and "Spotlight target (12)"), starting at `prefer` (else after the scene's lights).
 */
export function pairedNumber(scene, labels, prefer = null) {
  const lights = scene?.lights;
  const all = lights?.contents ?? (typeof lights?.[Symbol.iterator] === "function" ? [...lights] : []);
  const taken = new Set(all.map(l => l?.name));
  let n = Number.isFinite(prefer) && prefer > 0 ? prefer : (scene?.lights?.size ?? 0) + 1;
  while (labels.some(l => taken.has(`${l} (${n})`))) n++;
  return n;
}

/**
 * A light's name after it becomes another kind: a default name ("Ambient
 * Light (5)", "Spotlight", empty) takes the new kind's label and keeps its
 * number; a name the user chose is kept (null = leave as is).
 */
export function renamedFor(doc, kind) {
  const labels = lightLabels();
  const label = labels[kind];
  if (!label) return null;
  const name = String(doc?.name ?? "").trim();
  const known = Object.values(labels);
  const m = name.match(/^(.*) \((\d+)\)$/);
  if (m && known.includes(m[1])) return m[1] === label ? null : `${label} (${m[2]})`;
  if (!name || known.includes(name)) return numberedName(doc.parent, label);
  return null;
}

/* -------------------------------------------- */
/*  Visualize, per light (this client only)     */
/* -------------------------------------------- */

/**
 * Ids of the Ambient Lights whose workings are drawn on the canvas (each
 * feature draws its own: spot pool and aim, directional parallel shape and
 * walls, soft-shadow shapes and bulb). Not saved; GM only.
 */
export const visualized = new Set();

/** Switch a light's visualization on or off; features redraw on the "penumbraVisualize" hook. */
export function setVisualized(id, on) {
  if (!id) return;
  if (on) visualized.add(id); else visualized.delete(id);
  Hooks.callAll("penumbraVisualize", id, !!on);
}

/* -------------------------------------------- */
/*  A light's own radius, kept while it's ours  */
/* -------------------------------------------- */

/*
 * Spotlights and directional lights don't use the light's radius (core still
 * draws it in places, e.g. while dragging), so converting one sets a small
 * placeholder radius and keeps the ordinary light's own in
 * flags.penumbra.pointRadius; turning it back into an ordinary light puts it
 * back.
 */

/** Update data for a light becoming a spotlight or directional light. */
export function stashRadius(doc) {
  const unit = Number(doc?.parent?.grid?.distance) || 5;
  const kept = doc?.flags?.[MODULE_ID]?.pointRadius;
  return {
    "config.bright": unit, "config.dim": 2 * unit,
    ...(kept ? {} : { [`flags.${MODULE_ID}.pointRadius`]: { bright: Number(doc?.config?.bright) || 0, dim: Number(doc?.config?.dim) || 0 } })
  };
}

/** Update data for a light becoming ordinary again. */
export function restoreRadius(doc) {
  const kept = doc?.flags?.[MODULE_ID]?.pointRadius;
  if (!kept) return {};
  return { "config.bright": Number(kept.bright) || 0, "config.dim": Number(kept.dim) || 0, [`flags.${MODULE_ID}.pointRadius`]: null };
}
