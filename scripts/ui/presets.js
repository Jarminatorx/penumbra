/**
 * Light presets: a dropdown at the top of the light sheet.
 *
 * - Built-ins ship with the module (read-only): candle, torch, campfire,
 *   magic glow, siren, disco ball, church light, lantern, canopy, swamp glow,
 *   lava field.
 * - A built-in's moving part is a Penumbra flag (a sweep, a motion, a gobo's
 *   spin or drift), not a Foundry animation, and `macro` names the example
 *   macro that switches it on / off: applying fills the light's Macro slot
 *   with it (created in the "Penumbra" macro folder if missing). Fire keeps
 *   Foundry's flame and torch animations (what they're for).
 * - Your own presets live in the Data folder, outside the module
 *   (penumbra-presets/presets.json): they survive module updates and are
 *   shared by every world. GMs write them (File Browser upload permission).
 * - A preset is everything about a light: its type (point / spotlight /
 *   directional), Foundry's own settings (colour, radius, animation, advanced…)
 *   and Penumbra's (soft shadows, spotlight beam and sweep, directional
 *   altitude and orbit, volumetrics, bounce, gobo, motions, macro). Never its position,
 *   elevation, rotation, name or a spotlight's target.
 * - Applying writes at once (like the rest of the sheet's live fields).
 * - Import / Export: your presets as a JSON file.
 */

import { MODULE_ID } from "../core/ids.js";
import { errorOnce } from "../core/report.js";
import { lightType } from "../host/lights.js";
import { FLAGS } from "../core/flag-schema.js";
import { clearFlag, flagField, flagPrefix, ownFlags, readFlag } from "../host/flags.js";
import { exampleUuid } from "./macros.js";
import { kit } from "./panel.js";

const DIR = "penumbra-presets";
const FILE = "presets.json";
const L = k => game.i18n.localize(`PENUMBRA.Presets.${k}`);
const F = (k, d) => game.i18n.format(`PENUMBRA.Presets.${k}`, d);

/** Foundry's light defaults: built-ins start from these, so nothing from the light's old look is left over. */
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

/**
 * Built-in presets. Radii (dim, bright) in grid squares (`grid: true`), so they
 * look the same whatever a scene's units; everything else as stored.
 */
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
  // Murky green light low over the water through hanging growth: thick tinted mist, a few drifting will-o'-wisps, a slow breath.
  { id: "swamp", name: "Swamp glow", kind: "directional", macro: "Penumbra: Breathe",
    config: { color: "#9ad85a", alpha: 0.45, luminosity: 0.45, saturation: 0.2, animation: { type: null, speed: 5, intensity: 5, reverse: false } },
    flags: { directional: { altitude: 30, orbit: "off" }, motion: { breathe: { period: 7, depth: 0.25 } }, gobo: { image: "leaves", scale: 10, drift: 0.05, driftAngle: 200, blur: 0.5, strength: 0.6 }, shadows: { size: 3 },
      volumes: vol({ falloff: "smooth", mist: { brightness: 1.1, density: 0.8, scale: 3, drift: 0.4, tint: "#6f9e48" }, motes: { brightness: 0.9, density: 0.25, scale: 1.2, drift: 0.6, tint: "#d8ff8a" }, rays: { brightness: 0.4, density: 0.4, scale: 1.5, drift: 0.3, tint: null } }), bounce: { mode: "on" } } },
  // An off-screen lava field: hot red-orange light from low on the horizon, very soft shadows (a wide source), a slow pulse, embers in the air.
  { id: "lava", name: "Lava field", kind: "directional", macro: "Penumbra: Breathe",
    config: { color: "#ff5a1e", alpha: 0.65, luminosity: 0.6, saturation: 0.3, animation: { type: null, speed: 5, intensity: 5, reverse: false } },
    flags: { directional: { altitude: 12, orbit: "off" }, motion: { breathe: { period: 4, depth: 0.35 } }, shadows: { size: 6 },
      volumes: vol({ mist: { brightness: 0.7, density: 0.5, scale: 2.5, drift: 1.2, tint: "#ff7a30" }, motes: { brightness: 1.4, density: 0.5, scale: 0.6, drift: 3, tint: "#ffb050" } }), bounce: { mode: "on" } } }
];

