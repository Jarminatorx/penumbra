import { FLAGS } from "../../core/flag-schema.js";
import { MODULE_ID } from "../../core/ids.js";
import { airColor } from "../../core/light-color.js";
import { normalizeVolume } from "../../core/volume-geometry.js";
import { readFlag } from "../../host/scene/flags.js";
import { unsavedCore, unsavedLook } from "./sheets.js";
import { settingKey, setting } from "./setup.js";

/** Deep merge of plain objects (b wins). */
function merge(a, b) {
  if (!b || typeof b !== "object") return a;
  const out = a && typeof a === "object" ? { ...a } : {};
  for (const [k, v] of Object.entries(b)) out[k] = v && typeof v === "object" && !Array.isArray(v) ? merge(out[k], v) : v;
  return out;
}

/** The saved flags (the merged module's first, then the standalone module's). */
export const storedVolume = doc => readFlag(doc, FLAGS.volumes);

/** The raw flags a light is drawn from (unsaved sheet edits over saved values). */
export function rawVolume(doc) {
  const saved = storedVolume(doc);
  const live = unsavedLook(doc?.id);
  return live ? merge(saved, live) : saved;
}

/*
 * Defaults: a light that uses defaults (the Volumetrics tab's "Use defaults",
 * the default for any light without a look of its own) is drawn with the
 * scene's look (flags.penumbra.volumesLook) or else the world's (setting
 * volumes.look), and only its own Enabled. Otherwise it's drawn with its own.
 */
export const OWN_ONLY = new Set(["enabled", "useDefaults"]);
/** A look: everything but Enabled / Use defaults. */
export function lookOnly(raw) {
  const out = {};
  for (const [k, v] of Object.entries(raw ?? {})) if (!OWN_ONLY.has(k)) out[k] = v;
  return out;
}
export const hasLook = raw => !!raw && Object.entries(raw).some(([k, v]) => !OWN_ONLY.has(k) && v !== null && v !== undefined);
export const worldLook = () => game.settings.get(MODULE_ID, settingKey("look"));
export const saveWorldLook = look => game.settings.set(MODULE_ID, settingKey("look"), look);
export const sceneLookOf = scene => readFlag(scene, FLAGS.volumesLook) ?? null;
/** The look lights using defaults get in this scene (raw, not normalized). */
export function defaultLook(scene = canvas?.scene) {
  return merge(lookOnly(worldLook()), lookOnly(sceneLookOf(scene)));
}
/** Does this light (unsaved edits first) use the defaults? */
export const usesDefaults = raw => (typeof raw?.useDefaults === "boolean" ? raw.useDefaults : !hasLook(raw));

/** A light's volume settings (unsaved sheet edits first). */
export function volumeOf(doc) {
  const raw = rawVolume(doc);
  const flags = usesDefaults(raw) ? { ...defaultLook(), enabled: raw?.enabled } : raw;
  return normalizeVolume(flags, setting("defaultOn"));
}

/** A light's colour as [r, g, b] 0–1 (null when untinted); an open sheet's unsaved colour first. */
function rawColorOf(doc) {
  const live = unsavedCore(doc?.id);
  const c = live && live.color !== undefined ? live.color : doc?.config?.color;
  if (c === null || c === undefined || c === "") return null;
  const col = foundry.utils.Color.from(c);
  return col.valid ? [...col.rgb] : null;
}

/** A light's Color Intensity (an open sheet's unsaved value first). */
function alphaOf(doc) {
  const live = unsavedCore(doc?.id)?.alpha;
  return Number.isFinite(Number(live)) && live !== "" && live !== undefined ? Number(live) : Number(doc?.config?.alpha ?? 0.5);
}

export function colorOf(doc) { return airColor(rawColorOf(doc), alphaOf(doc)); }
