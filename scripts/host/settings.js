import { MODULE_ID } from "../core/ids.js";
import { defineFeature } from "./feature.js";

/**
 * Features that started on this client (filled by host/start.js at init). For a
 * feature that must not import another but behaves differently when it runs
 * (Volumetrics draws a spotlight as a beam only while Spotlights run).
 */
export const running = new Set();

/** game.settings.get for this module. */
export const getSetting = key => game.settings.get(MODULE_ID, key);

/** Is a feature switched on for this world (its master toggle)? */
export function featureOn(feature) {
  return getSetting(`${feature}.enabled`);
}

/** Is debug mode on (this client, every feature)? */
export function debugOn() {
  return getSetting("general.debug") === true;
}

/**
 * Unsaved values from the open settings window, by key ("volumes.thisClient"),
 * for the features that preview live (Volumetrics, Bounce; Soft Shadows has its
 * own). Cleared when the window closes; saving applies them as usual.
 */
const settingsPreview = new Map();

// 0.49.2: Lights add up too; 0.50: Brightness at 0.5
const PREVIEW_PREFIXES = ["volumes.", "bounce.", "general.lightBlend", "general.brightnessAt"];

/** A setting's value, the settings window's unsaved one first. */
export function previewedSetting(key) {
  if (settingsPreview.has(key)) return settingsPreview.get(key);
  return game.settings.get(MODULE_ID, key);
}

function fieldValue(el) {
  if (el.type === "checkbox") return !!el.checked;
  const text = el.value;
  const numeric = typeof text === "string" && text !== "" && Number.isFinite(Number(text)) && el.type !== "text" && el.tagName !== "SELECT";
  return numeric ? Number(text) : text;
}

function onPreviewInput(ev) {
  const el = ev.target?.closest?.("[name]");
  const name = el?.getAttribute?.("name") ?? "";
  if (!name.startsWith(`${MODULE_ID}.`)) return;
  const key = name.slice(MODULE_ID.length + 1);
  if (!PREVIEW_PREFIXES.some(p => key.startsWith(p))) return;
  const value = fieldValue(el);
  if (settingsPreview.get(key) === value) return;
  settingsPreview.set(key, value);
  Hooks.callAll("penumbraSettingsPreview", key);
}

/**
 * Watch the settings window: each change to a previewable field is kept and
 * announced (penumbraSettingsPreview, with the key); closing it drops them all
 * (announced with null).
 */
function installSettingsPreview(host) {
  host.on("renderSettingsConfig", (app, element) => {
    const root = typeof element?.addEventListener === "function" ? element : element?.[0];
    if (!root?.dataset || root.dataset.penumbraPreview) return;
    root.dataset.penumbraPreview = "1";
    root.addEventListener("input", onPreviewInput);
    root.addEventListener("change", onPreviewInput);
  });
  host.on("closeSettingsConfig", () => {
    if (!settingsPreview.size) return;
    settingsPreview.clear();
    Hooks.callAll("penumbraSettingsPreview", null);
  });
}

export const feature = defineFeature({ id: "settingsPreview", init: installSettingsPreview });

/**
 * A running feature's on/off switch takes effect without a reload (it hides /
 * shows what it draws); a feature that didn't start still needs one to start.
 */
export function liveSwitch(feature, onChange) {
  const cfg = game.settings.settings?.get?.(`${MODULE_ID}.${feature}.enabled`);
  if (!cfg) throw new Error(`${MODULE_ID} | liveSwitch: the setting ${MODULE_ID}.${feature}.enabled is not registered`);
  cfg.requiresReload = false;
  cfg.onChange = onChange;
}
