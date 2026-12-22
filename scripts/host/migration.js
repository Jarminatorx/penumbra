/**
 * Penumbra: one-time migration from the standalone modules.
 *
 * Copies, without deleting anything:
 * - Scene flags  flags["penumbra-sun"].sun (or its older .config) → flags.penumbra.sun
 * - Ambient Light flags  flags["penumbra-soft-shadows"].shadows → flags.penumbra.shadows
 *                        flags["penumbra-spot"].spot            → flags.penumbra.spot
 * - Token flags (placed tokens and actors' prototype tokens)
 *                        flags["penumbra-soft-shadows"].shadows → flags.penumbra.shadows
 * - World settings  penumbra-soft-shadows.{defaultOn, lightSize, shadowStrength}
 *                   → penumbra.softShadows.*
 * - Client settings (each browser, once): soft shadows on/off and debug, spot
 *   visualize and debug, sun update step / interval and debug (→ directional.*,
 *   from the standalone module or Penumbra 0.1.0's sun.* keys).
 * A value already present under the new key always wins (never overwritten).
 *
 * Version 2: the Sun became directional lights. Each scene whose sun was
 * enabled gets a directional Ambient Light with the same direction, orbit,
 * colour and luminosity (scene centre, altitude 45°); the scene's sun flags
 * are kept and marked with the new light's id, so it's done once.
 *
 * Volumetrics (merged in 0.4.0, its own step, recorded in the world setting
 * "migrationVolumes" so it runs whatever version the world is at):
 * flags["penumbra-volumes"].volume → flags.penumbra.volumes on Ambient Lights;
 * world settings penumbra-volumes.{daylight, defaultOn} → penumbra.volumes.*;
 * client settings enabled (→ volumes.thisClient), strength, quality, debug.
 *
 * Data is migrated once per world by the active GM, then the world setting
 * "migration" records the version. Until then, every feature also reads the
 * old flags directly (host/flags.js readFlag), so nothing looks different meanwhile.
 *
 * The planning functions (planScene, planActor, planSettings) are pure: plain
 * objects in, plain update lists out (tested in Node, test/unit/migration.test.js).
 */

import { FLAGS } from "../core/flag-schema.js";
import { defineFeature } from "./feature.js";
import { flagData, flagField, readFlag } from "./flags.js";
import { running } from "./settings.js";
import { MODULE_ID, LEGACY_IDS } from "../core/ids.js";
import { featureOn } from "./settings.js";

export const MIGRATION_VERSION = "2";

/** World settings: old full key → new key (under MODULE_ID). */
export const WORLD_SETTINGS = {
  [`${LEGACY_IDS.softShadows}.lightSize`]: "softShadows.lightSize",
  [`${LEGACY_IDS.softShadows}.shadowStrength`]: "softShadows.shadowStrength"
};

/** Volumetrics' world settings (its own step, see migrateVolumes). */
export const VOLUME_WORLD_SETTINGS = {
  [`${LEGACY_IDS.volumes}.daylight`]: "volumes.daylight",
  [`${LEGACY_IDS.volumes}.defaultOn`]: "volumes.defaultOn"
};

/** Client settings: old full key → new key (under MODULE_ID). */
export const CLIENT_SETTINGS = {
  [`${LEGACY_IDS.softShadows}.enabled`]: "softShadows.thisClient",
  [`${LEGACY_IDS.spot}.visualize`]: "spot.visualize",
  [`${LEGACY_IDS.volumes}.enabled`]: "volumes.thisClient"
};

const clone = v => (v && typeof v === "object" ? JSON.parse(JSON.stringify(v)) : v);

/**
 * Flag copies for one document's flags: [{ path, value }], path relative to
 * the document (e.g. "flags.penumbra.shadows"). Only where the old flag exists
 * and the new one doesn't (null counts as set: a light made ordinary again).
 * @param {object} flags
 * @param {{key:string, from:[string, string][]}[]} map  new key ← first present [legacyId, legacyKey]
 */
export function planFlags(flags, map) {
  const out = [];
  if (!flags) return out;
  for (const entry of map) {
    if (readFlag({ flags }, entry, { legacy: false }) !== undefined) continue;
    const { from } = entry;
    for (const [id, k] of from) {
      const v = flags[id]?.[k];
      if (v !== undefined && v !== null) { out.push({ path: flagField(entry), value: clone(v) }); break; }
    }
  }
  return out;
}

