import { MODULE_ID } from "../../core/ids.js";
import { wrapPath } from "../../host/wrap.js";

/**
 * Snapping while dragging lights: core snaps to grid corners and centres
 * (half a square); "fine" adds the points between (a quarter square),
 * "finer" an eighth, "free" none (whole pixels). Shadows move in smaller
 * steps. Shift still drags freely, as in core.
 */
export function snapLights() {
  wrapPath("foundry.canvas.layers.LightingLayer.prototype.getSnappedPoint", function (wrapped, point, ...args) {
    // Always chain (libWrapper requires it; pasting lights calls this too), then refine.
    const core = wrapped(point, ...args);
    const mode = snapMode();
    if (mode === "core" || !point) return core;
    if (mode === "free") return { x: Math.round(point.x), y: Math.round(point.y) };
    const M = CONST.GRID_SNAPPING_MODES, grid = canvas.grid;
    if (!M || !grid || grid.isGridless || typeof grid.getSnappedPoint !== "function") return core;
    return fineAt(grid, grid._penumbraOrigSnap ?? grid.getSnappedPoint, point, mode);
  }, "lights snap as in core");
  // 0.48: core's light drag doesn't ask the layer (AmbientLight#_onDragLeftMove moves its copies with
  // \`shape.move(…, { snap })\`, which snaps on the grid itself), so the wrapper above never ran while dragging. While
  // a light is dragged or dropped, the grid's own snapping is ours (Shift: core passes snap off, nothing is asked).
  for (const m of ["_onDragLeftMove", "_onDragLeftDrop"]) {
    wrapPath(`foundry.canvas.placeables.AmbientLight.prototype.${m}`, function (wrapped, ...args) {
      return withLightSnap(() => wrapped(...args));
    }, "dragged lights snap as in core");
  }
}

/**
 * The grid snapping for "fine" (a quarter square) and "finer" (an eighth): the vertices of a grid 4 or 8 times as
 * fine. (0.48 asked for centres and vertices at resolution 2: v14 snaps those to half squares, as core already did.)
 */
function fineSnap(mode) {
  const M = CONST.GRID_SNAPPING_MODES;
  return { mode: M.VERTEX, resolution: mode === "finer" ? 8 : 4 };
}

/**
 * A point snapped for "fine" / "finer" (0.50.27). Square grids: steps of a quarter (an eighth) of a square, counted
 * from the middle of the square it's in (core's own CENTER snap), so the grid's lines and centres are always among
 * them. (Core's VERTEX snap at resolution 4 also takes token-corner modes, which a light has no size for: lights
 * landed between the lines.) Other grids: core's vertices at that resolution.
 */
export function fineAt(grid, snap, point, mode) {
  const M = CONST.GRID_SNAPPING_MODES;
  const square = grid.isSquare ?? (grid.type === (CONST.GRID_TYPES?.SQUARE ?? 1));
  const size = Number(grid.size) || 0;
  if (!square || !(size > 0) || M?.CENTER === undefined) return snap.call(grid, point, fineSnap(mode));
  const c = snap.call(grid, point, { mode: M.CENTER });
  if (!Number.isFinite(c?.x) || !Number.isFinite(c?.y)) return snap.call(grid, point, fineSnap(mode));
  const step = size / (mode === "finer" ? 8 : 4);
  const at = (v, o) => Math.round((o + Math.round((v - o) / step) * step) * 1e4) / 1e4;
  return { x: at(point.x, c.x), y: at(point.y, c.y) };
}

/*
 * The snapping in the settings window applies at once (0.50.27): while the window is open, its choice is used for
 * dragging (this client); Save Changes keeps it, closing without saving puts it back.
 */
let pendingSnap = null;
export function snapMode() {
  if (pendingSnap) return pendingSnap;
  return game.settings.get(MODULE_ID, "lightConfig.dragSnap");
}
export function watchSnapSetting(root) {
  const sel = root?.querySelector?.(`[name="${MODULE_ID}.lightConfig.dragSnap"]`);
  if (!sel || sel._pnSnapWatch) return;
  sel._pnSnapWatch = true;
  sel.addEventListener("change", () => { pendingSnap = sel.value || null; });
}

/** The grid's getSnappedPoint as the light snapping setting says, for the length of fn (then put back). */
function withLightSnap(fn) {
  const mode = snapMode();
  const grid = canvas?.grid;
  if (mode === "core" || !grid || grid.isGridless || typeof grid.getSnappedPoint !== "function" || grid._penumbraSnapping) return fn();
  const own = Object.prototype.hasOwnProperty.call(grid, "getSnappedPoint");
  const orig = grid.getSnappedPoint;
  const M = CONST.GRID_SNAPPING_MODES;
  grid._penumbraSnapping = true;
  grid._penumbraOrigSnap = orig;
  grid.getSnappedPoint = function (point, behavior, ...rest) {
    if (!point) return orig.call(this, point, behavior, ...rest);
    if (mode === "free") return { x: Math.round(point.x), y: Math.round(point.y) };
    if (!M) return orig.call(this, point, behavior, ...rest);
    return fineAt(this, orig, point, mode);
  };
  try { return fn(); }
  finally {
    if (own) grid.getSnappedPoint = orig; else delete grid.getSnappedPoint;
    delete grid._penumbraSnapping;
    delete grid._penumbraOrigSnap;
  }
}

/** The settings window closed, saved or unsaved: the saved snapping applies again. */
export function forgetPendingSnap() {
  pendingSnap = null;
}
