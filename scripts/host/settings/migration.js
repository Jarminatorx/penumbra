// Copies the standalone modules' flags and settings under Penumbra's keys, once per world, and deletes nothing.
// Until it has run, every feature reads the old flags directly.
import { FLAGS } from "../../core/flag-schema.js";
import { defineFeature, isRunning } from "../lifecycle/feature.js";
import { flagData, flagField, readFlag } from "../scene/flags.js";
import { MODULE_ID, LEGACY_IDS } from "../../core/ids.js";
import { featureOn } from "./values.js";
import { reportError } from "../../core/report.js";

export const MIGRATION_VERSION = "2";

const WORLD_SETTINGS = {
  [`${LEGACY_IDS.softShadows}.lightSize`]: "softShadows.lightSize",
  [`${LEGACY_IDS.softShadows}.shadowStrength`]: "softShadows.shadowStrength"
};

const VOLUME_WORLD_SETTINGS = {
  [`${LEGACY_IDS.volumes}.daylight`]: "volumes.daylight",
  [`${LEGACY_IDS.volumes}.defaultOn`]: "volumes.defaultOn"
};

const CLIENT_SETTINGS = {
  [`${LEGACY_IDS.softShadows}.enabled`]: "softShadows.thisClient",
  [`${LEGACY_IDS.volumes}.enabled`]: "volumes.thisClient"
};

const clone = v => (v && typeof v === "object" ? JSON.parse(JSON.stringify(v)) : v);

// A flag already under the new key is left alone, and null counts as set: a light made ordinary again.
function planFlags(flags, map) {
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

export function planVolumes(scene) {
  const out = [];
  for (const l of scene.lights ?? []) {
    const u = toUpdate(planFlags(l.flags, VOLUME_MAP), l._id ?? l.id);
    if (u) out.push(u);
  }
  return out;
}

function toUpdate(changes, id) {
  if (!changes.length) return null;
  const u = id ? { _id: id } : {};
  for (const { path, value } of changes) u[path] = value;
  return u;
}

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

export function planActor(actor) {
  const changes = planFlags(actor.prototypeToken?.flags, TOKEN_MAP)
    .map(c => ({ ...c, path: `prototypeToken.${c.path}` }));
  return toUpdate(changes);
}

// The directional light that replaces a scene's enabled sun, and the mark on the scene that records it.
export function planDirectionalFromSun(flags, rect, unit = 5, id = null) {
  const cfg = readFlag({ flags }, FLAGS.sun) ?? flags?.[LEGACY_IDS.sun]?.sun ?? flags?.[LEGACY_IDS.sun]?.config;
  if (!cfg || !cfg.enabled || cfg.directionalId) return null;
  // A sun's angle points at it (0 = east); a directional light's rotation is the way its light travels (0 = south).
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

function planSettings(map, read) {
  const out = [];
  for (const [oldKey, newKey] of Object.entries(map)) {
    if (read(`${MODULE_ID}.${newKey}`).has) continue;
    const old = read(oldKey);
    if (old.has && old.value !== undefined) out.push({ key: newKey, value: old.value });
  }
  return out;
}

function parseStored(raw) {
  if (typeof raw !== "string") return raw;
  try { return JSON.parse(raw); } catch { return raw; }
}

function worldReader() {
  const storage = game.settings.storage?.get?.("world");
  return key => {
    const doc = storage?.getSetting?.(key) ?? storage?.find?.(s => s.key === key);
    if (!doc) return { has: false };
    return { has: true, value: parseStored(doc._source?.value ?? doc.value) };
  };
}

function clientReader() {
  return key => {
    const raw = localStorage.getItem(key);
    return raw === null ? { has: false } : { has: true, value: parseStored(raw) };
  };
}

async function applySettings(copies) {
  for (const { key, value } of copies) {
    try { await game.settings.set(MODULE_ID, key, value); }
    catch (err) { reportError(`migration | couldn't copy setting ${key}:`, err); }
  }
  return copies.length;
}

const CLIENT_MARKER = `${MODULE_ID}.clientMigration`;
const CLIENT_STAMP = `${MIGRATION_VERSION}+volumes`;

// Client settings live in each browser, so every browser copies its own.
export async function migrateClient() {
  if (localStorage.getItem(CLIENT_MARKER) === CLIENT_STAMP) return 0;
  const n = await applySettings(planSettings(CLIENT_SETTINGS, clientReader()));
  localStorage.setItem(CLIENT_MARKER, CLIENT_STAMP);
  return n;
}

// Volumetrics has its own record: it joined after worlds had already migrated.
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
    catch (err) { counts.errors++; reportError(`migration | volumetrics, scene ${scene.id} (${scene.name})`, err); }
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
      reportError(`migration | scene ${scene.id} (${scene.name})`, err);
    }
  }
  for (const actor of game.actors ?? []) {
    const u = planActor(actor);
    if (!u) continue;
    try { await actor.update(u); counts.actors++; }
    catch (err) { counts.errors++; reportError(`migration | actor ${actor.id} (${actor.name})`, err); }
  }
  if (done < 1) counts.settings = await applySettings(planSettings(WORLD_SETTINGS, worldReader()));

  // Only while Directional runs: switched on, it may still have failed to start.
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
      reportError(`migration | sun → directional, scene ${scene.id} (${scene.name})`, err);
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
  catch (err) { reportError(`migration | client settings`, err); }
  try { await migrateWorld({ directional: isRunning("directional") }); }
  catch (err) { reportError(`migration | world`, err); }
  try { await migrateVolumes(); }
  catch (err) { reportError(`migration | volumetrics`, err); }
}

export const feature = defineFeature({
  id: "migration",
  registerSettings,
  ready,
  api: { migrate: options => migrateWorld({ directional: isRunning("directional"), ...options, force: true }) }
});
