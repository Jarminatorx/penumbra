// Simple bounce: each light gives an even lift to every area it reaches. Areas are the scene cut apart at every wall
// and doorway. Lift = Strength × Brightness × SIMPLE.gain × share ^ exp, capped.

import * as geo from "./geometry.js";
import { markCut } from "./coverage.js";
import { cellX, cellY, insideGrid } from "./grid-cells.js";
import { walkDistances } from "./reach-walk.js";
import { circle, cross } from "../polygon.js";

export const SIMPLE = {
  gain: 0.5,        // lift at Strength 1, Brightness 0.5, an area fully lit
  exp: 0.5,         // lit share's curve: a room lit through one small window still gets some
  cap: 0.6,         // the most one light may lift (a share of full light)
  fadeFrom: 0.5,    // lamps: full lift out to this share of their range, nothing at its edge
  cutWidth: 2,      // px: walls cut this wide; a wider cut leaves an unexplored strip along every wall
  extend: 2,        // px: walls cut a little past their ends (closes joints)
  minShare: 0.002,  // less of an area lit than this: no lift
  // Strength and Spread are 0–1 on the sheet, read on a curve (s²): the subtle end gets most of the slider.
  strengthMax: 0.625, // the lift's scale at Strength 1
  spreadMax: 1,       // Spread 1: the lift halves every 4 squares × this
  spreadMin: 0.2,     // Spread 0 still halves over 0.8 squares; shorter than the reach map's half-square cells shows as blobs
  edgeFirst: 2,       // lamps and spotlights fade their lift into shadow this many times faster (edges first)
  relCap: 0.625,    // the most a light's bounce may lift, as a share of its own light there: never brighter than the light
  spotEnd: 2,        // a spotlight's lift ends at this many times its radius,
  spotFadeFrom: 0.75, // fading over the last quarter of that; a lamp's cap ends its own at its radius
  tintFadeFrom: 0.8,  // a point light's Shadow Tint fades with its light's edge, over the last fifth of its radius at least
  circleSides: 48
};

const bboxOf = flat => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < flat.length; i += 2) {
    x0 = Math.min(x0, flat[i]); x1 = Math.max(x1, flat[i]); y0 = Math.min(y0, flat[i + 1]); y1 = Math.max(y1, flat[i + 1]);
  }
  return [x0, y0, x1, y1];
};

// The scene rect cut apart at the walls: each area { outer, holes, area, bbox, polys } (polys: outer and holes, even-odd).
export function simpleAreas({ rect, walls, Clipper }) {
  const box = [rect.x, rect.y, rect.x + rect.width, rect.y, rect.x + rect.width, rect.y + rect.height, rect.x, rect.y + rect.height];
  const cuts = geo.wallCuts(walls ?? [], SIMPLE.cutWidth, SIMPLE.extend);
  const out = cuts.length ? geo.cutAway([box], cuts, Clipper) : [box];
  return geo.pieces(out).filter(p => p.area > 1).map(p => ({ ...p, bbox: bboxOf(p.outer), polys: [p.outer, ...p.holes] }));
}

const outsideBox = (bbox, x, y) => x < bbox[0] || x > bbox[2] || y < bbox[1] || y > bbox[3];

export function areaAt(areas, x, y) {
  for (const a of areas) {
    if (outsideBox(a.bbox, x, y)) continue;
    if (geo.pointInPolygons(a.polys, x, y)) return a;
  }
  return null;
}

// Strength (0–1, the sheet's) as the lift's own scale.
export const strengthCurve = s => SIMPLE.strengthMax * Math.min(1, Math.max(0, Number(s) || 0)) ** 2;
// Spread (0–1) as the reach's scale (× REACH.half squares to halve), never quite 0.
export const spreadCurve = s => SIMPLE.spreadMin + (SIMPLE.spreadMax - SIMPLE.spreadMin) * Math.min(1, Math.max(0, Number(s) || 0)) ** 2;
export const DEFAULT_SPREAD = 0.5;

export function simpleLift(share, strength, gain) {
  return Math.min(SIMPLE.cap, Math.max(0, strength * gain * SIMPLE.gain * Math.pow(Math.max(0, share), SIMPLE.exp)));
}

export const REACH = { half: 4, maxCells: 65536 };

// How far (cells) from a cell's middle its wall line is kept (a point blends cells up to 1.5 away, 2 in the fallback).
export const LINE_REACH = 2;

