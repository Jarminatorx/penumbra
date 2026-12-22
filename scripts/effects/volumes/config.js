import { FLAGS } from "../../core/flag-schema.js";
import { MODULE_ID } from "../../core/ids.js";
import { airColor } from "../../core/light-color.js";
import { normalizeVolume } from "../../core/volume-geometry.js";
import { readFlag } from "../../host/scene/flags.js";
import { unsavedCore, unsavedLook } from "./sheets.js";
import { settingKey, setting } from "./setup.js";

// Deep merge of plain objects; b wins.
function merge(a, b) {
  if (!b || typeof b !== "object") return a;
  const out = a && typeof a === "object" ? { ...a } : {};
  for (const [k, v] of Object.entries(b)) out[k] = v && typeof v === "object" && !Array.isArray(v) ? merge(out[k], v) : v;
  return out;
}

export const storedVolume = doc => readFlag(doc, FLAGS.volumes);

// The raw flags a light is drawn from: unsaved sheet edits over saved values.
export function rawVolume(doc) {
  const saved = storedVolume(doc);
  const live = unsavedLook(doc?.id);
  return live ? merge(saved, live) : saved;
}

// A light using defaults takes the scene's look, else the world's, and keeps only its own Enabled.
export const OWN_ONLY = new Set(["enabled", "useDefaults"]);
// A look: everything but Enabled and Use defaults.
export function lookOnly(raw) {
  const out = {};
  for (const [k, v] of Object.entries(raw ?? {})) if (!OWN_ONLY.has(k)) out[k] = v;
  return out;
}
export const hasLook = raw => !!raw && Object.entries(raw).some(([k, v]) => !OWN_ONLY.has(k) && v !== null && v !== undefined);
export const worldLook = () => game.settings.get(MODULE_ID, settingKey("look"));
export const saveWorldLook = look => game.settings.set(MODULE_ID, settingKey("look"), look);
export const sceneLookOf = scene => readFlag(scene, FLAGS.volumesLook) ?? null;
// The raw look that lights using defaults get in this scene.
export function defaultLook(scene = canvas?.scene) {
  return merge(lookOnly(worldLook()), lookOnly(sceneLookOf(scene)));
}
export const usesDefaults = raw => (typeof raw?.useDefaults === "boolean" ? raw.useDefaults : !hasLook(raw));

// Unsaved sheet edits come first.
export function volumeOf(doc) {
  const raw = rawVolume(doc);
  const flags = usesDefaults(raw) ? { ...defaultLook(), enabled: raw?.enabled } : raw;
  return normalizeVolume(flags, setting("defaultOn"));
}

// [r, g, b] 0–1, null when untinted; an open sheet's unsaved colour comes first.
function rawColorOf(doc) {
  const live = unsavedCore(doc?.id);
  const c = live && live.color !== undefined ? live.color : doc?.config?.color;
  if (c === null || c === undefined || c === "") return null;
  const col = foundry.utils.Color.from(c);
  return col.valid ? [...col.rgb] : null;
}

// Color Intensity; an open sheet's unsaved value comes first.
function alphaOf(doc) {
  const live = unsavedCore(doc?.id)?.alpha;
  return Number.isFinite(Number(live)) && live !== "" && live !== undefined ? Number(live) : Number(doc?.config?.alpha ?? 0.5);
}

export function colorOf(doc) { return airColor(rawColorOf(doc), alphaOf(doc)); }
