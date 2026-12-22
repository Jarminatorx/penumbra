export const insideGrid = (grid, i, j) => i >= 0 && j >= 0 && i < grid.w && j < grid.h;

export const cellX = (grid, i) => grid.rect.x + (i + 0.5) * grid.cell;
export const cellY = (grid, j) => grid.rect.y + (j + 0.5) * grid.cell;
