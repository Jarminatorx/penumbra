import { wrapPath } from "../../host/lifecycle/wrap.js";
import { previewedSetting } from "../../host/settings/values.js";

// "fine" adds quarter-square points to core's half squares, "finer" eighths, "free" whole pixels; Shift drags freely, as in core.
export function snapLights() {
  wrapPath("foundry.canvas.layers.LightingLayer.prototype.getSnappedPoint", function (wrapped, point, ...args) {
    // libWrapper requires the chained call; pasting lights calls this too.
    const core = wrapped(point, ...args);
    const mode = snapMode();
    if (mode === "core" || !point) return core;
    if (mode === "free") return { x: Math.round(point.x), y: Math.round(point.y) };
    const M = CONST.GRID_SNAPPING_MODES, grid = canvas.grid;
    if (!M || !grid || grid.isGridless || typeof grid.getSnappedPoint !== "function") return core;
    return fineAt(grid, grid._penumbraOrigSnap ?? grid.getSnappedPoint, point, mode);
  }, "lights snap as in core");
  // Core's light drag snaps on the grid itself and never asks the layer, so the grid's snapping is swapped during a drag.
  for (const m of ["_onDragLeftMove", "_onDragLeftDrop"]) {
    wrapPath(`foundry.canvas.placeables.AmbientLight.prototype.${m}`, function (wrapped, ...args) {
      return withLightSnap(() => wrapped(...args));
    }, "dragged lights snap as in core");
  }
}

// Vertices of a grid 4 or 8 times as fine: v14 snaps centres and vertices at resolution 2 to half squares.
function fineSnap(mode) {
  const M = CONST.GRID_SNAPPING_MODES;
  return { mode: M.VERTEX, resolution: mode === "finer" ? 8 : 4 };
}

// Square grids step from the square's centre: core's VERTEX snap at resolution 4 adds token-corner modes and lands lights between lines.
function fineAt(grid, snap, point, mode) {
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

// The settings window's unsaved choice applies while the window is open.
export function snapMode() {
  return previewedSetting("lightConfig.dragSnap");
}

// Swaps the grid's getSnappedPoint for the length of fn.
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