/* -------------------------------------------- */
/*  Capture / apply                             */
/* -------------------------------------------- */

const clone = o => (o === undefined ? undefined : JSON.parse(JSON.stringify(o ?? null)));
const without = (o, keys) => { if (!o || typeof o !== "object") return o ?? null; const out = { ...o }; for (const k of keys) delete out[k]; return out; };
/** Penumbra's per-light flags a preset carries (besides spot / directional). */
const FEATURE_FLAGS = [FLAGS.shadows, FLAGS.volumes, FLAGS.bounce, FLAGS.macro, FLAGS.gobo, FLAGS.motion];

/** A light as a preset (everything but where it is, its name and a spotlight's target). */
export function capture(doc, name) {
  const src = typeof doc.toObject === "function" ? doc.toObject() : clone(doc._source ?? doc);
  const flagged = lightType(doc);
  const f = ownFlags(src);
  const flags = {};
  for (const { key } of FEATURE_FLAGS) flags[key] = clone(f[key] ?? null);
  if (flagged === "spot") flags.spot = without(clone(f[FLAGS.spot.key]), ["role", "targetId"]);
  if (flags.spot?.sweep) flags.spot.sweep = without(flags.spot.sweep, ["epoch"]);
  if (flagged === "directional") flags.directional = without(clone(f[FLAGS.directional.key]), ["epoch", "worldEpoch"]);
  if (flags.motion) for (const [k, v] of Object.entries(flags.motion)) flags.motion[k] = v ? without(v, ["epoch"]) : null;
  return { name, kind: flagged === "target" ? "point" : flagged, config: clone(src.config ?? {}), walls: src.walls, vision: src.vision, flags };
}

/** Deep merge (b wins), plain objects only. */
function merge(a, b) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return b === undefined ? a : b;
  const out = a && typeof a === "object" && !Array.isArray(a) ? { ...a } : {};
  for (const [k, v] of Object.entries(b)) out[k] = v && typeof v === "object" && !Array.isArray(v) ? merge(out[k], v) : v;
  return out;
}

/** The core config a preset writes: Foundry's defaults, then the preset; radii scaled for grid presets. */
function presetConfig(preset, gridDistance = canvas?.dimensions?.distance ?? 5) {
  const cfg = merge(clone(BASE_CONFIG), clone(preset.config ?? {}));
  if (preset.grid) for (const k of ["dim", "bright"]) cfg[k] = Math.round((Number(cfg[k]) || 0) * gridDistance * 100) / 100;
  // An animation this world doesn't have (another module's, removed) falls back to none.
  const anims = globalThis.CONFIG?.Canvas?.lightAnimations;
  if (cfg.animation?.type && anims && !(cfg.animation.type in anims)) cfg.animation.type = null;
  return cfg;
}

/**
 * Apply a preset to a light: its type first (converting it, which may create
 * or remove a spotlight target), then Foundry's settings and Penumbra's.
 * Penumbra's feature flags are replaced, not merged (no leftovers).
 * `convert(doc, lightType)`: the light sheet's type conversion.
 */
