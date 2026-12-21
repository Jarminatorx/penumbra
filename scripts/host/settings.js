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

const PREVIEW_PREFIXES = ["volumes.", "bounce.", "general.lightBlend", "general.brightnessAt"];

// 0.49.2: Lights add up too; 0.50: Brightness at 0.5
/** A setting's value, the settings window's unsaved one first. */
export function previewedSetting(key) {
  if (settingsPreview.has(key)) return settingsPreview.get(key);
  return game.settings.get(MODULE_ID, key);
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
    const onInput = ev => {
      const el = ev.target?.closest?.("[name]");
      const name = el?.getAttribute?.("name") ?? "";
      if (!name.startsWith(`${MODULE_ID}.`)) return;
      const key = name.slice(MODULE_ID.length + 1);
      if (!PREVIEW_PREFIXES.some(p => key.startsWith(p))) return;
      let v = el.type === "checkbox" ? !!el.checked : el.value;
      if (typeof v === "string" && v !== "" && Number.isFinite(Number(v)) && el.type !== "text" && el.tagName !== "SELECT") v = Number(v);
      if (settingsPreview.get(key) === v) return;
      settingsPreview.set(key, v);
      Hooks.callAll("penumbraSettingsPreview", key);
    };
    root.addEventListener("input", onInput);
    root.addEventListener("change", onInput);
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
  if (!cfg) return;
  cfg.requiresReload = false;
  cfg.onChange = onChange;
}
