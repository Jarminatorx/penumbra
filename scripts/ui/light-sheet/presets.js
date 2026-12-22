import { errorOnce, reportError } from "../../core/report.js";
import { lightType } from "../../host/scene/lights.js";
import { FLAGS, hundredths } from "../../core/flag-schema.js";
import { clearFlag, flagField, flagPrefix, ownFlags } from "../../host/scene/flags.js";
import { exampleUuid } from "./macros.js";

// User presets live in the Data folder, outside the module: they survive module updates and every world shares them.
const DIR = "penumbra-presets";
const FILE = "presets.json";

// Built-ins start from Foundry's defaults, so nothing of the light's old look remains.
export const BASE_CONFIG = {
  alpha: 0.5, angle: 360, bright: 0, color: null, coloration: 1, dim: 0, attenuation: 0.5, luminosity: 0.5,
  saturation: 0, contrast: 0, shadows: 0, animation: { type: null, speed: 5, intensity: 5, reverse: false },
  darkness: { min: 0, max: 1 }, negative: false, priority: 0
};

const vol = (o = {}) => ({
  enabled: true, useDefaults: false, brightness: 1, falloff: "quadratic", distance: null, sourceBlur: 0.5, sourceGlow: 0.5, fan: 2,
  rays: { brightness: 0, density: 0.5, scale: 1, drift: 1, tint: null },
  motes: { brightness: 0, density: 0.5, scale: 1, drift: 1, tint: null },
  mist: { brightness: 0, density: 0.5, scale: 1, drift: 1, tint: null },
  ...o
});

