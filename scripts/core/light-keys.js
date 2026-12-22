// Arrow keys and WASD move the lights selected on the Lighting layer, where core only pans the canvas.
// Presses gather and save together at most every FLUSH_MS; Shift + WASD stays core's.

import { normalAltitude } from "./flag-schema.js";

const ROTATE_STEP = 5, ROTATE_STEP_ALT = 15, ALTITUDE_STEP_ALT = 15;
export const ALTITUDE_STEP = 5, FLUSH_MS = 80;

// One key step in px for a Light snapping mode ("core", "fine", "finer", "free"); Alt steps a whole square.
export function keyStep(mode, size, alt = false) {
  if (alt) return size;
  return size / (mode === "core" ? 2 : mode === "fine" ? 4 : 8);
}

// `dir` is [dx, dy], each -1, 0 or 1; `snap` maps point → point and is absent for "free" (whole pixels).
export function stepPoint(from, dir, { mode, size, alt, snap }) {
  const s = keyStep(mode, size, alt);
  const p = { x: from.x + dir[0] * s, y: from.y + dir[1] * s };
  if (mode === "free" && !alt) return { x: Math.round(p.x), y: Math.round(p.y) };
  const q = typeof snap === "function" ? snap(p) : null;
  // A snap lattice coarser than the step would undo the move, so the step stands.
  if (!q || !Number.isFinite(q.x) || !Number.isFinite(q.y) || (q.x === from.x && q.y === from.y)) return { x: Math.round(p.x * 1e4) / 1e4, y: Math.round(p.y * 1e4) / 1e4 };
  return { x: q.x, y: q.y };
}

// Left / right turn a directional light, up / down change its altitude; Alt takes the larger steps.
export function stepDirectional(from, dir, alt = false) {
  const r = ((Number(from.rotation) || 0) + dir[0] * (alt ? ROTATE_STEP_ALT : ROTATE_STEP)) % 360;
  const a = normalAltitude(normalAltitude(from.altitude) - dir[1] * (alt ? ALTITUDE_STEP_ALT : ALTITUDE_STEP));
  return { rotation: (r + 360) % 360, altitude: a };
}

// deps: { isDirectional(doc), altitudeOf(doc), rotationOf(doc), snapMode(), snap(point), size(), update(updates), controlled(), active(), flagPath }.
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
