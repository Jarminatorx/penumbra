import { rebuildLights } from "../../../host/scene/light-events.js";
import { quality } from "../../../host/settings/quality.js";
import { everyFrame, nextFrame } from "../../../host/frame/schedule.js";
import { hasMotion } from "../../animate/motion.js";
import { sourcesFor } from "./aim.js";
import { isSource, spotFlags } from "./flags.js";
import { peelAmbientLight } from "./marker.js";
import { scheduleOverlay } from "./overlay.js";

// At most one re-aim pass per frame.
// `now` serves refresh hooks, which run before perception: a re-aim queued for the next frame lights a frame late and flickers.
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

// Sweeping spotlights re-aim at the Quality setting's motion pace.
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
