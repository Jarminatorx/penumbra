/**
 * Moving lights with keys (0.52.6). Core moves tokens and tiles with WASD / the arrows, but on the Lighting layer
 * those keys only pan the canvas. Here, with lights selected on the Lighting layer:
 * - ordinary lights, spotlights' lamps and targets: moved one step per press (held: repeats), the step following the
 *   Light snapping setting (as core: half a square; fine: a quarter; finer and free: an eighth), snapped as a drag
 *   would be; Alt: a whole square. A spotlight's target stays put unless it's selected too (the beam re-aims).
 * - directional lights: left / right turn them (ROTATE_STEP; Alt: ROTATE_STEP_ALT), up / down raise or lower their
 *   altitude (ALTITUDE_STEP; Alt: ALTITUDE_STEP_ALT), as Q / E.
 * Presses are gathered and saved together at most every FLUSH_MS (one update for every light), so holding a key
 * doesn't save a light dozens of times a second. Nothing selected (or another layer): the key passes on (core pans).
 * Shift + WASD stays core's (turning to face).
 */

import { normalAltitude } from "./flag-schema.js";

const ROTATE_STEP = 5, ROTATE_STEP_ALT = 15, ALTITUDE_STEP_ALT = 15;
export const ALTITUDE_STEP = 5, FLUSH_MS = 80;

/** One key step in px for a Light snapping mode ("core", "fine", "finer", "free") on a grid of `size` px; Alt: a whole square. */
export function keyStep(mode, size, alt = false) {
  if (alt) return size;
  return size / (mode === "core" ? 2 : mode === "fine" ? 4 : 8);
}

/**
 * Where a light goes for one press: { x, y } from `from`, `dir` ([dx, dy], each -1, 0 or 1), snapped by `snap`
 * (point → point; none for "free": whole pixels).
 */
export function stepPoint(from, dir, { mode, size, alt, snap }) {
  const s = keyStep(mode, size, alt);
  const p = { x: from.x + dir[0] * s, y: from.y + dir[1] * s };
  if (mode === "free" && !alt) return { x: Math.round(p.x), y: Math.round(p.y) };
  const q = typeof snap === "function" ? snap(p) : null;
  // A snap that would undo the step (a lattice coarser than it): keep the step.
  if (!q || !Number.isFinite(q.x) || !Number.isFinite(q.y) || (q.x === from.x && q.y === from.y)) return { x: Math.round(p.x * 1e4) / 1e4, y: Math.round(p.y * 1e4) / 1e4 };
  return { x: q.x, y: q.y };
}

/** A directional light for one press: { rotation, altitude } (rotation 0–360; altitude within its limits). */
export function stepDirectional(from, dir, alt = false) {
  const r = ((Number(from.rotation) || 0) + dir[0] * (alt ? ROTATE_STEP_ALT : ROTATE_STEP)) % 360;
  const a = normalAltitude(normalAltitude(from.altitude) - dir[1] * (alt ? ALTITUDE_STEP_ALT : ALTITUDE_STEP));
  return { rotation: (r + 360) % 360, altitude: a };
}

/**
 * The key handler. deps: { isDirectional(doc), altitudeOf(doc), rotationOf(doc) (an orbiting light: where it is now), snapMode(), snap(point), size(), update(updates),
 * controlled(), active(), flagPath } (all functions but flagPath). Returns { press(dir, alt) → boolean, flush() }.
 */
export function keyMover(deps) {
  const pending = new Map();   // id → { x, y } or { rotation, altitude }
  let timer = null;
  const flush = () => {
    timer = null;
    if (!pending.size) return;
    const updates = [];
    for (const [id, v] of pending) {
      if ("rotation" in v) updates.push({ _id: id, rotation: v.rotation, [deps.flagPath]: v.altitude });
      else updates.push({ _id: id, x: v.x, y: v.y });
    }
    pending.clear();
    deps.update(updates);
  };
  const press = (dir, alt = false) => {
    if (!deps.active()) return false;
    const docs = deps.controlled().filter(d => d && !d.locked);
    if (!docs.length) return false;
    const mode = deps.snapMode(), size = deps.size();
    for (const d of docs) {
      const was = pending.get(d.id);
      if (deps.isDirectional(d)) {
        pending.set(d.id, stepDirectional(was ?? { rotation: deps.rotationOf(d), altitude: deps.altitudeOf(d) }, dir, alt));
      } else {
        pending.set(d.id, stepPoint(was ?? { x: d.x, y: d.y }, dir, { mode, size, alt, snap: deps.snap }));
      }
    }
    timer ??= setTimeout(flush, FLUSH_MS);
    return true;
  };
  return { press, flush, pending };
}
