// Light spill over low walls. Areas are cut at every wall whatever its height, so a box with low walls that no light
// lands in got nothing. Some of the lift just outside a wall the light shines over now falls in, evenly.

import { cellX, cellY, insideGrid } from "./grid-cells.js";
import { SIMPLE } from "./simple.js";

// How the share that falls in drops with a wall's height: 1 − height ^ SPILL_CURVE, the height as a share of the lamp's.
// Very low walls let in almost all of the shade outside, so a box does not jump as its walls sink and light lands in it.
export const SPILL_CURVE = 2;
// Less than this share: nothing.
const MIN_SHARE = 0.01;

const shareAt = height => 1 - Math.pow(Math.min(1, Math.max(0, height)), SPILL_CURVE);

/**
 * How a lamp shines over walls, or null for one with no height: { z, share(top, area) }, share 0 (a wall as tall as the
 * lamp, or with no Top) to 1. A roof under `z` keeps the light out.
 */
export const overLamp = ({ z, floor }) => (z === null ? null : { z, share: top => (top < z ? shareAt((top - floor) / (z - floor)) : 0) });

// The share of (shadow + area's width) a wall's shadow takes at which nothing falls in: eight widths.
const SHUT_AT = 8 / 9;

/**
 * The same for a directional light, which has no height: the wall's shadow against the shadow and the area's width
 * together. A wide, shallow box is open; a deep one, or a light near the horizon, is not. `altitude` in degrees, `k` px a unit.
 */
export function overDirectional({ altitude, floor, k }) {
  const run = k / Math.tan(altitude * Math.PI / 180);
  return { z: Infinity, share(top, area) {
    const shadow = Math.max(0, top - floor) * run;
    return Number.isFinite(shadow) ? shareAt(shadow / (shadow + widthOf(area)) / SHUT_AT) : 0;
  } };
}

function areaUnder({ grid, ids, roofAt }, x, y) {
  const i = Math.floor((x - grid.rect.x) / grid.cell), j = Math.floor((y - grid.rect.y) / grid.cell);
  if (!insideGrid(grid, i, j)) return { id: 0 };
  const at = { id: ids[j * grid.w + i], x: cellX(grid, i), y: cellY(grid, j) };
  return { ...at, roof: roofAt ? roofAt(at.x, at.y) : Infinity };
}

/**
 * The stretches of wall with a Top between two areas, about a cell long: { sides: two of { id, x, y, roof }, len, top },
 * id an area's index + 1, x and y the cell beside the wall, roof the lowest roof over it (`roofAt(x, y)`, Infinity for none).
 */
export function lowWalls({ grid, ids, walls, roofAt = null }) {
  const out = [], place = { grid, ids, roofAt };
  for (const w of walls) {
    const dx = w.bx - w.ax, dy = w.by - w.ay, len = Math.hypot(dx, dy);
    if (!Number.isFinite(w.top) || !(len > 0)) continue;
    // A cell whose middle is on the wall's other side is never this far off.
    const off = 0.75 * grid.cell / len, n = Math.max(1, Math.round(len / grid.cell));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n, x = w.ax + dx * t, y = w.ay + dy * t;
      const a = areaUnder(place, x - dy * off, y + dx * off), b = areaUnder(place, x + dy * off, y - dx * off);
      if (a.id && b.id && a.id !== b.id) out.push({ sides: [a, b], len: len / n, top: w.top });
    }
  }
  return out;
}

// The circle a light's lifts end at, [x, y, radius], or null: a spotlight's tint ends with its reach map, and a directional light's lifts nowhere.
function endOf(e) {
  if (e.fade[2] > 0) return e.fade;
  return e.isTint || !(e.own[3] > 0) ? null : [e.own[0], e.own[1], e.own[3]];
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

// An area's width, were it a square.
const widthOf = area => 4 * area.area / outlineOf(area);

/**
 * One light's lifts over the low walls round each area, from its own `entries`. Each side of an area counts by its
 * length and by how the light shines `over` it (overLamp, overDirectional). One step only: an area lit by spill spills nothing on.
 */
export function spillOver({ entries, walls, over, areas, g }) {
  if (!over || !entries.length) return [];
  const own = new Map(entries.map(e => [e.areaId, e])), into = new Map(), end = endOf(entries[0]);
  for (const w of walls) {
    if (end && Math.hypot(w.sides[0].x - end[0], w.sides[0].y - end[1]) > end[2]) continue;
    for (const [from, to] of [w.sides, [w.sides[1], w.sides[0]]]) {
      const e = to.roof > over.z || to.roof === Infinity ? own.get(from.id) : null;
      const reach = e ? Math.pow(e.nearMap ? e.nearMap.at(from.x, from.y) : 1, e.near || 1) : 0;
      const open = reach > 0 ? over.share(w.top, areas[to.id - 1]) : 0;
      if (!(open > 0)) continue;
      const sum = into.get(to.id) ?? { share: 0, lift: 0, from: e };
      sum.share += open * w.len * reach;
      sum.lift += open * w.len * reach * e.lift;
      into.set(to.id, sum);
    }
  }
  const out = [];
  for (const [id, sum] of into) {
    const area = areas[id - 1], k = Math.min(1 / outlineOf(area), 1 / sum.share), share = k * sum.share, lift = k * sum.lift;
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