const SCENE_MAP = [{ key: FLAGS.sun.key, from: [[LEGACY_IDS.sun, "sun"], [LEGACY_IDS.sun, "config"]] }];
const copyOf = flag => ({ key: flag.key, from: [[flag.legacy.id, flag.legacy.key]] });
const LIGHT_MAP = [copyOf(FLAGS.shadows), copyOf(FLAGS.spot)];
const TOKEN_MAP = [copyOf(FLAGS.shadows)];
const VOLUME_MAP = [copyOf(FLAGS.volumes)];

/** Volumetrics' light flag copies for one scene: update objects (with _id). Pure. */
export function planVolumes(scene) {
  const out = [];
  for (const l of scene.lights ?? []) {
    const u = toUpdate(planFlags(l.flags, VOLUME_MAP), l._id ?? l.id);
    if (u) out.push(u);
  }
  return out;
}

/** Turn [{path, value}] into one update object, optionally with an _id. */
function toUpdate(changes, id) {
  if (!changes.length) return null;
  const u = id ? { _id: id } : {};
  for (const { path, value } of changes) u[path] = value;
  return u;
}

/**
 * What to write for one scene.
 * @param {{id?:string, flags?:object, lights?:Iterable<object>, tokens?:Iterable<object>}} scene
 *   lights / tokens: objects with `_id` or `id`, and `flags`.
 * @returns {{scene: object|null, lights: object[], tokens: object[]}}
 */
export function planScene(scene) {
  const idOf = d => d._id ?? d.id;
  const lights = [], tokens = [];
  for (const l of scene.lights ?? []) {
    const u = toUpdate(planFlags(l.flags, LIGHT_MAP), idOf(l));
    if (u) lights.push(u);
  }
  for (const t of scene.tokens ?? []) {
    const u = toUpdate(planFlags(t.flags, TOKEN_MAP), idOf(t));
    if (u) tokens.push(u);
  }
  return { scene: toUpdate(planFlags(scene.flags, SCENE_MAP)), lights, tokens };
}

/** What to write for one actor's prototype token: an update object or null. */
export function planActor(actor) {
  const changes = planFlags(actor.prototypeToken?.flags, TOKEN_MAP)
    .map(c => ({ ...c, path: `prototypeToken.${c.path}` }));
  return toUpdate(changes);
}

/**
 * Version 2: the directional light replacing a scene's sun, or null (no sun,
 * not enabled, or already done). Pure.
 * @param {object} flags  the scene's flags
 * @param {{x:number, y:number, width:number, height:number}} rect  the scene rectangle
 * @param {number} unit  grid distance (for the light's placeholder radius)
 * @returns {null | {light: object, mark: object}}  light: AmbientLight data;
 *   mark: the scene update recording it (flags.penumbra.sun with directionalId)
 */
export function planDirectionalFromSun(flags, rect, unit = 5, id = null) {
  const cfg = readFlag({ flags }, FLAGS.sun) ?? flags?.[LEGACY_IDS.sun]?.sun ?? flags?.[LEGACY_IDS.sun]?.config;
  if (!cfg || !cfg.enabled || cfg.directionalId) return null;
  // The sun's angle pointed towards it (0 = east); a directional light's
  // rotation is the way its light travels (0 = south): rotation = angle - 270.
  const angle = Number(cfg.angle) || 0;
  const rotation = (((angle - 270) % 360) + 360) % 360;
  const { defaults } = FLAGS.directional;
  const orbit = cfg.mode === "realtime" ? "realtime" : cfg.mode === "worldtime" ? "worldtime" : "off";
  const light = {
    ...(id ? { _id: id } : {}),
    name: "Directional light (from Sun)",
    x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2),
    rotation, walls: true, vision: false,
    config: { bright: unit, dim: 2 * unit, color: cfg.color ?? "#fff1d0", alpha: cfg.colorAlpha ?? 0.15, luminosity: cfg.luminosity ?? 0.5 },
    flags: flagData({ [FLAGS.directional.key]: {
      altitude: defaults.altitude, orbit, speed: Number(cfg.speed) || defaults.speed, dayLength: Number(cfg.dayLength) || defaults.dayLength,
      epoch: Number(cfg.epoch) || 0, worldEpoch: Number(cfg.worldEpoch) || 0
    } })
  };
  return { light, mark: { [flagField(FLAGS.sun)]: { ...clone(cfg), directionalId: id } } };
}