export async function applyPreset(doc, preset, { convert, available = () => true } = {}) {
  const want = preset.kind ?? "point";
  if (want !== lightType(doc) && available(want) && convert) await convert(doc, want);
  const f = ownFlags(doc);
  for (const flag of FEATURE_FLAGS) if (f[flag.key] !== undefined) await clearFlag(doc, flag);
  const update = { config: presetConfig(preset), [flagField(FLAGS.preset)]: preset.name };
  if (typeof preset.walls === "boolean") update.walls = preset.walls;
  if (typeof preset.vision === "boolean") update.vision = preset.vision;
  for (const flag of FEATURE_FLAGS) if (preset.flags?.[flag.key]) update[flagField(flag)] = clone(preset.flags[flag.key]);
  // A built-in's example macro in the Macro slot (it switches the moving part on / off).
  if (preset.macro) {
    try { const uuid = await exampleUuid(preset.macro); if (uuid) update[flagField(FLAGS.macro)] = uuid; }
    catch (err) { console.error(`${MODULE_ID} | presets | example macro ${preset.macro}`, err); }
  }
  // Motions start now (motion.js).
  const motion = update[flagField(FLAGS.motion)];
  if (motion) for (const v of Object.values(motion)) if (v && typeof v === "object") v.epoch = Date.now();
  const flagged = lightType(doc);
  // Spotlights and directional lights size themselves (pool, whole scene): their radius isn't the preset's.
  if (flagged !== "point") { delete update.config.dim; delete update.config.bright; }
  if (flagged === "spot") {
    const spot = without(clone(preset.flags?.spot ?? {}), ["role", "targetId"]);
    spot.sweep = spot.sweep?.speed ? { speed: Number(spot.sweep.speed), epoch: Date.now() } : null;
    for (const [k, v] of Object.entries(spot)) update[flagField(FLAGS.spot, k)] = v;
  }
  if (flagged === "directional" && preset.flags?.directional) {
    for (const [k, v] of Object.entries(without(clone(preset.flags.directional), ["epoch", "worldEpoch"]))) update[flagField(FLAGS.directional, k)] = v;
    update[flagField(FLAGS.directional, "epoch")] = Date.now();
    update[flagField(FLAGS.directional, "worldEpoch")] = game.time?.worldTime ?? 0;
  }
  await doc.update(update);
}

/* -------------------------------------------- */
/*  One field of a preset (the field menu)      */
/* -------------------------------------------- */

const FIELD_FLAGS = [FLAGS.shadows, FLAGS.volumes, FLAGS.bounce, FLAGS.spot, FLAGS.directional, FLAGS.gobo].map(flag => flag.key);

/**
 * Where a light sheet field lives in a preset: "config.dim" → ["config", "dim"],
 * "flags.penumbra.spot.cone" → ["flags", "spot", "cone"], "walls" → ["walls"];
 * null for what a preset never holds (position, name, a spotlight's target…).
 */
export function presetPath(field) {
  if (field.startsWith("config.")) return field.split(".");
  if (field === "walls" || field === "vision") return [field];
  const pre = flagPrefix();
  if (!field.startsWith(pre)) return null;
  const rest = field.slice(pre.length).split(".");
  if (!FIELD_FLAGS.includes(rest[0])) return null;
  if ((rest[0] === FLAGS.spot.key && ["role", "targetId", "follow", "sweep"].includes(rest[1])) || (rest[0] === FLAGS.directional.key && /epoch/i.test(rest[1] ?? ""))) return null;
  return ["flags", ...rest];
}
const dig = (o, path) => path.reduce((a, k) => (a == null ? undefined : a[k]), o);

/** A preset's value for a sheet field, as the light would get it (undefined: the preset doesn't set it). */
export function presetValue(preset, field) {
  const path = presetPath(field);
  if (!preset || !path) return undefined;
  if (path[0] === "config") return dig(presetConfig(preset), path.slice(1));
  return dig(preset, path);
}

export const isBuiltin = name => BUILTINS.some(p => p.name === name);
/** A preset by name (yours first, then the built-ins). */
export async function findPreset(name) {
  if (!name) return null;
  return (await userPresets()).find(p => p.name === name) ?? BUILTINS.find(p => p.name === name) ?? null;
}

/** Write one field's value into your preset of that name (not a built-in). */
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

/* -------------------------------------------- */
/*  Your presets (Data/penumbra-presets)        */
/* -------------------------------------------- */

let cache = null;

