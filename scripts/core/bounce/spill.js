// Light spill over low walls. Areas are cut at every wall whatever its height, so a box with low walls that no light
// lands in got nothing. Some of the lift just outside a wall lower than the lamp now falls in over it, evenly.

import { cellX, cellY, insideGrid } from "./grid-cells.js";
import { SIMPLE } from "./simple.js";

// The most that falls in, as a share of the lift outside: walls of no height all round.
export const SPILL = 0.5;
// Less than this share: nothing.
const MIN_SHARE = 0.01;

/** How open the way over a wall is, 0 (as tall as the lamp, or no Top) to 1 (no height). `z` null: the lamp has no height. */
export function openOver(top, { z, floor }) {
  if (z === null || !(top < z)) return 0;
  return Math.min(1, (z - top) / (z - floor));
}

function areaUnder(grid, ids, x, y) {
  const i = Math.floor((x - grid.rect.x) / grid.cell), j = Math.floor((y - grid.rect.y) / grid.cell);
  return insideGrid(grid, i, j) ? { id: ids[j * grid.w + i], x: cellX(grid, i), y: cellY(grid, j) } : { id: 0 };
}

/**
 * The stretches of wall with a Top between two areas, about a cell long: { sides: [{ id, x, y }, { id, x, y }], len, top },
 * id an area's index + 1, x and y the cell beside the wall.
 */
export function lowWalls({ grid, ids, walls }) {
  const out = [];
  for (const w of walls) {
    const dx = w.bx - w.ax, dy = w.by - w.ay, len = Math.hypot(dx, dy);
    if (!Number.isFinite(w.top) || !(len > 0)) continue;
    // A cell whose middle is on the wall's other side is never this far off.
    const off = 0.75 * grid.cell / len, n = Math.max(1, Math.round(len / grid.cell));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n, x = w.ax + dx * t, y = w.ay + dy * t;
      const a = areaUnder(grid, ids, x - dy * off, y + dx * off), b = areaUnder(grid, ids, x + dy * off, y - dx * off);
      if (a.id && b.id && a.id !== b.id) out.push({ sides: [a, b], len: len / n, top: w.top });
    }
  }
  return out;
}

// The circle a light's lifts end at, [x, y, radius], or null: a spotlight's tint ends with its reach map.
function endOf(e) {
  if (e.fade[2] > 0) return e.fade;
  return e.isTint ? null : [e.own[0], e.own[1], e.own[3]];
}

const outlines = new WeakMap();
function outlineOf(area) {
  let sum = outlines.get(area);
  if (sum === undefined) {
    const p = area.outer;
    sum = 0;
    for (let i = 0; i < p.length; i += 2) { const j = (i + 2) % p.length; sum += Math.hypot(p[j] - p[i], p[j + 1] - p[i + 1]); }
    outlines.set(area, sum);
  }
  return sum;
}

/**
 * One light's lifts over the low walls round each area, from its own `entries`. Each side of an area counts by its
 * length and how open it is. One step only: an area lit by spill spills nothing on.
 */
export function spillOver({ entries, walls, heights, areas, g }) {
  if (heights.z === null || !entries.length) return [];
  const own = new Map(entries.map(e => [e.areaId, e])), into = new Map(), end = endOf(entries[0]);
  for (const w of walls) {
    if (end && Math.hypot(w.sides[0].x - end[0], w.sides[0].y - end[1]) > end[2]) continue;
    const open = openOver(w.top, heights);
    if (!open) continue;
    for (const [from, to] of [w.sides, [w.sides[1], w.sides[0]]]) {
      const e = own.get(from.id);
      const reach = e ? Math.pow(e.nearMap ? e.nearMap.at(from.x, from.y) : 1, e.near || 1) : 0;
      if (!(reach > 0)) continue;
      const sum = into.get(to.id) ?? { share: 0, lift: 0, from: e };
      sum.share += open * w.len * reach;
      sum.lift += open * w.len * reach * e.lift;
      into.set(to.id, sum);
    }
  }
  const out = [];
  for (const [id, sum] of into) {
    const area = areas[id - 1], k = SPILL * Math.min(1 / outlineOf(area), 1 / sum.share), share = k * sum.share, lift = k * sum.lift;
    if (share < MIN_SHARE || (own.get(id)?.lift ?? 0) >= lift) continue;
    out.push(spillEntry(sum.from, { id, area, share, lift, g }));
  }
  return out;
}

// As the entry outside, that much weaker. It has no reach map, so a lamp's ends at its radius by its fade.
function spillEntry(e, { id, area, share, lift, g }) {
  const own = e.isTint ? [...e.own.slice(0, 3), e.own[3] * share] : e.own;
  const end = endOf(e), fade = end && end !== e.fade ? [...end, SIMPLE.tintFadeFrom] : e.fade;
  return { ...e, key: `spill|${e.light}|${id}`, area, areaId: id, polys: area.polys, lift, cap: e.cap * share, own, fade, near: 0, nearMap: null, share: 0, squares: area.area / (g * g) };
}