/**
 * Setting copies: [{ key (new, under MODULE_ID), value }].
 * @param {Record<string,string>} map  old full key → new key
 * @param {(fullKey:string) => {has:boolean, value?:any}} read  stored value of a full key
 */
export function planSettings(map, read) {
  const out = [];
  for (const [oldKey, newKey] of Object.entries(map)) {
    if (read(`${MODULE_ID}.${newKey}`).has) continue;
    const old = read(oldKey);
    if (old.has && old.value !== undefined) out.push({ key: newKey, value: old.value });
  }
  return out;
}

/** A stored setting's raw value, parsed from JSON when it is a JSON string. */
function parseStored(raw) {
  if (typeof raw !== "string") return raw;
  try { return JSON.parse(raw); } catch { return raw; }
}

/** Reader for world settings (the Setting documents in game.settings.storage). */
function worldReader() {
  const storage = game.settings.storage?.get?.("world");
  return key => {
    const doc = storage?.getSetting?.(key) ?? storage?.find?.(s => s.key === key);
    if (!doc) return { has: false };
    return { has: true, value: parseStored(doc._source?.value ?? doc.value) };
  };
}

/** Reader for client settings (localStorage). */
function clientReader() {
  return key => {
    const raw = localStorage.getItem(key);
    return raw === null ? { has: false } : { has: true, value: parseStored(raw) };
  };
}

async function applySettings(copies) {
  for (const { key, value } of copies) {
    try { await game.settings.set(MODULE_ID, key, value); }
    catch (err) { console.warn(`${MODULE_ID} | migration | couldn't copy setting ${key}:`, err); }
  }
  return copies.length;
}

const CLIENT_MARKER = `${MODULE_ID}.clientMigration`;
/** What this browser's client settings were last migrated for (re-runs when it changes; set keys are left alone). */
const CLIENT_STAMP = `${MIGRATION_VERSION}+volumes`;

/** This browser's client settings, once. */
export async function migrateClient() {
  if (localStorage.getItem(CLIENT_MARKER) === CLIENT_STAMP) return 0;
  const n = await applySettings(planSettings(CLIENT_SETTINGS, clientReader()));
  localStorage.setItem(CLIENT_MARKER, CLIENT_STAMP);
  return n;
}

/**
 * Volumetrics' flags and world settings, once per world (active GM), whatever
 * the main migration's version (it was merged later). Returns counts.
 */
export async function migrateVolumes({ force = false } = {}) {
  const counts = { lights: 0, settings: 0, errors: 0 };
  if (!game.user.isGM) return counts;
  const isActiveGM = game.users?.activeGM ? game.users.activeGM.isSelf ?? game.users.activeGM.id === game.user.id : true;
  if (!isActiveGM) return counts;
  if (!force && game.settings.get(MODULE_ID, "migrationVolumes")) return counts;
  for (const scene of game.scenes ?? []) {
    const updates = planVolumes({ lights: scene.lights });
    if (!updates.length) continue;
    try { await scene.updateEmbeddedDocuments("AmbientLight", updates); counts.lights += updates.length; }
    catch (err) { counts.errors++; console.error(`${MODULE_ID} | migration | volumetrics, scene ${scene.id} (${scene.name})`, err); }
  }
  counts.settings = await applySettings(planSettings(VOLUME_WORLD_SETTINGS, worldReader()));
  if (!counts.errors) await game.settings.set(MODULE_ID, "migrationVolumes", "1");
  if (counts.lights || counts.settings || counts.errors) {
    const msg = game.i18n.format(counts.errors ? "PENUMBRA.Migration.VolumesErrors" : "PENUMBRA.Migration.VolumesDone", counts);
    (counts.errors ? ui.notifications?.warn : ui.notifications?.info)?.call(ui.notifications, msg);
  }
  console.log(`${MODULE_ID} | migration | volumetrics ${JSON.stringify(counts)}`);
  return counts;
}

/**
 * The world's data and world settings. Runs for the active GM only, once
 * (unless `force`). Returns counts.
 */
