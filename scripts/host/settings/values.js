import { MODULE_ID } from "../../core/ids.js";
import { defineFeature } from "../lifecycle/feature.js";

export const getSetting = key => game.settings.get(MODULE_ID, key);

export function featureOn(feature) {
  return getSetting(`${feature}.enabled`);
}

export function debugOn() {
  return getSetting("general.debug") === true;
}

// Unsaved values from the open settings window, by key ("volumes.thisClient"), for the settings that preview live.
const settingsPreview = new Map();

const PREVIEW_PREFIXES = [
  "volumes.", "bounce.", "general.lightBlend", "general.brightnessAt",
  "softShadows.thisClient", "softShadows.bulbSize", "softShadows.directionalSize", "lightConfig.dragSnap"
];

// The settings window's unsaved value first.
export function previewedSetting(key) {
  if (settingsPreview.has(key)) return settingsPreview.get(key);
  return game.settings.get(MODULE_ID, key);
}

// The unsaved values under a prefix ("softShadows."), keyed by the rest of each key.
export function previewedUnder(prefix) {
  return Object.fromEntries([...settingsPreview].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key.slice(prefix.length), value]));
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

// Each change to a previewable field is announced (penumbraSettingsPreview, with the key); closing the window drops them all, announced with null.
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
    const dropped = [...settingsPreview.keys()];
    settingsPreview.clear();
    Hooks.callAll("penumbraSettingsPreview", null, dropped);
  });
}

export const feature = defineFeature({ id: "settingsPreview", init: installSettingsPreview });

// A running feature's switch takes effect without a reload; a feature that never started still needs one.
export function liveSwitch(feature, onChange) {
  const cfg = game.settings.settings?.get?.(`${MODULE_ID}.${feature}.enabled`);
  if (!cfg) throw new Error(`${MODULE_ID} | liveSwitch: the setting ${MODULE_ID}.${feature}.enabled is not registered`);
  cfg.requiresReload = false;
  cfg.onChange = onChange;
}