// Both strictly on one side of a line: a point on the line is on neither, so a touch counts as a crossing.
const sameSide = (d1, d2) => (d1 > 0) === (d2 > 0) && d1 !== 0 && d2 !== 0;

// A test for one wall: whether the line from (ax, ay) to (bx, by) crosses it.
function wallCrossing(s) {
  const ex = s.bx - s.ax, ey = s.by - s.ay;
  return (ax, ay, bx, by) => {
    if (sameSide(cross(ex, ey, ax - s.ax, ay - s.ay), cross(ex, ey, bx - s.ax, by - s.ay))) return false;
    const lx = bx - ax, ly = by - ay;
    return !sameSide(cross(lx, ly, s.ax - ax, s.ay - ay), cross(lx, ly, s.bx - ax, s.by - ay));
  };
}

const outsideHalfTurn = (nx, ny) => ny < 0 || (ny === 0 && nx < 0);

// A wall line's normal, pointing into the half turn [0, π), as one of 63 angles. The offset is measured along that
// stored normal, so the shader's sides agree.
function storedNormal(ux, uy) {
  let nx = -uy, ny = ux;
  if (outsideHalfTurn(nx, ny)) { nx = -nx; ny = -ny; }
  const ang = Math.round(Math.atan2(ny, nx) / Math.PI * 63) % 63;
  return { ang, nx: Math.cos(ang / 63 * Math.PI), ny: Math.sin(ang / 63 * Math.PI) };
}

// Marks the wall between a cell and its right and lower neighbours where the wall crosses between their middles.
function markBlocked(grid, crossesWall, i, j) {
  const c = j * grid.w + i, x = cellX(grid, i), y = cellY(grid, j);
  if (i + 1 < grid.w && crossesWall(x, y, cellX(grid, i + 1), y)) grid.right[c] = 1;
  if (j + 1 < grid.h && crossesWall(x, y, x, cellY(grid, j + 1))) grid.down[c] = 1;
}

// Keeps this wall's line for a cell when it is the nearest so far and passes within LINE_REACH cells of its middle.
function noteLine(grid, line, i, j) {
  const { s, len, ux, uy, nx, ny } = line;
  const c = j * grid.w + i, px = cellX(grid, i), py = cellY(grid, j);
  const t = (px - s.ax) * ux + (py - s.ay) * uy;
  if (t <= 0 || t >= len) return;
  // Measured from the wall's nearest point to this cell: the stored angle's rounding error grows along the wall from its end.
  const qx = s.ax + ux * t, qy = s.ay + uy * t;
  const off = ((qx - px) * nx + (qy - py) * ny) / grid.cell, d = Math.abs(off);
  if (d >= LINE_REACH || d >= grid.lineD[c]) return;
  grid.lineD[c] = d; grid.lineAng[c] = line.ang;
  grid.lineOff[c] = Math.max(0, Math.min(254, Math.round((off / LINE_REACH * 0.5 + 0.5) * 254)));
}

// Visits the cells within 2 of a cell, each with whether it is the cell itself or touches it.
function eachCellNear(grid, ci, cj, visit) {
  for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
    const i = ci + di, j = cj + dj;
    if (insideGrid(grid, i, j)) visit(i, j, Math.abs(di) <= 1 && Math.abs(dj) <= 1);
  }
}

function fileWall(grid, s) {
  const { rect, cell, w } = grid;
  const len = Math.hypot(s.bx - s.ax, s.by - s.ay), steps = Math.max(1, Math.ceil(len / (cell / 2)));
  if (!(len > 0)) return;
  const ux = (s.bx - s.ax) / len, uy = (s.by - s.ay) / len;
  const line = { s, len, ux, uy, ...storedNormal(ux, uy) }, crossesWall = wallCrossing(s);
  const seen = new Set(), lined = new Set();
  const visit = (i, j, touching) => {
    const c = j * w + i;
    if (touching && !seen.has(c)) { seen.add(c); markBlocked(grid, crossesWall, i, j); markCut(grid, s, i, j); }
    if (lined.has(c)) return;
    lined.add(c);
    noteLine(grid, line, i, j);
  };
  for (let k = 0; k <= steps; k++) {
    const x = s.ax + (s.bx - s.ax) * k / steps, y = s.ay + (s.by - s.ay) * k / steps;
    eachCellNear(grid, Math.floor((x - rect.x) / cell), Math.floor((y - rect.y) / cell), visit);
  }
}