/** Your presets (cached after the first read). */
export async function userPresets({ fresh = false } = {}) {
  if (cache && !fresh) return cache;
  try {
    // Look before fetching: a world with no presets of its own yet has no folder or file, and
    // browsing a missing folder throws, as a 404 is logged by the browser however it's caught.
    // (Browsing needs the File Browser permission; without it, just try the fetch.)
    if (game.user.can("FILES_BROWSE")) {
      const root = await filePicker().browse("data", "");
      if (!root.dirs.some(d => decodeURIComponent(String(d)).replace(/\/$/, "") === DIR)) { cache = []; return cache; }
      const listed = await filePicker().browse("data", DIR);
      if (!listed.files.some(f => decodeURIComponent(String(f)).endsWith(`/${FILE}`) || String(f) === FILE)) { cache = []; return cache; }
    }
    const res = await fetch(`${DIR}/${FILE}?v=${Date.now()}`, { cache: "no-store" });
    const json = res.ok ? await res.json() : null;
    cache = Array.isArray(json?.presets) ? json.presets.filter(p => p && typeof p.name === "string") : [];
  } catch (err) { cache = []; errorOnce("presets.read", `your presets (${DIR}/${FILE}) can't be read; only the built-in presets are listed`, err); }
  return cache;
}

function filePicker() {
  return foundry.applications.apps.FilePicker.implementation;
}

/** Write your presets back to the Data folder (GM). */
async function saveUserPresets(list) {
  const FP = filePicker();
  // Foundry throws when the folder exists ("EEXIST: file already exists"; S3: "already exists and cannot be created").
  try { await FP.createDirectory("data", DIR); }
  catch (err) { if (!/EEXIST|already exists/i.test(String(err?.message))) errorOnce("presets.folder", `the folder for your presets (${DIR}) couldn't be made`, err); }
  const file = new File([JSON.stringify({ version: 1, presets: list }, null, 2)], FILE, { type: "application/json" });
  await FP.upload("data", DIR, file, {}, { notify: false });
  cache = list;
}

/** Add or replace (by name) presets, then save. */
async function storePresets(add) {
  const list = [...(await userPresets())];
  for (const p of add) {
    const i = list.findIndex(q => q.name === p.name);
    if (i >= 0) list[i] = p; else list.push(p);
  }
  list.sort((a, b) => a.name.localeCompare(b.name));
  await saveUserPresets(list);
}

/* -------------------------------------------- */
/*  Sheet row                                   */
/* -------------------------------------------- */

const esc = kit.escapeHtml;

async function askName(current) {
  return foundry.applications.api.DialogV2.prompt({
    window: { title: L("SaveTitle") },
    content: `<div class="form-group"><label>${L("Name")}</label><input type="text" name="pnPresetName" value="${esc(current)}" autofocus></div>`,
    ok: { label: L("Save"), callback: (event, button) => button.form.elements.pnPresetName.value.trim() },
    rejectClose: false
  });
}

async function confirmDelete(name) {
  const yes = await foundry.applications.api.DialogV2.confirm({ window: { title: L("DeleteTitle") }, content: `<p>${F("DeleteConfirm", { name: esc(name) })}</p>`, rejectClose: false });
  return yes === true;
}

function pickFile() {
  return new Promise(resolve => {
    const input = document.createElement("input");
    input.type = "file"; input.accept = ".json,application/json";
    input.addEventListener("change", () => resolve(input.files?.[0] ?? null), { once: true });
    input.click();
  });
}

/**
 * The Preset row: a dropdown (built-ins, then yours; choosing one applies it
 * at once) and Save as / Delete / Import / Export. `opts`: { convert,
 * available(lightType), rerender() } from the light sheet.
 */
