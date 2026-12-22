import { rebuildLights } from "../../../host/scene/light-events.js";
import { quality } from "../../../host/settings/quality.js";
import { everyFrame, nextFrame } from "../../../host/frame/schedule.js";
import { hasMotion } from "../../animate/motion.js";
import { sourcesFor } from "./aim.js";
import { isSource, spotFlags } from "./flags.js";
import { peelAmbientLight } from "./marker.js";
import { scheduleOverlay } from "./overlay.js";

/*
 * Re-aim queue: at most one pass per frame (host/frame/schedule.js).
 *
 * `now`: re-aim at once. Used from refresh hooks (a dragged target, a moving
 * token), which run while the canvas applies its render flags, before
 * perception and the render. Queued for the next frame instead, the re-aim ran
 * after perception had been applied for that frame: the light's source was
 * rebuilt but lighting refreshed a frame later, every frame of the drag, so
 * the pool flickered and its shadows jumped.
 */
const pendingTargets = new Set();

export function reaimFor(targetId, now = false) {
  pendingTargets.add(targetId);
  if (now) { flushReaim(); return; }
  nextFrame("spot.reaim", flushReaim);
}

function flushReaim() {
  if (!pendingTargets.size) return;
  const lights = [...pendingTargets].flatMap(id => sourcesFor(id));
  pendingTargets.clear();
  rebuildLights(lights, "spot.reaim", peelAmbientLight);
  scheduleOverlay();
}

/*
 * Sweeping spotlights: work in every frame while any exists, re-aiming them at
 * the Quality setting's motion pace (every frame at Highest).
 */
const sweep = { frames: null, last: 0 };

export function installSweeps() {
  sweep.frames = everyFrame("update", "spot.sweep", sweepTick);
}
function sweepingLights() {
  return (canvas.lighting?.placeables ?? []).filter(l => !l.isPreview && isSource(l.document) && (Number(spotFlags(l.document)?.sweep?.speed) || hasMotion(l.document)));
}
function sweepTick() {
  const now = performance.now();
  if (now - sweep.last < quality().motionMs) return;
  sweep.last = now;
  const lights = sweepingLights();
  if (!lights.length) { stopSweeps(); return; }
  rebuildLights(lights, "spot.sweep", peelAmbientLight);
  scheduleOverlay();
}
export function updateSweeps() {
  if (sweepingLights().length) sweep.frames.start();
  else stopSweeps();
}
export function stopSweeps() {
  sweep.frames.stop();
}