// A coarse grid over the scene with the walls between its cells (centre to neighbour centre crossing a wall). Half a
// square a cell, coarser for big scenes (at most REACH.maxCells).
export function simpleGrid({ rect, walls, g }) {
  let cell = g / 2;
  if ((rect.width * rect.height) / (cell * cell) > REACH.maxCells) cell = Math.sqrt((rect.width * rect.height) / REACH.maxCells);
  const w = Math.max(1, Math.ceil(rect.width / cell)), h = Math.max(1, Math.ceil(rect.height / cell));
  // Each cell keeps its nearest wall's line (angle 0–62, 63 none, and offset from the middle), so the shader can tell
  // which side of a slanted wall a point is on.
  const building = {
    rect, cell, w, h, right: new Uint8Array(w * h), down: new Uint8Array(w * h), cut: new Uint8Array(w * h),
    lineAng: new Uint8Array(w * h).fill(63), lineOff: new Uint8Array(w * h).fill(255), lineD: new Float32Array(w * h).fill(Infinity)
  };
  for (const s of walls) fileWall(building, s);
  const { lineD, ...grid } = building;
  return grid;
}

// Adds to `rows` (row → x of each crossing) where the edge a→b crosses the middle lines of the grid's rows.
function fileCrossings({ rect, cell, h }, rows, [ax, ay, bx, by]) {
  if (ay === by) return;
  // A row too many at each end: the crossing test below settles it, whatever the rounding here.
  const r0 = Math.max(0, Math.floor((Math.min(ay, by) - rect.y) / cell - 0.5)), r1 = Math.min(h - 1, Math.ceil((Math.max(ay, by) - rect.y) / cell - 0.5));
  for (let r = r0; r <= r1; r++) {
    const y = rect.y + (r + 0.5) * cell;
    if ((ay > y) === (by > y)) continue;
    if (!rows.has(r)) rows.set(r, []);
    rows.get(r).push(ax + (y - ay) / (by - ay) * (bx - ax));
  }
}

// Calls visit(c) for each cell whose centre lies in the polygons (even-odd), by scanlines. Each edge is filed under
// the rows it crosses: a directional light's lit area on thousands of walls has too many edges to test on every row.
function eachCellInside(grid, polys, visit) {
  const { rect, cell, w } = grid, rows = new Map();
  for (const p of polys) for (let i = 0; i < p.length; i += 2) {
    const j = (i + 2) % p.length;
    fileCrossings(grid, rows, [p[i], p[i + 1], p[j], p[j + 1]]);
  }
  for (const [r, xs] of rows) {
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil((xs[k] - rect.x) / cell - 0.5)), i1 = Math.min(w - 1, Math.floor((xs[k + 1] - rect.x) / cell - 0.5));
      for (let i = i0; i <= i1; i++) visit(r * w + i);
    }
  }
}

export function litCells(grid, polys) {
  const out = new Uint8Array(grid.w * grid.h);
  eachCellInside(grid, polys, c => { out[c] = 1; });
  return out;
}

// A reach that halves every `half` px: 0.5 ^ (distance ÷ half).
export function halving(grid, half) {
  const halfCells = Math.max(1e-3, half / grid.cell);
  return cells => Math.pow(0.5, cells / halfCells);
}

// How near its start cells (litCells) each cell is, around walls (8 neighbours, never across a wall). `reach` turns
// the distance in cells into 0–1. Returns { data: Uint8Array RGBA (R), w, h, at(x, y) }.
export function nearness(grid, start, reach, { areas = null, maxDist = Infinity, seed = null } = {}) {
  const { w, h, cell, rect } = grid;
  const dist = walkDistances(grid, start, seed, maxDist);
  const data = reachTile(grid, dist, reach, areaIds(grid, areas));
  const at = (x, y) => {
    const i = Math.min(w - 1, Math.max(0, Math.floor((x - rect.x) / cell))), j = Math.min(h - 1, Math.max(0, Math.floor((y - rect.y) / cell)));
    return data[(j * w + i) * 4] / 255;
  };
  return { data, w, h, at };
}

// `areas` is the areas (their cells worked out here) or their cells already (areaCells).
function areaIds(grid, areas) {
  if (!areas) return null;
  return areas instanceof Uint16Array ? areas : areaCells(grid, areas);
}

const wallBits = (grid, c) => (grid.right[c] ? 64 : 0) + (grid.down[c] ? 128 : 0) + (grid.lineAng ? grid.lineAng[c] : 63);

