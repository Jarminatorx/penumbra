import { MODULE_ID } from "../../core/ids.js";
import { quality, qualityLevel } from "../../host/settings/quality.js";
import { previewedSetting } from "../../host/settings/values.js";

export const FEATURE = "volumes";
export const S = k => `${FEATURE}.${k}`;

export const L = key => game.i18n.localize(`PENUMBRA.Volumes.${key}`);
// The settings window's unsaved value first (live preview).
export const setting = key => previewedSetting(S(key));

let debug = false;
export function setDebug(on) { debug = on; }
export const log = (...parts) => { if (debug) console.log(`${MODULE_ID} | volumes | ${parts.join(" ")}`); };

export const state = {
  root: null,          // PIXI.Container in canvas.interface
  entries: new Map(),  // light id → { holder, mesh, mask, key, points, obj, intensity }
  dirty: true,         // rebuild everything on the next frame
  check: false,        // look the lights over on the next frame
  syncedAt: -Infinity, // when the lights were last looked over (ms)
  failed: false,       // the GM has been told drawing failed
  frames: null,        // the tick's place in the schedule, from init()
  t0: 0,
  frame: 0,            // frames drawn, for the soft parts' turns
  orderDue: false,     // placeAboveTokens runs on the next frame
  order: null,         // what placeAboveTokens found (diagnose)
  rebuilds: new Map(), // light id → rebuild count (for watch())
  quality: null,       // the quality the entries were built for
  stats: { frames: 0, cpuMs: 0, softPx: 0, motesPx: 0, since: 0 }   // for watch()
};

export const qualityKey = () => String(qualityLevel());
/** The general Quality setting's volumetrics part. */
export const Qof = () => quality().volumes;

export function scheduleSync() { state.dirty = true; }
/** Something about the lights may have changed: they're looked over on the next frame. */
export function checkLights() { state.check = true; }

export const roundUp = (v, step) => Math.max(step, Math.ceil(v / step) * step);
