import { quality } from "../settings/quality.js";

// The one file that names Heightmaps, an optional module: the ground of a level, for light to fall on.

const HEIGHTMAPS = "heightmaps";

// { x0, y0, cell, cols, rows, h, floor, max, tolerance }: px for the grid, scene units for heights. The same object until the
// ground or maxCells changes. Null without Heightmaps, on a level with no heightmap, and until its pictures have loaded.
export function terrainOf(level, maxCells) {
  const heightmaps = game.modules.get(HEIGHTMAPS);
  return (heightmaps?.active && heightmaps.api?.ground?.({ level, maxCells })) || null;
}

// The same at the detail of the Quality in force.
export const groundOf = level => (game.modules.get(HEIGHTMAPS)?.active ? terrainOf(level ?? canvas.level, quality().terrainCells) : null);

// The height of a field at a point, in scene units.
export function groundAt({ x0, y0, cell, cols, rows, h, floor }, x, y) {
  const i = Math.floor((x - x0) / cell), j = Math.floor((y - y0) / cell);
  return i < 0 || j < 0 || i >= cols || j >= rows ? floor : h[j * cols + i];
}

// A name for a field, for the keys of what is worked out from it.
const names = new WeakMap();
let fields = 0;
export function fieldId(field) {
  if (!names.has(field)) names.set(field, ++fields);
  return names.get(field);
}

export function onTerrainChanged(listener) {
  Hooks.on("heightmaps.terrainChanged", listener);
}