// A reach-map tile (RGBA). R: the reach; G: walls on the cell's right (64) and lower (128) sides plus its wall line's
// angle; B: its area (1–255, 0 none); A: the line's offset. Upload the texture as is (alphaMode NPM), or the browser
// scales R, G, B by A.
function reachTile(grid, dist, reach, ids) {
  const n = grid.w * grid.h, data = new Uint8Array(n * 4);
  for (let c = 0; c < n; c++) {
    const v = Number.isFinite(dist[c]) ? reach(dist[c]) : 0;
    data[c * 4] = Math.round(v * 255);
    data[c * 4 + 1] = wallBits(grid, c);
    data[c * 4 + 3] = grid.lineOff ? grid.lineOff[c] : 255;
    if (ids) data[c * 4 + 2] = ids[c] ? ((ids[c] - 1) % 255) + 1 : 0;
  }
  return data;
}

// Each light's reach map in one texture: grid-sized tiles side by side, rows of `cols`. Each lift reads its own
// light's tile (aFlags.w), which keeps a lamp's lift where that lamp lands.
export function nearAtlas(maps, grid, maxSide = 4096) {
  const cols = Math.max(1, Math.min(maps.length, Math.floor(maxSide / grid.w)));
  const rows = Math.max(1, Math.ceil(maps.length / cols));
  const w = cols * grid.w, h = rows * grid.h, data = new Uint8Array(w * h * 4);
  const atlas = { data, w, h, cols };
  maps.forEach((m, k) => writeTile(atlas, grid, m, k));
  return atlas;
}

// Puts a map in the atlas as tile `k`.
export function writeTile({ data, w, cols }, grid, map, k) {
  const ox = (k % cols) * grid.w, oy = Math.floor(k / cols) * grid.h;
  for (let j = 0; j < grid.h; j++) data.set(map.subarray(j * grid.w * 4, (j + 1) * grid.w * 4), ((oy + j) * w + ox) * 4);
}

// Each cell's area (index + 1, 0: none).
export function areaCells(grid, areas) {
  const out = new Uint16Array(grid.w * grid.h);
  areas.forEach((a, k) => {
    const id = Math.min(65535, k + 1);
    eachCellInside(grid, a.polys, c => { out[c] = id; });
  });
  return out;
}

// One light's lifts from the grid: its lit cells (0 or 1, or each cell's lit share) counted per area over the area's cells (a lamp: those in range).
// Cutting at walls takes over a second per plan with 3000 walls. Areas smaller than a cell get none.
export function planByCells({ grid, ids, areas, litC, circle = null }) {
  const n = areas.length, lit = litCellsPerArea(grid, ids, n, litC);
  const total = circle ? cellsInRange(grid, ids, n, circle) : cellsPerArea(grid, ids, n);
  const out = [];
  for (let id = 1; id <= n; id++) {
    if (!(lit[id] > 0) || !(total[id] > 0)) continue;
    const share = Math.min(1, lit[id] / total[id]);
    if (share < SIMPLE.minShare) continue;
    out.push({ polys: areas[id - 1].polys, share, area: areas[id - 1] });
  }
  return out;
}

function litCellsPerArea(grid, ids, n, litC) {
  const lit = new Float64Array(n + 1);
  for (let c = 0; c < grid.w * grid.h; c++) if (litC[c] && ids[c]) lit[ids[c]] += litC[c];
  return lit;
}

function cellsPerArea(grid, ids, n) {
  const total = new Float64Array(n + 1);
  for (let c = 0; c < grid.w * grid.h; c++) if (ids[c]) total[ids[c]]++;
  return total;
}

// Each area's cells within a lamp's range.
function cellsInRange({ w, h, cell, rect }, ids, n, circle) {
  const total = new Float64Array(n + 1);
  const r2 = circle.r * circle.r;
  const i0 = Math.max(0, Math.floor((circle.x - circle.r - rect.x) / cell)), i1 = Math.min(w - 1, Math.ceil((circle.x + circle.r - rect.x) / cell));
  const j0 = Math.max(0, Math.floor((circle.y - circle.r - rect.y) / cell)), j1 = Math.min(h - 1, Math.ceil((circle.y + circle.r - rect.y) / cell));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const x = rect.x + (i + 0.5) * cell - circle.x, y = rect.y + (j + 0.5) * cell - circle.y;
    const id = ids[j * w + i];
    if (id && x * x + y * y <= r2) total[id]++;
  }
  return total;
}

