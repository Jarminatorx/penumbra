// How much of each grid cell a set of polygons covers. Counting cells by their middles moves in steps: a one-square
// doorway is two cells wide, so the light through a closing door would drop in two jumps.

import { cellX, cellY, insideGrid } from "./grid-cells.js";

// Less of a cell than this is a sliver from rounding along a wall.
export const MIN_COVER = 0.02;

// Whether a segment passes through a cell, its outer MIN_COVER left out: a wall along the cell's side doesn't.
function crossesCell(grid, s, i, j) {
  const half = grid.cell * (0.5 - MIN_COVER), dx = s.bx - s.ax, dy = s.by - s.ay;
  let t0 = 0, t1 = 1;
  for (const [from, d, mid] of [[s.ax, dx, cellX(grid, i)], [s.ay, dy, cellY(grid, j)]]) {
    if (d === 0) { if (Math.abs(from - mid) >= half) return false; continue; }
    const a = (mid - half - from) / d, b = (mid + half - from) / d;
    t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
  }
  return t0 < t1;
}

// Marks the cells a wall passes through. Light on one side of it must not count for a middle on the other.
export function markCut(grid, s, i, j) {
  if (insideGrid(grid, i, j) && crossesCell(grid, s, i, j)) grid.cut[j * grid.w + i] = 1;
}

// Adds one row's stretch of an edge, from x to x2 (cells) with signed height d: each cell gets its share of the area
// to the edge's right, and the cell after it the rest, so a running sum along the row gives the area covered.
function addStretch(acc, row, x, x2, d) {
  const lo = Math.min(x, x2), hi = Math.max(x, x2), first = Math.floor(lo), last = Math.max(first, Math.ceil(hi) - 1);
  if (first === last) {
    const mid = (lo + hi) / 2 - first;
    acc[row + first] += d * (1 - mid); acc[row + first + 1] += d * mid;
    return;
  }
  const perCell = d / (hi - lo);
  for (let i = first; i <= last; i++) {
    const a = Math.max(lo, i), b = Math.min(hi, i + 1), part = perCell * (b - a), mid = (a + b) / 2 - i;
    acc[row + i] += part * (1 - mid); acc[row + i + 1] += part * mid;
  }
}

function addEdge(acc, { w, h }, [ax, ay, bx, by]) {
  if (ay === by) return;
  const down = by > ay, x0 = down ? ax : bx, y0 = down ? ay : by, y1 = down ? by : ay;
  const slope = (bx - ax) / (by - ay), inRow = x => Math.min(w, Math.max(0, x));
  for (let r = Math.max(0, Math.floor(y0)); r < Math.min(h, Math.ceil(y1)); r++) {
    const a = Math.max(y0, r), b = Math.min(y1, r + 1);
    addStretch(acc, r * (w + 2), inRow(x0 + (a - y0) * slope), inRow(x0 + (b - y0) * slope), down ? b - a : a - b);
  }
}

// The share of each cell (0–1) inside the polygons, which lie within the grid: outer rings and holes wound opposite
// ways, as Clipper gives them.
// `middles` (litCells of the same polygons) answers for the cells a wall passes through.
export function coverage(grid, polys, middles) {
  const { rect, cell, w, h, cut } = grid, acc = new Float64Array((w + 2) * h), out = new Float32Array(w * h);
  const toX = x => (x - rect.x) / cell, toY = y => (y - rect.y) / cell;
  for (const p of polys) for (let i = 0; i < p.length; i += 2) {
    const j = (i + 2) % p.length;
    addEdge(acc, grid, [toX(p[i]), toY(p[i + 1]), toX(p[j]), toY(p[j + 1])]);
  }
  for (let r = 0; r < h; r++) {
    let sum = 0;
    for (let i = 0; i < w; i++) {
      const c = r * w + i;
      sum += acc[r * (w + 2) + i];
      const share = Math.min(1, Math.abs(sum));
      out[c] = cut[c] ? middles[c] : share < MIN_COVER ? 0 : share;
    }
  }
  return out;
}

// How far (cells) each covered cell's middle lies from the lit ground: none when it's half covered or more.
export const edgeSeed = cover => cover.map(v => (v > 0 && v < 0.5 ? 0.5 - v : 0));
