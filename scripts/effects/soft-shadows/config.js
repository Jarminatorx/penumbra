import { MODULE_ID } from "../../core/ids.js";
import { FLAGS } from "../../core/flag-schema.js";
import { readFlag } from "../../host/flags.js";
import { kindInForce, sourceRadius } from "../../host/lights.js";
import { later } from "../../host/schedule.js";
import { describeLight } from "../../light/descriptor.js";
import { scalesFor } from "../../light/motion.js";
import { S } from "./state.js";

/** Unsaved values from the open settings window (live preview), by full key. */
export const preview = new Map();

/** A setting's value (short key, e.g. "lightSize"), the live preview winning over the saved value. */
export function setting(key) {
  const full = S(key);
  return preview.has(full) ? preview.get(full) : game.settings.get(MODULE_ID, full);
}

export const reinit = () => {
  if (canvas?.ready) canvas.perception.update({ initializeLighting: true });
};

/*
 * While the settings window is open, changing one of our fields applies it at
 * once (at most once per frame). Save keeps it (Foundry's onChange runs as
 * usual); closing without saving drops the preview and puts the saved values
 * back.
 */
const PREVIEW_KEYS = new Set(["thisClient", "bulbSize", "directionalSize"].map(S));
let previewScheduled = false;

export function schedulePreviewRefresh() {
  if (previewScheduled) return;
  previewScheduled = true;
  requestAnimationFrame(() => {
    previewScheduled = false;
    if (canvas?.ready) canvas.perception.update({ initializeLighting: true, refreshLighting: true, refreshVision: true });
  });
}

/** Value of a settings field (range-picker, number, checkbox, select). */
function fieldValue(el) {
  if (el.type === "checkbox") return !!el.checked;
  const v = el.value;
  if (typeof v === "number") return v;
  const n = Number(v);
  return v !== "" && Number.isFinite(n) ? n : v;
}

export function onSettingsInput(event) {
  const el = event.target?.closest?.("[name]");
  const name = el?.getAttribute?.("name") ?? "";
  if (!name.startsWith(`${MODULE_ID}.`)) return;
  const key = name.slice(MODULE_ID.length + 1);
  if (!PREVIEW_KEYS.has(key)) return;
  let value = fieldValue(el);
  if (key === S("bulbSize") || key === S("directionalSize")) value = Math.max(0, Number(value) || 0);
  if (preview.get(key) === value) return;
  preview.set(key, value);
  schedulePreviewRefresh();
}

/*
 * Each Ambient Light and each Token (for its own light) can override the
 * world defaults, in one flags object:
 *   flags.penumbra.shadows = { mode, bulb, size, tint }
 *   mode: "default" (follow the world setting) | "on" | "off"
 *   size: bulb radius in grid units, or null (default)
 *   tint: Shadow Tint, "#rrggbb" or "" (0.52.0; darkness, before, is no longer read)
 * Lights with soft shadows off behave exactly as in core Foundry; in the
 * a viewer sees them lit inside their own (hard) shape.
 */

/** Unsaved values from an open light / token sheet (live preview), by document uuid. */
export const sheetPreview = new Map();

export function lightDocument(source) {
  const doc = source?.object?.document;
  return doc?.documentName === "AmbientLight" || doc?.documentName === "Token" ? doc : null;
}

/** The stored per-light flags (merged module first, then the standalone module's). */
export const storedFlags = doc => readFlag(doc, FLAGS.shadows) ?? null;

/** True for lights whose bulb size is an angle (directional): the class says so, or the document is one. */
export function angularSize(source) {
  return describeLight(source).sizeUnit === "deg" || kindInForce(lightDocument(source)) === "directional";
}

/**
 * This light's effective config: { on, size, darkness, mode }. size is in grid
 * units, or in degrees (angular radius) for directional lights.
 */
/** A point light's bulb radius (grid units) from its flags: its diameter halved, an older radius, or the world's. */
function bulbFromFlags(f) {
  const n = v => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  return n(f?.bulb) !== null ? n(f.bulb) / 2 : n(f?.size) !== null ? n(f.size) : (Number(setting("bulbSize")) || 0) / 2;
}