// Radii (dim, bright) are in grid squares when grid is true; presetConfig scales them to scene units.
export const BUILTINS = [
  { id: "candle", name: "Candle", kind: "point", grid: true,
    config: { color: "#ffb04a", alpha: 0.4, dim: 2, bright: 0.5, attenuation: 0.7, animation: { type: "flame", speed: 3, intensity: 3, reverse: false } },
    flags: { shadows: { bulb: 0.2 }, volumes: null, bounce: null } },
  { id: "torch", name: "Torch", kind: "point", grid: true,
    config: { color: "#ff9b3d", alpha: 0.45, dim: 8, bright: 4, animation: { type: "torch", speed: 4, intensity: 4, reverse: false } },
    flags: { shadows: { bulb: 0.5 }, volumes: vol({ motes: { brightness: 0.5, density: 0.4, scale: 0.8, drift: 2, tint: null }, mist: { brightness: 0.3, density: 0.4, scale: 1.5, drift: 1, tint: null } }), bounce: null } },
  { id: "campfire", name: "Campfire", kind: "point", grid: true,
    config: { color: "#ff8a2a", alpha: 0.5, dim: 6, bright: 3, animation: { type: "flame", speed: 3, intensity: 5, reverse: false } },
    flags: { shadows: { bulb: 1.2 }, volumes: vol({ sourceGlow: 1, motes: { brightness: 1.2, density: 0.6, scale: 0.7, drift: 3, tint: "#ffb060" }, mist: { brightness: 0.6, density: 0.5, scale: 2, drift: 1.5, tint: null } }), bounce: null } },
  { id: "magic", name: "Magic glow", kind: "point", grid: true, macro: "Penumbra: Breathe",
    config: { color: "#9a6bff", alpha: 0.6, dim: 4, bright: 1.5, luminosity: 0.6, animation: { type: null, speed: 5, intensity: 5, reverse: false } },
    flags: { motion: { breathe: { period: 3, depth: 0.5 } }, shadows: { bulb: 0.6 }, volumes: vol({ falloff: "smooth", mist: { brightness: 1.2, density: 0.7, scale: 1, drift: 1.5, tint: "#b48cff" }, motes: { brightness: 0.8, density: 0.5, scale: 0.6, drift: 2, tint: "#e0d0ff" } }), bounce: null } },
  { id: "siren", name: "Siren", kind: "spot", grid: true, macro: "Penumbra: Siren sweep",
    config: { color: "#ff2020", alpha: 0.7, animation: { type: null, speed: 5, intensity: 5, reverse: false } },
    flags: { spot: { cone: 35, penumbra: 8, dropoff: 2, falloff: 0.5, pool: "bright", sweep: { speed: 180 } }, shadows: { bulb: 0.4 }, volumes: vol({ rays: { brightness: 1.5, density: 0.5, scale: 1, drift: 1, tint: null } }), bounce: null } },
  { id: "disco", name: "Disco ball", kind: "point", grid: true, macro: "Penumbra: Gobo spin",
    config: { color: "#ffffff", alpha: 0.6, dim: 8, bright: 3, animation: { type: null, speed: 5, intensity: 5, reverse: false } },
    flags: { gobo: { image: "dots", projection: "omni", copies: 3, spin: 20, blur: 0.1, gain: 1.8, strength: 1 }, shadows: { bulb: 0.3 }, volumes: vol({ rays: { brightness: 1.2, density: 1, scale: 0.6, drift: 3, tint: null }, motes: { brightness: 1.5, density: 0.8, scale: 0.8, drift: 2, tint: null } }), bounce: null } },
  { id: "church", name: "Church light", kind: "directional",
    config: { color: "#fff1d6", alpha: 0.5, animation: { type: null, speed: 5, intensity: 5, reverse: false } },
    flags: { directional: { altitude: 55, orbit: "off" }, gobo: { image: "stained", path: "", scale: 6, strength: 1 }, shadows: { size: 1.5 }, volumes: vol({ rays: { brightness: 2, density: 0.6, scale: 1, drift: 0.5, tint: null }, motes: { brightness: 1, density: 0.5, scale: 1, drift: 0.5, tint: null }, mist: { brightness: 0.4, density: 0.4, scale: 3, drift: 0.5, tint: null } }), bounce: { mode: "on" } } },
  { id: "lantern", name: "Stained lantern", kind: "point", grid: true, macro: "Penumbra: Gobo spin",
    config: { color: "#ffd9a0", alpha: 0.5, dim: 6, bright: 2, animation: { type: "torch", speed: 2, intensity: 2, reverse: false } },
    flags: { gobo: { image: "stained", projection: "omni", copies: 6, blur: 0.15, gain: 1.6, strength: 0.9 }, shadows: { bulb: 0.4 }, volumes: vol({ mist: { brightness: 0.5, density: 0.5, scale: 1.5, drift: 1, tint: null } }), bounce: null } },
  { id: "canopy", name: "Forest canopy", kind: "directional", macro: "Penumbra: Gobo drift",
    config: { color: "#fff6dc", alpha: 0.5, animation: { type: null, speed: 5, intensity: 5, reverse: false } },
    flags: { directional: { altitude: 65, orbit: "off" }, gobo: { image: "leaves", scale: 8, drift: 0.15, driftAngle: 30, blur: 0.3, strength: 0.9 }, shadows: { size: 1 }, volumes: vol({ rays: { brightness: 1.2, density: 0.5, scale: 1, drift: 0.5, tint: null }, motes: { brightness: 0.6, density: 0.4, scale: 1, drift: 0.5, tint: null } }), bounce: { mode: "on" } } },
  // Murky green light low over water: thick tinted mist, a few drifting wisps, a slow breath.
  { id: "swamp", name: "Swamp glow", kind: "directional", macro: "Penumbra: Breathe",
    config: { color: "#9ad85a", alpha: 0.45, luminosity: 0.45, saturation: 0.2, animation: { type: null, speed: 5, intensity: 5, reverse: false } },
    flags: { directional: { altitude: 30, orbit: "off" }, motion: { breathe: { period: 7, depth: 0.25 } }, gobo: { image: "leaves", scale: 10, drift: 0.05, driftAngle: 200, blur: 0.5, strength: 0.6 }, shadows: { size: 3 },
      volumes: vol({ falloff: "smooth", mist: { brightness: 1.1, density: 0.8, scale: 3, drift: 0.4, tint: "#6f9e48" }, motes: { brightness: 0.9, density: 0.25, scale: 1.2, drift: 0.6, tint: "#d8ff8a" }, rays: { brightness: 0.4, density: 0.4, scale: 1.5, drift: 0.3, tint: null } }), bounce: { mode: "on" } } },
  // An off-screen lava field: low red-orange light, very soft shadows, a slow pulse, embers in the air.
  { id: "lava", name: "Lava field", kind: "directional", macro: "Penumbra: Breathe",
    config: { color: "#ff5a1e", alpha: 0.65, luminosity: 0.6, saturation: 0.3, animation: { type: null, speed: 5, intensity: 5, reverse: false } },
    flags: { directional: { altitude: 12, orbit: "off" }, motion: { breathe: { period: 4, depth: 0.35 } }, shadows: { size: 6 },
      volumes: vol({ mist: { brightness: 0.7, density: 0.5, scale: 2.5, drift: 1.2, tint: "#ff7a30" }, motes: { brightness: 1.4, density: 0.5, scale: 0.6, drift: 3, tint: "#ffb050" } }), bounce: { mode: "on" } } }
];

