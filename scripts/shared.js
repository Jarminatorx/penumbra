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

/** How much lights add up (general.lightBlend, the settings window's unsaved value first): 0 core … 1 eased. */
export function lightBlend() {
  let v = 0;
  try { v = Number(previewedSetting("general.lightBlend")); } catch { /* not registered (tests) */ }
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

/**
 * A light's level (0.50.32), from its Brightness (Luminosity) v and Lighting Multiplier (general.brightnessAt = L):
 * how much light it gives, where 1 shows the map at its own colours and above 1 overexposes it (exposure.js).
 * Up to 0.5 as before: v^p, with 0.5 giving L (L 1: core's 2v). Above 0.5 one stop (×2) per 0.25 of Brightness:
 * L × 4^(2v − 1), so Brightness 1 gives 4 × L (Multiplier 0.5: 2, twice the map's colours; 0.25: the map itself).
 */
export function lightLevel(v) {
  let L = 1;
  try { L = Number(previewedSetting("general.brightnessAt")); } catch { /* not registered (tests) */ }
  if (!(L > 0)) L = 1;
  L = Math.min(1, L);
  v = Number(v);
  if (!Number.isFinite(v)) v = 0.5;
  v = Math.min(1, v);
  if (!(v > 0)) return 0;
  if (v <= 0.5) return L >= 1 ? 2 * v : Math.pow(v, Math.log(L) / Math.log(0.5));
  return L * Math.pow(4, 2 * v - 1);
}

/**
 * A light's brightness on the curve (0.50; 0.50.32 from lightLevel): the share of its light above the darkness it
 * shows, × this. Core gives min(1, 2v); this makes it min(1, lightLevel(v)). Never past 1 (what's past full is
 * Penumbra's overexposure, exposure.js).
 */
export function brightnessScale(v) {
  v = Number(v);
  if (!Number.isFinite(v)) v = 0.5;
  if (!(v > 0)) return 0;
  return Math.min(1, Math.max(0, Math.min(1, lightLevel(v)) / Math.min(1, 2 * Math.min(1, v))));
}

/**
 * How bright a light shows (0.50.2), 0–1: core's min(1, 2v) for Brightness v, on Penumbra's curve
 * (brightnessScale). Brightness 0 shows nothing; 0.5 shows the Brightness at 0.5 setting; 1 is full. (Wall Murals'
 * glass glow reads it through the API.)
 */
export function lightAppears(v) {
  v = Number(v);
  if (!Number.isFinite(v)) v = 0.5;
  if (!(v > 0)) return 0;
  return Math.min(1, Math.max(0, Math.min(1, 2 * v) * brightnessScale(v)));
}

/**
 * How much of an image filter (a gobo; Wall Murals' glass, through api.filterLevel) shows in a light's background
 * layer (0.50.13), 0–1. That layer draws the map itself under the light, so an image multiplied into it coloured the
 * map even at Brightness 0, with no light to filter. It follows how bright the light shows (lightAppears), full from
 * Brightness 0.5 up (so gobos look as before at 0.5 and above), fading to nothing at 0. The illumination and
 * coloration layers keep the full image: they already fade with Brightness.
 */
export function filterLevel(v) {
  const at = lightAppears(0.5);
  return at > 1e-3 ? Math.min(1, lightAppears(v) / at) : 1;
}

/** Is this shader the background layer of a light source? */
export function isBackgroundShader(src, shader) {
  const bg = src?.layers?.background;
  if (bg && (bg.shader === shader || bg.mesh?.shader === shader)) return true;
  if (bg && (bg.shader || bg.mesh?.shader)) return false;
  return /background/i.test(shader?.constructor?.name ?? "");
}

/** Write pnGoboCut into a source's layer shaders (or just `shaders`): the background's by its Brightness (1 − level), others 0. */
export function applyFilterLevel(src, shaders) {
  if (!src) return;
  const level = filterLevel(luminosityOf(src));
  const list = shaders ?? Object.values(src.layers ?? {}).map(l => l?.shader ?? l?.mesh?.shader);
  for (const sh of list) {
    const u = sh?.uniforms;
    if (!u || !("pnGoboCut" in u)) continue;
    // 0.50.31: the background layer never takes the gobo (it painted the image over the scene, other lights
    // included: dark parts of the image darkened them, its colours laid on top). The light's own layers carry it,
    // so a gobo is light: it blends with other lights (Lights add up, Lighting Multiplier) and its dark parts only
    // take away this light. `level` kept for readers (api.filterLevel).
    void level;
    u.pnGoboCut = isBackgroundShader(src, sh) ? 1 : 0;
  }
}

/*
 * Lights adding up (0.49). Core draws every light into the illumination layer brightest-wins (MAX). A light's
 * companion is drawn just before it: the light again, giving only its share above the darkness (× how much lights
 * add up, uniform `uniform`), blended dst + src × (1 − dst), so it adds what fits over what's there. The light
 * itself then draws as core does (MAX). A light alone looks as in core; over another, out = max(s, t + k·s·(1 − t))
 * (as shares of the room above the darkness): 0 core, 1 eased (two half lights: three quarters). Never darker.
 */
/**
 * Penumbra's own blend mode numbers, in one place (0.50.29: two features once picked the same number, and one
 * drew with the other's blend). exposureAdd uses the next number too.
 */
export const BLEND_IDS = Object.freeze({ companion: 7181, exposureAdd: 7182 });
const COMPANION_BLEND = BLEND_IDS.companion;
export function companionBlendMode(renderer) {
  const modes = renderer.state.blendModes;
  if (!modes[COMPANION_BLEND] || modes[COMPANION_BLEND]._pn !== "companion") {
    const gl = renderer.gl;
    modes[COMPANION_BLEND] = Object.assign([gl.ONE_MINUS_DST_COLOR, gl.ONE, gl.ZERO, gl.ONE], { _pn: "companion" });
    const pm = globalThis.PIXI?.utils?.premultiplyBlendMode;
    if (pm) { pm[0][COMPANION_BLEND] = COMPANION_BLEND; pm[1][COMPANION_BLEND] = COMPANION_BLEND; }
  }
  return COMPANION_BLEND;
}
let Companion = null;
/** A companion for a light's mesh (drawn through the mesh's own draw, with its uniform and blend swapped meanwhile). */
export function makeCompanion(target, uniform) {
  Companion ??= class extends (globalThis.PIXI?.Container ?? class {}) {
    render(renderer) {
      const t = this.target, k = lightBlend(), u = t?.shader?.uniforms;
      if (!(k > 0) || !t || t.destroyed || !t.visible || !t.renderable || !(t.worldAlpha > 0) || !u || !(this.uniform in u)) return;
      const was = u[this.uniform], blend = t.blendMode;
      renderer.batch.flush();
      try { u[this.uniform] = k; t.blendMode = companionBlendMode(renderer); t._render(renderer); renderer.batch.flush(); }
      finally { u[this.uniform] = was; t.blendMode = blend; }
    }
  };
  const c = new Companion();
  c.target = target; c.uniform = uniform; c.eventMode = "none"; c._pnCompanion = true;
  return c;
}
/** Put a companion just before its target in the target's container (same sort keys); out if `on` is false. */
export function placeCompanion(c, on = true) {
  const t = c?.target, box = t?.parent;
  if (!on || !box || t.destroyed) { c?.parent?.removeChild(c); return; }
  for (const k of ["zIndex", "sort", "elevation", "sortLayer"]) if (k in t && c[k] !== t[k]) { try { c[k] = t[k]; } catch { /* read-only */ } }
  const i = box.children.indexOf(t);
  if (box.children[i - 1] === c) return;
  if (c.parent) c.parent.removeChild(c);
  box.addChildAt(c, box.children.indexOf(t));
}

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
  // 0.36.0 (performance pass): finite strips 6/8/12/16/20 → 5/6/8/12/16; volumetrics a little cheaper from Quality 3
  // up, their soft part drawn every `every` frames; orbits stepped less often (orbitMs 500/250/100/50/16 → 500/300/150/100/50) and in bigger
  // steps at the top. Quality 5's largest mask 3072 → 2560.
  // 0.53.9 (re-tuned after 0.50–0.53): Bounce plans in 2–5 ms now, so it waits less everywhere (bounceMs 400/250/160/110/70
  // → 250/160/110/80/50); its reach grid is coarser below Quality 4 (reachCells, cells over the scene: its blend, and
  // its planning, scale with them); a view-following mask (directional lights) is redrawn on a zoom of 1.3× at
  // Quality 4–5, more slack below (zoomSlack: each redraw is a whole-scene mask).
  // 0.53.14: a sliding token's sight at most every sightMs (sight-pace.js): 30 a second at Quality 5 … 10 at Quality 1 (0.53.15: 6 was too slow, the user).
  // 0.53.16: fog of war stamp while tokens slide (fog-pace.js): 10 a second at Quality 5 (as Foundry) … 2 at Quality 1,
  // and its texture at most fogRes pixels on its longer side (Quality 5: Foundry's full 4096; Quality 1: 1024).
  1: { finiteSteps: 5, softMask: 768, maskTexel: 3, volumes: { resolution: 0.25, maxSamples: 4, octaves: 2, every: 3 }, bounceMs: 250, orbitBounceMs: 4000, orbitStep: 2, orbitMs: 500, motionMs: 100, reachCells: 16384, zoomSlack: 2, sightMs: 100, fogMs: 500, fogRes: 1024 },
  2: { finiteSteps: 6, softMask: 1024, maskTexel: 2, volumes: { resolution: 0.25, maxSamples: 6, octaves: 2, every: 2 }, bounceMs: 160, orbitBounceMs: 3000, orbitStep: 1, orbitMs: 300, motionMs: 66, reachCells: 24576, zoomSlack: 1.8, sightMs: 83, fogMs: 330, fogRes: 1536 },
  3: { finiteSteps: 8, softMask: 1536, maskTexel: 2, volumes: { resolution: 0.25, maxSamples: 6, octaves: 3, every: 2 }, bounceMs: 110, orbitBounceMs: 2000, orbitStep: 0.5, orbitMs: 150, motionMs: 50, reachCells: 32768, zoomSlack: 1.5, sightMs: 66, fogMs: 250, fogRes: 2048 },
  4: { finiteSteps: 12, softMask: 2048, maskTexel: 2, volumes: { resolution: 0.4, maxSamples: 8, octaves: 3, every: 2 }, bounceMs: 80, orbitBounceMs: 1500, orbitStep: 0.25, orbitMs: 100, motionMs: 33, reachCells: 65536, zoomSlack: 1.3, sightMs: 50, fogMs: 170, fogRes: 3072 },
  5: { finiteSteps: 16, softMask: 2560, maskTexel: 1, volumes: { resolution: 0.5, maxSamples: 12, octaves: 3, every: 2 }, bounceMs: 50, orbitBounceMs: 1000, orbitStep: 0.2, orbitMs: 50, motionMs: 16, reachCells: 65536, zoomSlack: 1.3, sightMs: 33, fogMs: 100, fogRes: 4096 }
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
const PREVIEW_PREFIXES = ["volumes.", "bounce.", "general.lightBlend", "general.brightnessAt"];   // 0.49.2: Lights add up too; 0.50: Brightness at 0.5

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
  // Lights adding up (0.49): 0 as core (only the brightest light at each point), 1 each light's own part added
  // over the others, eased (never past full). Drawing only: what tokens can see doesn't change.
  game.settings.register(MODULE_ID, "general.lightBlend", {
    name: "PENUMBRA.General.LightBlend.Name",
    hint: "PENUMBRA.General.LightBlend.Hint",
    scope: "world", config: true, type: Number, default: 1, range: { min: 0, max: 1, step: 0.05 },
    onChange: () => Hooks.callAll("penumbraLightBlend", lightBlend())
  });
  // A light's Brightness on a curve (0.50): how bright a light at Brightness 0.5 shows the map (1 = core: full);
  // Brightness 1 is always full. Lights start dimmer and have room to add up where they overlap.
  game.settings.register(MODULE_ID, "general.brightnessAt", {
    name: "PENUMBRA.General.BrightnessAt.Name",
    hint: "PENUMBRA.General.BrightnessAt.Hint",
    scope: "world", config: true, type: Number, default: 0.5, range: { min: 0.1, max: 1, step: 0.05 },
    onChange: () => Hooks.callAll("penumbraLightBlend", lightBlend())
  });
  // Live colour pickers (0.52.1, a setting since 0.52.3): every colour swatch in Foundry updates as you click.
  game.settings.register(MODULE_ID, "general.liveColors", {
    name: "PENUMBRA.General.LiveColors.Name",
    hint: "PENUMBRA.General.LiveColors.Hint",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: v => Hooks.callAll("penumbraLiveColors", !!v)
  });
  // 0.53.16: fog of war speed-ups (fog-pace.js). Off: Foundry's default behaviour.
  game.settings.register(MODULE_ID, "general.fogThrottle", {
    name: "PENUMBRA.General.FogThrottle.Name",
    hint: "PENUMBRA.General.FogThrottle.Hint",
    scope: "client", config: true, type: Boolean, default: true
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
 * Take a light's source away completely (0.53.5): destroyed and out of Foundry's active collections. Spot and
 * Directional swap a light's source class themselves (a darkness source, then a light again): only destroying it left
 * it in canvas.effects' collections, so a darkness source switched off stayed (a circle of darkness, vision greyed).
 */
export function dropLightSource(light) {
  const src = light?.lightSource;
  if (!src) return;
  const id = src.sourceId ?? light.sourceId;
  try { src.destroy(); } catch (err) { console.error(MODULE_ID, err); }
  for (const c of [canvas?.effects?.lightSources, canvas?.effects?.darknessSources]) {
    try { if (id && c?.get?.(id) === src) c.delete(id); } catch { /* not a map */ }
  }
  try { light.lightSource = undefined; } catch { /* read-only in this version */ }
}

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
export const softHooks = { finishShapes: null, wallBounds: null, maskOf: null, hardShapeOf: null, edgesMovedAt: null, onMaskDrawn: null, isSoft: null, bulbOf: null };

/** Pixels per scene distance unit (e.g. per foot); 20 (100 px per 5 ft) before a canvas exists. */
export function pxPerUnit() {
  const d = globalThis.canvas?.dimensions;
  if (!d) return 20;
  return d.distancePixels ?? ((d.size ?? 100) / (d.distance || 5));
}

/** A light's Brightness (core's Luminosity): from its source's data, else its document; 0.5 when neither says. */
export function luminosityOf(source) {
  const doc = source?.object?.document ?? source?.document;
  const v = source?.data?.luminosity ?? doc?.config?.luminosity ?? doc?.light?.luminosity ?? source?.config?.luminosity;
  return v ?? 0.5;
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
