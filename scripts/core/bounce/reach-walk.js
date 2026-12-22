import { insideGrid } from "./grid-cells.js";

// A binary min-heap of cells keyed by distance.
class CellHeap {
  constructor(capacity) {
    this.cells = new Int32Array(capacity);
    this.keys = new Float32Array(capacity);
    this.size = 0;
  }

  grow() {
    const cells = new Int32Array(this.cells.length * 2), keys = new Float32Array(this.keys.length * 2);
    cells.set(this.cells); keys.set(this.keys);
    this.cells = cells; this.keys = keys;
  }

  swap(a, b) {
    const { cells, keys } = this;
    [cells[a], cells[b]] = [cells[b], cells[a]];
    [keys[a], keys[b]] = [keys[b], keys[a]];
  }

  push(c, d) {
    if (this.size >= this.cells.length) this.grow();
    let i = this.size++;
    this.cells[i] = c; this.keys[i] = d;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p] <= this.keys[i]) break;
      this.swap(p, i);
      i = p;
    }
  }

  smallestOf(i) {
    const { keys, size } = this, l = 2 * i + 1, r = l + 1;
    let m = i;
    if (l < size && keys[l] < keys[m]) m = l;
    if (r < size && keys[r] < keys[m]) m = r;
    return m;
  }

  pop() {
    const c = this.cells[0], d = this.keys[0];
    this.size--;
    this.cells[0] = this.cells[this.size]; this.keys[0] = this.keys[this.size];
    let i = 0;
    for (;;) {
      const m = this.smallestOf(i);
      if (m === i) break;
      this.swap(m, i);
      i = m;
    }
    return [c, d];
  }
}

function sideOpen({ w, right, down }, c, di, dj) {
  if (di === 1) return !right[c];
  if (di === -1) return (c % w) > 0 && !right[c - 1];
  if (dj === 1) return !down[c];
  return c >= w && !down[c - w];
}

// Orthogonal steps need no wall between; a diagonal needs one of its two L paths clear.
function stepOpen(grid, c, di, dj) {
  if (!di || !dj) return sideOpen(grid, c, di, dj);
  const viaX = sideOpen(grid, c, di, 0) && sideOpen(grid, c + di, 0, dj);
  const viaY = sideOpen(grid, c, 0, dj) && sideOpen(grid, c + dj * grid.w, di, 0);
  return viaX || viaY;
}

// The 8 neighbours as (di, dj) pairs, row by row.
const STEPS = new Int8Array([-1, -1, 0, -1, 1, -1, -1, 0, 1, 0, -1, 1, 0, 1, 1, 1]);

function stepFrom(grid, { dist, heap }, c, d) {
  const { w } = grid, i = c % w, j = (c - i) / w;
  for (let k = 0; k < STEPS.length; k += 2) {
    const di = STEPS[k], dj = STEPS[k + 1], ni = i + di, nj = j + dj;
    if (!insideGrid(grid, ni, nj) || !stepOpen(grid, c, di, dj)) continue;
    const nc = nj * w + ni, nd = d + (di && dj ? Math.SQRT2 : 1);
    if (nd < dist[nc]) { dist[nc] = nd; heap.push(nc, nd); }
  }
}

function walkFrom(grid, src, seed) {
  const n = grid.w * grid.h;
  const walk = { dist: new Float32Array(n).fill(Infinity), heap: new CellHeap(n * 2 + 16) };
  for (let c = 0; c < n; c++) {
    if (!src[c]) continue;
    const d0 = seed ? seed[c] : 0;
    walk.dist[c] = d0; walk.heap.push(c, d0);
  }
  return walk;
}

// Each cell's distance (cells) from the nearest source cell, walking to its 8 neighbours and never across a wall
// (Dijkstra). `seed` gives each source cell a starting distance in cells (a lamp's straight-line distance where it
// sees), else 0.
export function walkDistances(grid, src, seed, maxDist) {
  const walk = walkFrom(grid, src, seed);
  while (walk.heap.size > 0) {
    const [c, d] = walk.heap.pop();
    if (d > walk.dist[c]) continue;
    // Past maxDist (px) it's as good as nothing: stop there (a lamp's map stays local and cheap).
    if (d * grid.cell > maxDist) continue;
    stepFrom(grid, walk, c, d);
  }
  return walk.dist;
}