const clone = o => (o === undefined ? undefined : JSON.parse(JSON.stringify(o ?? null)));
const without = (o, keys) => { if (!o || typeof o !== "object") return o ?? null; const out = { ...o }; for (const k of keys) delete out[k]; return out; };
// Penumbra's per-light flags a preset carries, besides spot and directional.
const FEATURE_FLAGS = [FLAGS.shadows, FLAGS.volumes, FLAGS.bounce, FLAGS.macro, FLAGS.gobo, FLAGS.motion];
const SPOT_LINK_KEYS = ["role", "targetId"];
const DIRECTIONAL_CLOCKS = ["epoch", "worldEpoch"];

// The API takes a document or its plain data.
const sourceOf = doc => (typeof doc.toObject === "function" ? doc.toObject() : clone(doc._source ?? doc));

function capturedSpot(own) {
  const spot = without(clone(own[FLAGS.spot.key]), SPOT_LINK_KEYS);
  if (spot?.sweep) spot.sweep = without(spot.sweep, ["epoch"]);
  return spot;
}

function capturedFeatures(own) {
  const flags = {};
  for (const { key } of FEATURE_FLAGS) flags[key] = clone(own[key] ?? null);
  if (flags.motion) for (const [k, v] of Object.entries(flags.motion)) flags.motion[k] = v ? without(v, ["epoch"]) : null;
  return flags;
}

// A preset holds everything but the light's position, name and a spotlight's target.
export function capture(doc, name) {
  const src = sourceOf(doc);
  const flagged = lightType(doc);
  const own = ownFlags(src);
  const flags = capturedFeatures(own);
  if (flagged === "spot") flags.spot = capturedSpot(own);
  if (flagged === "directional") flags.directional = without(clone(own[FLAGS.directional.key]), DIRECTIONAL_CLOCKS);
  return { name, kind: flagged === "target" ? "point" : flagged, config: clone(src.config ?? {}), walls: src.walls, vision: src.vision, flags };
}

const isPlain = o => !!o && typeof o === "object" && !Array.isArray(o);

// Deep merge of plain objects; b wins.
function merge(a, b) {
  if (!isPlain(b)) return b === undefined ? a : b;
  const out = isPlain(a) ? { ...a } : {};
  for (const [k, v] of Object.entries(b)) out[k] = isPlain(v) ? merge(out[k], v) : v;
  return out;
}

const sceneDistance = () => canvas?.dimensions?.distance ?? 5;

function lacksAnimation(cfg) {
  const type = cfg.animation?.type;
  return !!type && !(type in CONFIG.Canvas.lightAnimations);
}

function presetConfig(preset, gridDistance = sceneDistance()) {
  const cfg = merge(clone(BASE_CONFIG), clone(preset.config ?? {}));
  if (preset.grid) for (const k of ["dim", "bright"]) cfg[k] = hundredths((Number(cfg[k]) || 0) * gridDistance);
  // An animation type this world lacks falls back to none.
  if (lacksAnimation(cfg)) cfg.animation.type = null;
  return cfg;
}

