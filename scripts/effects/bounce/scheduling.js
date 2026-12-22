import { edgesMovedAt } from "../../host/walls/edge-clock.js";
import { quality } from "../../host/settings/quality.js";
import { later } from "../../host/frame/schedule.js";
import { worldGet } from "./config.js";
import { resetSimple } from "./draw.js";
import { rebuildSimple } from "./plan.js";
import { FEATURE } from "./state.js";
import { errorOnce } from "../../core/report.js";
import { isRunning } from "../../host/lifecycle/feature.js";

/**
 * Rebuild at most this often (ms): moving lights ask many times a second.
 * Follows the Quality setting (250 ms at Lowest to 50 ms at Highest). An
 * orbiting directional light only every orbitBounceMs (1–4 s): its patches
 * creep, and the bounce catches up in steps.
 */
export const throttle = () => quality().bounceMs;
export const orbitThrottle = () => quality().orbitBounceMs;

/** `instant`: the plan that waits shows at once, with no glide. */
export const state = { timer: null, timerGap: 0, last: 0, movingUntil: 0, settleTimer: null, instant: false };

function plan() {
  const instant = state.instant;
  state.instant = false;
  if (!canvas?.ready || !canvas.lighting) return;
  // Switched off (live once started: no reload).
  if (worldGet("enabled") === false) { resetSimple(); return; }
  try { rebuildSimple({ instant, wallsBusy: wallsBusyFor() > 0, onKept: waitForWalls }); }
  catch (err) { errorOnce("bounce.plan", `bounce | failed to plan the bounce`, err); }
}

/*
 * Walls moving, whatever moves them (a door module, animated walls, a macro,
 * wall edits): planned again as they move (throttled), the lifts easing
 * between plans. Both signals come from the edge clock: wall documents or a
 * door module's edges changing, and an edge Soft Shadows met that had moved
 * or appeared (any module that changes edges in place).
 */
const WALLS_SETTLE_MS = 300;
export function wallsMoving() {
  state.movingUntil = performance.now() + WALLS_SETTLE_MS;
  schedule();
}
/** How long until the walls count as still (0: still now). */
export function wallsBusyFor(now = performance.now()) {
  return Math.max(0, state.movingUntil - now, edgesMovedAt() + WALLS_SETTLE_MS - now);
}
/** Plan again once the walls have settled. */
export function waitForWalls() {
  if (state.settleTimer) return;
  state.settleTimer = later("bounce.wallsSettled", Math.max(16, wallsBusyFor()) + 20, () => {
    state.settleTimer = null;
    if (wallsBusyFor() > 0) { waitForWalls(); return; }
    state.movingUntil = 0;
    schedule();
  });
}

/**
 * 0.53.7: a light's Bounce look changed on its sheet (Strength, Spread, Colour, Dim light): planned at once and shown
 * at once (no wait, no glide), nothing else rebuilt. Returns false when Bounce isn't running.
 */
export function lookChanged() {
  if (!isRunning(FEATURE)) return false;
  schedule(0, { instant: true });
  return true;
}

function cancelPlan() {
  if (state.timer) state.timer.cancel();
  state.timer = null;
}

/** Plans now, in place of any plan that waits. */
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
