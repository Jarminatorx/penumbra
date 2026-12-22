import { MODULE_ID } from "../../core/ids.js";
import { quality, qualityLevel } from "../../host/settings/quality.js";
import { previewedSetting } from "../../host/settings/values.js";

export const FEATURE = "volumes";
export const settingKey = k => `${FEATURE}.${k}`;

export const label = key => game.i18n.localize(`PENUMBRA.Volumes.${key}`);
// The settings window's unsaved value first (live preview).
export const setting = key => previewedSetting(settingKey(key));

let debug = false;
export function setDebug(on) { debug = on; }
export const log = (...parts) => { if (debug) console.log(`${MODULE_ID} | volumes | ${parts.join(" ")}`); };

export const qualityKey = () => String(qualityLevel());
/** The general Quality setting's volumetrics part. */
export const volumeQuality = () => quality().volumes;