// An imported preset may carry no flags.
const presetFlags = preset => preset.flags ?? {};

async function convertTo(doc, preset, { convert, available = () => true }) {
  const want = preset.kind ?? "point";
  const otherTypeOffered = want !== lightType(doc) && available(want);
  if (otherTypeOffered && convert) await convert(doc, want);
}

async function clearFeatures(doc) {
  const own = ownFlags(doc);
  for (const flag of FEATURE_FLAGS) if (own[flag.key] !== undefined) await clearFlag(doc, flag);
}

function baseUpdate(preset) {
  const update = { config: presetConfig(preset), [flagField(FLAGS.preset)]: preset.name };
  for (const k of ["walls", "vision"]) if (typeof preset[k] === "boolean") update[k] = preset[k];
  const flags = presetFlags(preset);
  for (const flag of FEATURE_FLAGS) if (flags[flag.key]) update[flagField(flag)] = clone(flags[flag.key]);
  return update;
}

// A built-in's example macro fills the Macro slot; it switches the moving part on and off.
async function addExampleMacro(update, preset) {
  if (!preset.macro) return;
  try { const uuid = await exampleUuid(preset.macro); if (uuid) update[flagField(FLAGS.macro)] = uuid; }
  catch (err) { reportError(`presets | example macro ${preset.macro}`, err); }
}

function startMotion(update) {
  const motion = update[flagField(FLAGS.motion)];
  if (!motion) return;
  for (const v of Object.values(motion)) if (isPlain(v)) v.epoch = Date.now();
}

function addSpot(update, preset) {
  const spot = without(clone(presetFlags(preset).spot ?? {}), SPOT_LINK_KEYS);
  spot.sweep = spot.sweep?.speed ? { speed: Number(spot.sweep.speed), epoch: Date.now() } : null;
  for (const [k, v] of Object.entries(spot)) update[flagField(FLAGS.spot, k)] = v;
}

function addDirectional(update, preset) {
  const directional = presetFlags(preset).directional;
  if (!directional) return;
  for (const [k, v] of Object.entries(without(clone(directional), DIRECTIONAL_CLOCKS))) update[flagField(FLAGS.directional, k)] = v;
  update[flagField(FLAGS.directional, "epoch")] = Date.now();
  update[flagField(FLAGS.directional, "worldEpoch")] = game.time.worldTime;
}

function addTypeFlags(update, preset, flagged) {
  // Spotlights and directional lights size themselves, so the preset's radius is dropped.
  if (flagged !== "point") { delete update.config.dim; delete update.config.bright; }
  if (flagged === "spot") addSpot(update, preset);
  if (flagged === "directional") addDirectional(update, preset);
}

// The type converts first, which may create or remove a spotlight target; feature flags are replaced whole.
export async function applyPreset(doc, preset, opts = {}) {
  await convertTo(doc, preset, opts);
  await clearFeatures(doc);
  const update = baseUpdate(preset);
  await addExampleMacro(update, preset);
  startMotion(update);
  addTypeFlags(update, preset, lightType(doc));
  await doc.update(update);
}

const FIELD_FLAGS = [FLAGS.shadows, FLAGS.volumes, FLAGS.bounce, FLAGS.spot, FLAGS.directional, FLAGS.gobo].map(flag => flag.key);
const SPOT_LINK_AND_MOTION_KEYS = [...SPOT_LINK_KEYS, "follow", "sweep"];

// What belongs to one light alone: a spotlight's target, follow and sweep, a directional light's clocks.
function lightsOwn([flag, key]) {
  if (flag === FLAGS.spot.key) return SPOT_LINK_AND_MOTION_KEYS.includes(key);
  return flag === FLAGS.directional.key && key !== undefined && /epoch/i.test(key);
}

const isLightSwitch = field => field === "walls" || field === "vision";