// Lit cells start at their straight-line distance, so the edge is round; an 8-way walk alone makes an octagon.
// Adds the lit cells to `src`.
function straightSeed(grid, { x, y }, litC, src) {
  const n = grid.w * grid.h, seed = new Float32Array(n);
  const c = grid.cell, ox = (x - grid.rect.x) / c - 0.5, oy = (y - grid.rect.y) / c - 0.5;
  for (let q = 0; q < n; q++) {
    if (!litC[q] && !src[q]) continue;
    const qi = q % grid.w, qj = (q - qi) / grid.w;
    src[q] = 1; seed[q] = Math.hypot(qi - ox, qj - oy);
  }
  return seed;
}

function cellUnder(grid, { x, y }) {
  const src = new Uint8Array(grid.w * grid.h);
  const i = Math.floor((x - grid.rect.x) / grid.cell), j = Math.floor((y - grid.rect.y) / grid.cell);
  if (insideGrid(grid, i, j)) src[j * grid.w + i] = 1;
  return src;
}

// A reach that is full out to the radius `r` (px). The edge fades over the last 15% of the radius and at least 2
// cells, which hides the cells' steps.
function edgeFade(r, cell) {
  const fw = Math.min(r, Math.max(0.15 * r, 2 * cell)), f0 = r - fw;
  return cells => { const t = Math.min(1, Math.max(0, (cells * cell - f0) / fw)); return 1 - t * t * (3 - 2 * t); };
}

function areasReached(data, ids) {
  const reached = new Set();
  if (!ids) return reached;
  for (let q = 0; q < data.length / 4; q++) if (data[q * 4] > 0 && ids[q]) reached.add(ids[q]);
  return reached;
}

// Within radius `r` of the point `at` { x, y, r }, measured round walls: { data (a reach-map tile), at, areas: Set of
// area ids reached }. `litC` (a lamp's lit cells) joins the start; `mask` (a spotlight) is 0–1 per cell, how much of
// it is in the beam's pool.
export function withinMap(grid, at, ids, { litC = null, mask = null } = {}) {
  const src = cellUnder(grid, at);
  const seed = litC ? straightSeed(grid, at, litC, src) : null;
  const m = nearness(grid, src, edgeFade(at.r, grid.cell), { areas: ids, maxDist: at.r + grid.cell, seed });
  if (mask) for (let q = 0; q < grid.w * grid.h; q++) m.data[q * 4] = Math.round(m.data[q * 4] * mask[q]);
  m.areas = areasReached(m.data, ids);
  return m;
}

// The radius a point light's tint map is made with. The map counts in cells, so its own edge is a staircase; made this
// much wider, that edge falls outside the light's circle, where the tint has already faded (SIMPLE.tintFadeFrom).
export const tintMapRadius = (r, cell) => r * 1.1 + 3 * cell;

// A Shadow Tint colour "#rrggbb" as { lift (its brightest channel), tint (the colour at full) }, or null.
export function tintLift(hex) {
  const n = /^#[0-9a-f]{6}$/i.test(hex ?? "") ? Number.parseInt(hex.slice(1), 16) : NaN;
  if (!Number.isFinite(n)) return null;
  const c = [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255], m = Math.max(...c);
  return m > 0 ? { lift: m, tint: c.map(v => v / m) } : null;
}

export const DOOR = { pass: 0.4, widthReach: 3, minReach: 2, maxReach: 8 };

// The stretch of a doorway (0 to len along it) that an edge lying along it covers, or null.
function spanAlong(door, e, { ux, uy, len }) {
  const off = (x, y) => Math.abs((x - door.ax) * uy - (y - door.ay) * ux);
  if (off(e.ax, e.ay) > 3 || off(e.bx, e.by) > 3) return null;
  const ta = (e.ax - door.ax) * ux + (e.ay - door.ay) * uy, tb = (e.bx - door.ax) * ux + (e.by - door.ay) * uy;
  const t0 = Math.max(0, Math.min(ta, tb)), t1 = Math.min(len, Math.max(ta, tb));
  return t1 > t0 ? [t0, t1] : null;
}

function coveredLength(spans) {
  spans.sort((a, b) => a[0] - b[0]);
  let covered = 0, end = 0;
  for (const [a, b] of spans) { if (b <= end) continue; covered += b - Math.max(a, end); end = b; }
  return covered;
}

