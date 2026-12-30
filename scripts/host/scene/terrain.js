// The one file that names Heightmaps, an optional module: the ground of a level, for light to fall on.

const HEIGHTMAPS = "heightmaps";

// { x0, y0, cell, cols, rows, h, floor, max, tolerance }: px for the grid, scene units for heights. The same object until the
// ground or maxCells changes. Null without Heightmaps, on a level with no heightmap, and until its pictures have loaded.
export function terrainOf(level, maxCells) {
  const heightmaps = game.modules.get(HEIGHTMAPS);
  return (heightmaps?.active && heightmaps.api?.ground?.({ level, maxCells })) || null;
}

export function onTerrainChanged(listener) {
  Hooks.on("heightmaps.terrainChanged", listener);
}