// "config.dim" → ["config", "dim"]; "flags.penumbra.spot.cone" → ["flags", "spot", "cone"]; null for what a preset never holds.
export function presetPath(field) {
  if (field.startsWith("config.")) return field.split(".");
  if (isLightSwitch(field)) return [field];
  const pre = flagPrefix();
  if (!field.startsWith(pre)) return null;
  const rest = field.slice(pre.length).split(".");
  if (!FIELD_FLAGS.includes(rest[0])) return null;
  return lightsOwn(rest) ? null : ["flags", ...rest];
}
const dig = (o, path) => path.reduce((a, k) => (a == null ? undefined : a[k]), o);

// The preset's value for a sheet field as the light would get it; undefined when the preset leaves it unset.
export function presetValue(preset, field) {
  const path = presetPath(field);
  if (!preset || !path) return undefined;
  if (path[0] === "config") return dig(presetConfig(preset), path.slice(1));
  return dig(preset, path);
}

export const isBuiltin = name => BUILTINS.some(p => p.name === name);
// User presets take precedence over built-ins.
export async function findPreset(name) {
  if (!name) return null;
  return (await userPresets()).find(p => p.name === name) ?? BUILTINS.find(p => p.name === name) ?? null;
}

export async function updatePresetValue(name, field, value) {
  const path = presetPath(field);
  const preset = clone((await userPresets()).find(p => p.name === name));
  if (!preset || !path) return false;
  let o = preset;
  for (const k of path.slice(0, -1)) o = (o[k] && typeof o[k] === "object") ? o[k] : (o[k] = {});
  o[path.at(-1)] = clone(value);
  await storePresets([preset]);
  return true;
}

let cache = null;

const pathOf = entry => decodeURIComponent(String(entry));
const isPresetDir = dir => pathOf(dir).replace(/\/$/, "") === DIR;
const isPresetFile = file => pathOf(file).endsWith(`/${FILE}`) || String(file) === FILE;

// Browse first: fetching a missing file logs a 404 in the browser however it is caught.
async function presetFileListed() {
  if (!game.user.can("FILES_BROWSE")) return true;
  const root = await filePicker().browse("data", "");
  if (!root.dirs.some(isPresetDir)) return false;
  const listed = await filePicker().browse("data", DIR);
  return listed.files.some(isPresetFile);
}

export const hasName = p => !!p && typeof p.name === "string";

async function readPresetFile() {
  const res = await fetch(`${DIR}/${FILE}?v=${Date.now()}`, { cache: "no-store" });
  const json = res.ok ? await res.json() : null;
  return Array.isArray(json?.presets) ? json.presets.filter(hasName) : [];
}

// Cached after the first read.
export async function userPresets({ fresh = false } = {}) {
  if (cache && !fresh) return cache;
  try { cache = (await presetFileListed()) ? await readPresetFile() : []; }
  catch (err) { cache = []; errorOnce("presets.read", `your presets (${DIR}/${FILE}) can't be read; only the built-in presets are listed`, err); }
  return cache;
}

function filePicker() {
  return foundry.applications.apps.FilePicker.implementation;
}

async function saveUserPresets(list) {
  const FP = filePicker();
  // Foundry throws when the folder exists ("EEXIST", or S3's "already exists").
  try { await FP.createDirectory("data", DIR); }
  catch (err) { if (!/EEXIST|already exists/i.test(String(err?.message))) errorOnce("presets.folder", `the folder for your presets (${DIR}) couldn't be made`, err); }
  const file = new File([JSON.stringify({ version: 1, presets: list }, null, 2)], FILE, { type: "application/json" });
  await FP.upload("data", DIR, file, {}, { notify: false });
  cache = list;
}

export async function storePresets(add) {
  const list = [...(await userPresets())];
  for (const p of add) {
    const i = list.findIndex(q => q.name === p.name);
    if (i >= 0) list[i] = p; else list.push(p);
  }
  list.sort((a, b) => a.name.localeCompare(b.name));
  await saveUserPresets(list);
}

export async function removeUserPreset(name) {
  await saveUserPresets((await userPresets()).filter(p => p.name !== name));
}
