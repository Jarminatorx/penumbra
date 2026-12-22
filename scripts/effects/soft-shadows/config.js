import { FLAGS } from "../../core/flag-schema.js";
import { readFlag } from "../../host/scene/flags.js";
import { typeInForce, sourceRadius, lightSources } from "../../host/scene/lights.js";
import { later, nextFrame } from "../../host/frame/schedule.js";
import { describeLight } from "../../light/descriptor.js";
import { scalesFor } from "../../light/animate/motion.js";
import { S } from "./state.js";
import { previewedSetting } from "../../host/settings/values.js";

/** A setting's value (short key, e.g. "lightSize"), the settings window's unsaved one first. */
export const setting = key => previewedSetting(S(key));

export const reinit = () => {
  if (canvas?.ready) canvas.perception.update({ initializeLighting: true });
};

/** The settings window changed or dropped an unsaved value of ours: the lights are rebuilt, at most once a frame. */
export function schedulePreviewRefresh() {
  nextFrame("softShadows.settingsPreview", refreshLights);
}

/*
 * Each Ambient Light and each Token (for its own light) can override the
 * world defaults, in one flags object:
 *   flags.penumbra.shadows = { mode, bulb, size, tint }
 *   mode: "default" (follow the world setting) | "on" | "off"
 *   size: bulb radius in grid units, or null (default)
 *   tint: Shadow Tint, "#rrggbb" or "" (0.52.0; darkness, before, is no longer read)
 * Lights with soft shadows off behave exactly as in core Foundry: a viewer
 * sees them lit inside their own (hard) shape.
 */

/** Unsaved values from an open light / token sheet (live preview), by document uuid. */
const sheetPreview = new Map();

/** A sheet's unsaved values show on its light, unless its Preview switch is off. */
export function previewSheet(doc, values) {
  if (previewOff.has(doc.uuid)) return;
  sheetPreview.set(doc.uuid, values);
  refreshLights();
}

/** A sheet closed: the saved values show again. */
export function sheetClosed(doc) {
  previewOff.delete(doc.uuid);
  if (sheetPreview.delete(doc.uuid)) refreshLights();
}

export function lightDocument(source) {
  const doc = source?.object?.document;
  return doc?.documentName === "AmbientLight" || doc?.documentName === "Token" ? doc : null;
}

/** The stored per-light flags (merged module first, then the standalone module's). */
export const storedFlags = doc => readFlag(doc, FLAGS.shadows) ?? null;

/** True for lights whose bulb size is an angle (directional): the class says so, or the document is one. */
export function angularSize(source) {
  return describeLight(source).sizeUnit === "deg" || typeInForce(lightDocument(source)) === "directional";
}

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

/**
 * This light's effective config: { on, size, darkness, mode }. size is in grid
 * units, or in degrees (angular radius) for directional lights.
 * still: without Breathe's swing (a gobo's blur follows the bulb as set, not every step of a breath).
 */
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

/** Sheets whose Preview switch is off (ui/light-sheet/session.js): no live preview from them. */
const previewOff = new Set();

/** The light sheet's Preview switch: off drops this sheet's live preview (the saved values show). */
export function setSheetPreview(doc, on) {
  if (!doc?.uuid) return;
  if (on) previewOff.delete(doc.uuid);
  else { previewOff.add(doc.uuid); sheetPreview.delete(doc.uuid); }
  refreshLights();
}

function refreshLights() {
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
  for (const source of lightSources()) {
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
