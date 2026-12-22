import { errorOnce } from "../../core/report.js";
import { isVisible } from "../../core/volume-geometry.js";
import { typeInForce } from "../../host/scene/lights.js";
import { describeLight } from "../../light/descriptor.js";
import { airEdge, build, changeKey, shadedByMask } from "./build.js";
import { volumeOf } from "./config.js";
import { addEntry, clearEntries, destroyEntry, entryOf, keepOnly, makeEntry } from "./entries.js";
import { candidates } from "./lights.js";
import { qualityKey } from "./setup.js";
import { anySheetOpen } from "./sheets.js";
import { applyVisionFilter } from "./sight.js";

/** Looked over anyway this often (ms), in case a change came by a way no hook reports. */
const CHECK_MS = 500;

let dirty = true;           // rebuild every light on the next frame
let check = false;          // look the lights over on the next frame
let syncedAt = -Infinity;   // when the lights were last looked over (ms)
let builtFor = null;        // the quality the entries were built for
let failed = false;         // the GM has been told drawing failed

export function scheduleSync() { dirty = true; }
/** Something about the lights may have changed: they're looked over on the next frame. */
export function checkLights() { check = true; }
export const syncPending = () => ({ dirty, check });
export const builtQuality = () => builtFor;
export const drawFailed = () => failed;

/** True the first time drawing fails on this canvas. */
export function noteFailure() {
  const first = !failed;
  failed = true;
  return first;
}
export function forgetFailure() { failed = false; }

/** A new root: every light is built again, for the quality now in force. */
export function startOver() {
  dirty = true;
  builtFor = qualityKey();
}

/** A new quality has other shaders and display objects: every light is built again. */
export function rebuildForQuality() {
  const q = qualityKey();
  if (q === builtFor) return;
  clearEntries();
  builtFor = q;
  dirty = true;
}

/**
 * Looks the lights over only when something may have changed (a light refreshed, created, updated, a sheet open for
 * live editing), or every CHECK_MS: going over every light every frame (its settings, a key of its state) cost in
 * big scenes.
 */
export function syncIfDue(root, now) {
  if (!(dirty || check || anySheetOpen() || now - syncedAt >= CHECK_MS)) return;
  check = false;
  syncedAt = now;
  sync(root);
}

/**
 * Bring every light's volume up to date: cheap checks per light, a rebuild
 * only for those that changed (or all, after scheduleSync()).
 */
function sync(root) {
  const all = dirty;
  dirty = false;
  const seen = new Set();
  for (const [id, light] of candidates()) {
    const doc = light.document;
    const lightType = typeInForce(doc);
    if (lightType === "target") continue; // target markers never get a volume
    let vol;
    try { vol = volumeOf(doc); }
    catch (err) { errorOnce(`volumes.settings-${id}`, `light ${id}: its volume settings can't be read; it draws no volume`, err); continue; }
    if (!isVisible(vol)) continue;
    const src = light.lightSource;
    const points = src ? describeLight(src).hardShape?.points ?? null : null;
    const key = changeKey(light, lightType, vol);
    const shaded = shadedByMask(light, lightType);
    const edge = airEdge(light, lightType, shaded);
    let e = entryOf(id);
    if (e && !all && e.obj === light && e.points === points && e.pointCount === points?.length && e.key === key && e.shaded === shaded && e.edge === edge) {
      seen.add(id);
      continue;
    }
    const fresh = !e;
    if (fresh) { e = makeEntry(); root.addChild(e.holder); }
    if (!build(e, light, lightType, vol, edge)) {
      if (fresh) destroyEntry(e);
      continue;
    }
    Object.assign(e, { key, points, pointCount: points?.length, obj: light, shaded, edge, drawnOnce: false });
    addEntry(id, e);
    seen.add(id);
  }
  keepOnly(seen);
  if (all) applyVisionFilter(root);
}