export function buildRow(doc, opts = {}) {
  const row = document.createElement("div");
  row.className = "pn-preset-row";
  const btn = (cls, icon, tip) => `<button type="button" class="pn-icon-btn ${cls}" data-tooltip="${esc(L(tip))}" aria-label="${esc(L(tip))}"><i class="${icon}"></i></button>`;
  row.innerHTML = `<span class="pn-type-label">${L("Label")}</span>
    <select class="pn-preset-select" aria-label="${esc(L("Label"))}"><option value="">${esc(readFlag(doc, FLAGS.preset) ? F("Last", { name: readFlag(doc, FLAGS.preset) }) : L("Choose"))}</option></select>
    ${btn("pn-preset-save", "fa-solid fa-floppy-disk", "SaveHint")}${btn("pn-preset-delete", "fa-solid fa-trash", "DeleteHint")}${btn("pn-preset-import", "fa-solid fa-file-import", "ImportHint")}${btn("pn-preset-export", "fa-solid fa-file-export", "ExportHint")}`;
  const select = row.querySelector("select");
  const fill = async () => {
    const mine = await userPresets();
    const built = BUILTINS.filter(p => opts.available?.(p.kind) ?? true);
    const opt = (v, name) => `<option value="${esc(v)}">${esc(name)}</option>`;
    select.insertAdjacentHTML("beforeend",
      `<optgroup label="${esc(L("Builtin"))}">${built.map(p => opt(`b:${p.id}`, p.name)).join("")}</optgroup>`
      + (mine.length ? `<optgroup label="${esc(L("Mine"))}">${mine.map(p => opt(`u:${p.name}`, p.name)).join("")}</optgroup>` : ""));
  };
  fill();
  const find = async v => (v.startsWith("b:") ? BUILTINS.find(p => `b:${p.id}` === v) : (await userPresets()).find(p => `u:${p.name}` === v));
  const busy = on => { for (const el of row.querySelectorAll("select, button")) el.disabled = on; };

  select.addEventListener("change", async ev => {
    ev.stopPropagation();   // not a field of the light
    const preset = await find(select.value);
    if (!preset) return;
    busy(true);
    try {
      await applyPreset(doc, preset, opts);
      opts.rerender?.();
    } catch (err) {
      console.error(`${MODULE_ID} | presets | couldn't apply ${preset.name}`, err);
      ui.notifications?.error(L("ApplyError"));
    }
    busy(false);
  });
  select.addEventListener("input", ev => ev.stopPropagation());

  row.querySelector(".pn-preset-save").addEventListener("click", async () => {
    const name = await askName(readFlag(doc, FLAGS.preset) ?? doc.name ?? "");
    if (!name) return;
    if (BUILTINS.some(p => p.name === name)) return ui.notifications?.warn(L("BuiltinName"));
    try { await storePresets([capture(doc, name)]); await doc.update({ [flagField(FLAGS.preset)]: name }); ui.notifications?.info(F("Saved", { name })); opts.rerender?.(); }
    catch (err) { console.error(`${MODULE_ID} | presets | save failed`, err); ui.notifications?.error(L("SaveError")); }
  });
  row.querySelector(".pn-preset-delete").addEventListener("click", async () => {
    const v = select.value;
    if (!v.startsWith("u:")) return ui.notifications?.warn(L("DeletePick"));
    const name = v.slice(2);
    if (!(await confirmDelete(name))) return;
    try { await saveUserPresets((await userPresets()).filter(p => p.name !== name)); ui.notifications?.info(F("Deleted", { name })); opts.rerender?.(); }
    catch (err) { console.error(`${MODULE_ID} | presets | delete failed`, err); ui.notifications?.error(L("SaveError")); }
  });
  row.querySelector(".pn-preset-export").addEventListener("click", async () => {
    const list = await userPresets();
    if (!list.length) return ui.notifications?.warn(L("NothingToExport"));
    foundry.utils.saveDataToFile(JSON.stringify({ version: 1, presets: list }, null, 2), "application/json", "penumbra-presets.json");
  });
  row.querySelector(".pn-preset-import").addEventListener("click", async () => {
    const file = await pickFile();
    if (!file) return;
    try {
      const json = JSON.parse(await file.text());
      const list = (Array.isArray(json) ? json : json?.presets ?? []).filter(p => p && typeof p.name === "string" && p.config);
      if (!list.length) return ui.notifications?.warn(L("ImportNone"));
      await storePresets(list.filter(p => !BUILTINS.some(b => b.name === p.name)));
      ui.notifications?.info(F("Imported", { n: list.length }));
      opts.rerender?.();
    } catch (err) {
      console.error(`${MODULE_ID} | presets | import failed`, err);
      ui.notifications?.error(L("ImportError"));
    }
  });
  return row;
}

export const _test = { BASE_CONFIG, merge, storePresets, reset: () => { cache = null; } };