// The share of a doorway free of light-blocking edges lying along it (a door's own edge, Slow Doors' panels).
export function doorOpenness(door, edges) {
  const dx = door.bx - door.ax, dy = door.by - door.ay, len = Math.hypot(dx, dy);
  if (!(len > 1)) return 0;
  const along = { ux: dx / len, uy: dy / len, len };
  const spans = edges.map(e => spanAlong(door, e, along)).filter(Boolean);
  return Math.max(0, Math.min(1, 1 - coveredLength(spans) / len));
}

// How open a doorway is (0–1): the share of it free of edges lying along it, or the gap the leaves hinged at its ends
// leave to each other and to the frame, whichever is less. The gap closes with the leaf: a door ajar passes less light.
export function doorGap(door, edges) {
  const len = Math.hypot(door.bx - door.ax, door.by - door.ay);
  if (!(len > 1)) return 0;
  const near = (x, y, px, py) => Math.hypot(x - px, y - py) <= 3;
  const freeEnds = (hx, hy) => {
    const ends = [[hx, hy]];
    for (const e of edges) {
      if (Math.hypot(e.bx - e.ax, e.by - e.ay) > len + 3) continue;
      if (near(e.ax, e.ay, hx, hy)) ends.push([e.bx, e.by]);
      else if (near(e.bx, e.by, hx, hy)) ends.push([e.ax, e.ay]);
    }
    return ends;
  };
  let gap = doorOpenness(door, edges) * len;
  for (const [ax, ay] of freeEnds(door.ax, door.ay)) for (const [bx, by] of freeEnds(door.bx, door.by)) gap = Math.min(gap, Math.hypot(ax - bx, ay - by));
  return gap / len;
}

// For each open doorway between two areas, the lift on one side passes into the other as a glow from the doorway:
// × DOOR.pass × how open it is, reaching DOOR.widthReach door widths. One step only.
export function doorGlows({ areas, doors, liftAt, Clipper, g, spread = 1 }) {
  const out = [];
  for (const d of doors) {
    const way = doorway(areas, d);
    if (way) out.push(...glowsBothWays(d, way, { liftAt, Clipper, g, spread }));
  }
  return out;
}

function glowsBothWays(d, way, { liftAt, Clipper, g, spread }) {
  const reach = Math.min(DOOR.maxReach * g, Math.max(DOOR.minReach * g, way.len * DOOR.widthReach));
  const glowSettings = { liftAt, Clipper, reach, spread };
  return [
    glowThrough(d, way, { from: way.A, to: way.B, side: -1 }, glowSettings),
    glowThrough(d, way, { from: way.B, to: way.A, side: 1 }, glowSettings)
  ].filter(Boolean);
}

const joinsDifferentAreas = (A, B) => Boolean(A && B) && A !== B;

// An open door's middle, normal, width and the two different areas it joins, or null.
function doorway(areas, d) {
  if (!(d.open > 0.01)) return null;
  const mx = (d.ax + d.bx) / 2, my = (d.ay + d.by) / 2, len = Math.hypot(d.bx - d.ax, d.by - d.ay);
  if (!(len > 1)) return null;
  const nx = -(d.by - d.ay) / len, ny = (d.bx - d.ax) / len, off = SIMPLE.cutWidth;
  const A = areaAt(areas, mx + nx * off, my + ny * off), B = areaAt(areas, mx - nx * off, my - ny * off);
  if (!joinsDifferentAreas(A, B)) return null;
  return { mx, my, nx, ny, len, A, B };
}

// The glow one side's lift sends through the doorway into the other, or null when too faint.
function glowThrough(d, { mx, my, nx, ny }, { from, to, side }, { liftAt, Clipper, reach, spread }) {
  const sx = side < 0 ? 1 : -1, off = SIMPLE.cutWidth;
  const L = liftAt(from, mx + nx * off * 2 * sx, my + ny * off * 2 * sx);
  if (!(L?.lift > 0.003)) return null;
  const lift = Math.min(SIMPLE.cap, L.lift * DOOR.pass * d.open);
  if (!(lift > 0.003)) return null;
  const R = reach * (L.spread ?? spread);
  const polys = geo.clip("intersection", to.polys, [circle(mx, my, R, SIMPLE.circleSides)], Clipper);
  if (!(geo.polysArea(polys) > 1)) return null;
  // dimShare: the part of the glow that comes from lights whose Dim light counts for the rules.
  return { key: `door|${d.id}|${side}`, door: d.id, polys, lift, tint: L.tint, fade: [mx, my, R, 0], near: 0, area: to, dimShare: L.dimShare ?? 1 };
}
