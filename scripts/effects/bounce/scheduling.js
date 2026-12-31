import { edgesMovedAt } from "../../host/walls/edge-clock.js";
import { FLAGS } from "../../core/flag-schema.js";
import { readFlag } from "../../host/scene/flags.js";
import { lightType } from "../../host/scene/lights.js";
import { quality } from "../../host/settings/quality.js";
import { later } from "../../host/frame/schedule.js";
import { worldGet } from "./config.js";
import { resetSimple } from "./draw.js";
import { rebuildSimple } from "./plan.js";
import { FEATURE } from "./state.js";
import { errorOnce } from "../../core/report.js";
import { isRunning } from "../../host/lifecycle/feature.js";

// Rebuild at most this often (ms): moving lights ask many times a second. An orbiting directional light plans only every
// orbitBounceMs: its patches creep, and the bounce catches up in steps.
export const throttle = () => quality().bounceMs;
const orbitThrottle = () => quality().orbitBounceMs;
const isOrbiting = doc => { const o = readFlag(doc, FLAGS.directional)?.orbit; return !!o && o !== "off"; };
export const gapOf = (doc, isPreview = false) => (doc && !isPreview && lightType(doc) === "directional" && isOrbiting(doc) ? orbitThrottle() : throttle());

// `instant`: the plan that waits shows at once, with no glide.
export const state = { timer: null, timerGap: 0, last: 0, movingUntil: 0, settleTimer: null, instant: false };

function plan() {
  const instant = state.instant;
  state.instant = false;
  if (!canvas?.ready || !canvas.lighting) return;
  // The world switch works live, with no reload.
  if (worldGet("enabled") === false) { resetSimple(); return; }
  try { rebuildSimple({ instant, wallsBusy: wallsBusyFor() > 0, onKept: waitForWalls, onLate: source => schedule(gapOf(source.object?.document, source.isPreview)) }); }
  catch (err) { errorOnce("bounce.plan", `bounce | failed to plan the bounce`, err); }
}

// Walls moving, whatever moves them: planned again as they move (throttled), the lifts easing between plans.
// The edge clock gives both signals: wall documents or a door module's edges changing, and edges changed in place.
const WALLS_SETTLE_MS = 300;
export function wallsMoving() {
  state.movingUntil = performance.now() + WALLS_SETTLE_MS;
  schedule();
}
// How long until the walls count as still (0: still).
export function wallsBusyFor(now = performance.now()) {
  return Math.max(0, state.movingUntil - now, edgesMovedAt() + WALLS_SETTLE_MS - now);
}
export function waitForWalls() {
  if (state.settleTimer) return;
  state.settleTimer = later("bounce.wallsSettled", Math.max(16, wallsBusyFor()) + 20, () => {
    state.settleTimer = null;
    if (wallsBusyFor() > 0) { waitForWalls(); return; }
    state.movingUntil = 0;
    schedule();
  });
}

// A light's Bounce look changed on its sheet: planned and shown at once, since a glide reads as lag. False when Bounce is off.
export function lookChanged() {
  if (!isRunning(FEATURE)) return false;
  schedule(0, { instant: true });
  return true;
}

function cancelPlan() {
  if (state.timer) state.timer.cancel();
  state.timer = null;
}

// Plans at once, in place of any plan that waits.
export function planNow() {
  cancelPlan();
  plan();
}

export function cancelPending() {
  cancelPlan();
  if (state.settleTimer) state.settleTimer.cancel();
  state.settleTimer = null;
  state.movingUntil = 0;
  state.instant = false;
}

export function schedule(gap = throttle(), { instant = false } = {}) {
  if (!isRunning(FEATURE)) return;
  state.instant ||= instant;
  if (state.timer) {
    // A faster request wins (a light moved while an orbit step waits).
    if (gap >= state.timerGap) return;
    cancelPlan();
  }
  const wait = Math.max(0, gap - (Date.now() - state.last));
  state.timerGap = gap;
  state.timer = later("bounce.plan", wait, () => {
    state.timer = null;
    state.last = Date.now();
    plan();
  });
}