/** The smallest bulb (0.39): a radius in grid units (lamps, spotlights), an angular radius (directional lights). */
export const MIN_BULB = 0.01, MIN_BULB_DEG = 0.02;

/** A Shadow Tint value as "#rrggbb", or "" (none: blank, or black). */
export function tintOf(v) {
  const t = typeof v === "string" ? v.trim().toLowerCase() : "";
  return /^#[0-9a-f]{6}$/.test(t) && t !== "#000000" ? t : "";
}

/** still: without Breathe's swing (a gobo's blur follows the bulb as set, not every step of a breath). */
export function lightConfig(source, { still = false } = {}) {
  const doc = lightDocument(source);
  const f = (doc && (sheetPreview.get(doc.uuid) ?? storedFlags(doc))) ?? {};
  const angular = angularSize(source);
  const mode = ["on", "off"].includes(f.mode) ? f.mode : "default";
  const num = (v, dflt) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? dflt : Number(v));
  const cfg = {
    mode,
    on: mode !== "off",
    // × breathe (motion.js): the penumbra widens and tightens.
    // Bulb: a radius from here on. Point lights and spotlights give a diameter (`bulb`, 0.27.0; an older
    // `size` was a radius); directional lights an angle (`size`, degrees).
    // At least a tiny bulb (0.39): 0 used to switch the light's soft shadows off (back to Foundry's hard ones, which
    // look nothing like the soft ones); now it's the sharpest soft shadow, a touch sharper than the smallest step.
    size: Math.max(angular ? MIN_BULB_DEG : MIN_BULB, Math.max(0, angular ? num(f.size, Number(setting("directionalSize")) || 0) : bulbFromFlags(f)) * (doc && !still ? scalesFor(doc).bulb : 1)),
    // 0.52.0: always 1 (Shadow Darkness removed: below 1 it let a light's light through walls).
    darkness: 1,
    // Shadow Tint (0.52.0): a colour lifting this light's shade (drawn by Bounce), "" none.
    tint: tintOf(f.tint)
  };
  return cfg;
}

/** Sheets whose Preview switch is off (light-config.js): no live preview from them. */
export const previewOff = new Set();

/** The light sheet's Preview switch: off drops this sheet's live preview (the saved values show). */
export function setSheetPreview(doc, on) {
  if (!doc?.uuid) return;
  if (on) previewOff.delete(doc.uuid);
  else { previewOff.add(doc.uuid); sheetPreview.delete(doc.uuid); }
  refreshLights();
}

export function refreshLights() {
  if (canvas?.ready) canvas.perception.update({ initializeLighting: true, refreshLighting: true, refreshVision: true });
}

const stale = new Set();
let rebuild = null;

/**
 * One document's shadow settings changed: its own sources are rebuilt at the start of the next frame, where
 * refreshLights() has Foundry rebuild every light in the scene. A sheet's preview copy shares the document's uuid.
 */
export function rebuildSourcesOf(doc) {
  stale.add(doc.uuid);
  if (!rebuild?.pending) rebuild = later("softShadows.rebuild", 0, rebuildStale);
}

function rebuildStale() {
  const uuids = new Set(stale);
  stale.clear();
  if (!canvas.ready) return;
  // As Foundry's initializeLightSources does for every light: a source that draws edges (priority above 0) is left.
  for (const source of canvas.effects.lightSources.values()) {
    if (source.priority === 0 && uuids.has(lightDocument(source)?.uuid)) source.initialize();
  }
  canvas.perception.update({ refreshLighting: true, refreshVision: true });
}

export function shouldSoften(source) {
  if (!setting("thisClient")) return false;
  const d = source.data ?? {};
  if (!d.walls || d.disabled) return false;
  if (!(sourceRadius(source) > 0)) return false;
  // Spike limit: only full-circle lights (an emission cone needs its own mesh).
  if ((d.angle ?? 360) < 360) return false;
  const cfg = lightConfig(source);
  return cfg.on && cfg.size > 0;
}