export async function migrateWorld({ force = false, directional = featureOn("directional") } = {}) {
  const counts = { scenes: 0, lights: 0, tokens: 0, actors: 0, settings: 0, errors: 0 };
  if (!game.user.isGM) return counts;
  const isActiveGM = game.users?.activeGM ? game.users.activeGM.isSelf ?? game.users.activeGM.id === game.user.id : true;
  if (!isActiveGM) return counts;
  const done = force ? 0 : Number(game.settings.get(MODULE_ID, "migration")) || 0;
  if (done >= Number(MIGRATION_VERSION)) return counts;
  counts.directional = 0;

  if (done < 1) for (const scene of game.scenes ?? []) {
    const plan = planScene({ flags: scene.flags, lights: scene.lights, tokens: scene.tokens });
    try {
      if (plan.scene) { await scene.update(plan.scene); counts.scenes++; }
      if (plan.lights.length) { await scene.updateEmbeddedDocuments("AmbientLight", plan.lights); counts.lights += plan.lights.length; }
      if (plan.tokens.length) { await scene.updateEmbeddedDocuments("Token", plan.tokens); counts.tokens += plan.tokens.length; }
    } catch (err) {
      counts.errors++;
      console.error(`${MODULE_ID} | migration | scene ${scene.id} (${scene.name})`, err);
    }
  }
  for (const actor of game.actors ?? []) {
    const u = planActor(actor);
    if (!u) continue;
    try { await actor.update(u); counts.actors++; }
    catch (err) { counts.errors++; console.error(`${MODULE_ID} | migration | actor ${actor.id} (${actor.name})`, err); }
  }
  if (done < 1) counts.settings = await applySettings(planSettings(WORLD_SETTINGS, worldReader()));

  // Version 2: suns → directional lights (only with the Directional feature on).
  // Only when the Directional feature is running (not just switched on: it may have failed to start).
  let v2 = !!directional;
  if (v2) for (const scene of game.scenes ?? []) {
    const rect = scene.dimensions?.sceneRect ?? { x: 0, y: 0, width: scene.width ?? 0, height: scene.height ?? 0 };
    const id = globalThis.foundry?.utils?.randomID?.() ?? null;
    const plan = planDirectionalFromSun(scene.flags, rect, Number(scene.grid?.distance) || 5, id);
    if (!plan) continue;
    try {
      await scene.createEmbeddedDocuments("AmbientLight", [plan.light], { keepId: true });
      await scene.update(plan.mark);
      counts.directional++;
    } catch (err) {
      counts.errors++;
      console.error(`${MODULE_ID} | migration | sun → directional, scene ${scene.id} (${scene.name})`, err);
    }
  }

  const reached = counts.errors ? done : v2 ? Number(MIGRATION_VERSION) : Math.max(done, 1);
  if (reached > done) await game.settings.set(MODULE_ID, "migration", String(reached));
  const moved = counts.scenes + counts.lights + counts.tokens + counts.actors + counts.settings + counts.directional;
  if (moved || counts.errors) {
    const msg = game.i18n.format(counts.errors ? "PENUMBRA.Migration.Errors" : "PENUMBRA.Migration.Done", counts);
    (counts.errors ? ui.notifications?.warn : ui.notifications?.info)?.call(ui.notifications, msg);
  }
  console.log(`${MODULE_ID} | migration | ${JSON.stringify(counts)}`);
  return counts;
}

function registerSettings() {
  game.settings.register(MODULE_ID, "migration", { scope: "world", config: false, type: String, default: "" });
  game.settings.register(MODULE_ID, "migrationVolumes", { scope: "world", config: false, type: String, default: "" });
}

// Each migration reports its own failure, so one that fails leaves the next to run.
async function ready() {
  // The standalone modules patch the same classes: running both doubles everything.
  const still = Object.values(LEGACY_IDS).filter(id => game.modules.get(id)?.active);
  if (still.length && game.user.isGM) {
    ui.notifications.warn(game.i18n.format("PENUMBRA.Migration.StillActive", { modules: still.join(", ") }), { permanent: true });
  }
  try { await migrateClient(); }
  catch (err) { console.error(`${MODULE_ID} | migration | client settings`, err); }
  try { await migrateWorld({ directional: running.has("directional") }); }
  catch (err) { console.error(`${MODULE_ID} | migration | world`, err); }
  try { await migrateVolumes(); }
  catch (err) { console.error(`${MODULE_ID} | migration | volumetrics`, err); }
}

export const feature = defineFeature({
  id: "migration",
  registerSettings,
  ready,
  api: { migrate: options => migrateWorld({ directional: running.has("directional"), ...options, force: true }) }
});
