/**
 * Penumbra: one-time migration from the standalone modules.
 *
 * Copies, without deleting anything:
 * - Scene flags  flags["penumbra-sun"].sun (or its older .config) → flags.penumbra.sun
 * - Ambient Light flags  flags["penumbra-soft-shadows"].shadows → flags.penumbra.shadows
 *                        flags["penumbra-spot"].spot            → flags.penumbra.spot
 * - Token flags (placed tokens and actors' prototype tokens)
 *                        flags["penumbra-soft-shadows"].shadows → flags.penumbra.shadows
 * - World settings  penumbra-soft-shadows.{defaultOn, lightSize, shadowStrength},
 *                   penumbra-sun.shadowShape  → penumbra.softShadows.* / penumbra.sun.*
 * - Client settings (each browser, once): soft shadows on/off and debug, spot
 *   visualize and debug, sun update step / interval and debug.
 * A value already present under the new key always wins (never overwritten).
 *
 * Data is migrated once per world by the active GM, then the world setting
 * "migration" records the version. Until then, every feature also reads the
 * old flags directly (shared.js readFlag), so nothing looks different meanwhile.
 *
 * The planning functions (planScene, planActor, planSettings) are pure: plain
 * objects in, plain update lists out (tested in Node, test/migration.test.mjs).
 */

import { MODULE_ID, LEGACY_IDS } from "./shared.js";

export const MIGRATION_VERSION = "1";

/** World settings: old full key → new key (under MODULE_ID). */
export const WORLD_SETTINGS = {
  [`${LEGACY_IDS.softShadows}.defaultOn`]: "softShadows.defaultOn",
  [`${LEGACY_IDS.softShadows}.lightSize`]: "softShadows.lightSize",
  [`${LEGACY_IDS.softShadows}.shadowStrength`]: "softShadows.shadowStrength",
  [`${LEGACY_IDS.sun}.shadowShape`]: "sun.shadowShape"
};

/** Client settings: old full key → new key (under MODULE_ID). */
export const CLIENT_SETTINGS = {
  [`${LEGACY_IDS.softShadows}.enabled`]: "softShadows.thisClient",
  [`${LEGACY_IDS.softShadows}.debug`]: "softShadows.debug",
  [`${LEGACY_IDS.spot}.visualize`]: "spot.visualize",
  [`${LEGACY_IDS.spot}.debug`]: "spot.debug",
  [`${LEGACY_IDS.sun}.updateStep`]: "sun.updateStep",
  [`${LEGACY_IDS.sun}.updateInterval`]: "sun.updateInterval",
  [`${LEGACY_IDS.sun}.debug`]: "sun.debug"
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
  for (const { key, from } of map) {
    if (flags[MODULE_ID]?.[key] !== undefined) continue;
    for (const [id, k] of from) {
      const v = flags[id]?.[k];
      if (v !== undefined && v !== null) { out.push({ path: `flags.${MODULE_ID}.${key}`, value: clone(v) }); break; }
    }
  }
  return out;
}

const SCENE_MAP = [{ key: "sun", from: [[LEGACY_IDS.sun, "sun"], [LEGACY_IDS.sun, "config"]] }];
const LIGHT_MAP = [
  { key: "shadows", from: [[LEGACY_IDS.softShadows, "shadows"]] },
  { key: "spot", from: [[LEGACY_IDS.spot, "spot"]] }
];
const TOKEN_MAP = [{ key: "shadows", from: [[LEGACY_IDS.softShadows, "shadows"]] }];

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
    let raw = null;
    try { raw = globalThis.localStorage?.getItem(key) ?? null; } catch { /* storage unavailable */ }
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

/** This browser's client settings, once. */
export async function migrateClient() {
  try { if (globalThis.localStorage?.getItem(CLIENT_MARKER) === MIGRATION_VERSION) return 0; } catch { return 0; }
  const n = await applySettings(planSettings(CLIENT_SETTINGS, clientReader()));
  try { globalThis.localStorage?.setItem(CLIENT_MARKER, MIGRATION_VERSION); } catch { /* not remembered */ }
  return n;
}

/**
 * The world's data and world settings. Runs for the active GM only, once
 * (unless `force`). Returns counts.
 */
export async function migrateWorld({ force = false } = {}) {
  const counts = { scenes: 0, lights: 0, tokens: 0, actors: 0, settings: 0, errors: 0 };
  if (!game.user.isGM) return counts;
  const isActiveGM = game.users?.activeGM ? game.users.activeGM.isSelf ?? game.users.activeGM.id === game.user.id : true;
  if (!isActiveGM) return counts;
  if (!force && game.settings.get(MODULE_ID, "migration") === MIGRATION_VERSION) return counts;

  for (const scene of game.scenes ?? []) {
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
  counts.settings = await applySettings(planSettings(WORLD_SETTINGS, worldReader()));

  if (!counts.errors) await game.settings.set(MODULE_ID, "migration", MIGRATION_VERSION);
  const moved = counts.scenes + counts.lights + counts.tokens + counts.actors + counts.settings;
  if (moved || counts.errors) {
    const msg = game.i18n.format(counts.errors ? "PENUMBRA.Migration.Errors" : "PENUMBRA.Migration.Done", counts);
    (counts.errors ? ui.notifications?.warn : ui.notifications?.info)?.call(ui.notifications, msg);
  }
  console.log(`${MODULE_ID} | migration | ${JSON.stringify(counts)}`);
  return counts;
}
