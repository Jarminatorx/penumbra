/**
 * Penumbra – Bounce, Simple method (0.51.0): each light gives an even lift to
 * every area it reaches, nothing else.
 *
 * - Areas: the scene cut apart at every wall that stops light or movement and
 *   at every doorway (open or shut), by one Clipper difference. No sightline
 *   sweeps, so no wedges behind pillars; worked out again only when walls
 *   change.
 * - A directional light: every area it lands in gets one flat lift, more the
 *   more of the area it lands on (lit share ^ SIMPLE.exp).
 * - A lamp, spotlight or token light: the same, only within its range (the
 *   area cut to its circle), fading out over its outer half.
 * - Lift = Strength × Brightness × SIMPLE.gain × share ^ exp, capped; in the
 *   light's colour (its gobo's mean colour too).
 * Drawn as one mesh in Foundry's illumination layer, blended like a light
 * (brightest wins; Lights add up adds it). Tokens in lifted shade count as lit
 * for the game's rules (effects/bounce/rules.js) unless the light's Dim light box is off.
 *
 * Pure geometry here (tested in node); bounce-mesh.js holds the triangles and shaders, effects/bounce/ finds the lights and draws.
 */

import * as geo from "./geometry.js";
import { circle } from "../polygon.js";

export const SIMPLE = {
  gain: 0.5,        // lift at Strength 1, Brightness 0.5, an area fully lit
  exp: 0.5,         // lit share's curve: a room lit through one small window still gets some
  cap: 0.6,         // the most one light may lift (a share of full light)
  fadeFrom: 0.5,    // lamps: full lift out to this share of their range, nothing at its edge
  cutWidth: 2,      // px: how wide walls cut (0.51.5's 6 left a strip along every wall never seen, so never explored:
                    // a dark line in the fog once the token moved; the lines it hid were Bounce's own, fixed in 0.51.6)
  extend: 2,        // px: walls cut a little past their ends (closes joints)
  minShare: 0.002,  // less of an area lit than this: no lift
  // 0.53.5: Strength and Spread are 0–1 on the sheet, read on a curve (s²): the subtle end gets most of the slider
  // (the user: 0–0.3 did nearly everything, past 1 nothing). 1 is a little past where the lift tops out.
  strengthMax: 0.625, // Strength 1 (0.53.7: 25% more at the top, the user's ask; 0.5 by default: 0.156)
  spreadMax: 1,       // Spread 1: the lift halves every 4 squares × this (0.5 by default: every square)
  spreadMin: 0.2,     // 0.53.7: Spread 0 still halves over 0.8 squares: shorter than the reach map's cells (half a square) showed as blobs
  edgeFirst: 2,       // 0.53.6: lamps and spotlights fade their lift into shadow this many times faster (edges first)
  relCap: 0.625,    // 0.53.4: the most a light's bounce may lift, as a share of its own light there (a lamp: its bright
                    // zone, half that in its dim zone, fading at its edge; × its Brightness): never brighter than the light
                    // (0.53.7: 25% more at the top, was 0.5)
  spotEnd: 2,        // a spotlight's lift ends at this many times its radius,
  spotFadeFrom: 0.75, // fading over the last quarter of that; a lamp's cap ends its own at its radius
  circleSides: 48
};

const bboxOf = flat => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < flat.length; i += 2) {
    x0 = Math.min(x0, flat[i]); x1 = Math.max(x1, flat[i]); y0 = Math.min(y0, flat[i + 1]); y1 = Math.max(y1, flat[i + 1]);
  }
  return [x0, y0, x1, y1];
};

/**
 * The areas: the scene rect cut apart at the walls (segments {ax, ay, bx, by}).
 * Each { outer, holes, area, bbox, polys } (polys: outer and holes, even-odd).
 */
export function simpleAreas({ rect, walls, Clipper }) {
  const box = [rect.x, rect.y, rect.x + rect.width, rect.y, rect.x + rect.width, rect.y + rect.height, rect.x, rect.y + rect.height];
  const cuts = geo.wallCuts(walls ?? [], SIMPLE.cutWidth, SIMPLE.extend);
  const out = cuts.length ? geo.clip("difference", [box], cuts, Clipper, { clipFill: "nonzero" }) : [box];
  return geo.pieces(out).filter(p => p.area > 1).map(p => ({ ...p, bbox: bboxOf(p.outer), polys: [p.outer, ...p.holes] }));
}

/** Which area holds a point (or null). */
export function areaAt(areas, x, y) {
  for (const a of areas) {
    if (x < a.bbox[0] || x > a.bbox[2] || y < a.bbox[1] || y > a.bbox[3]) continue;
    if (geo.pointInPolygons(a.polys, x, y)) return a;
  }
  return null;
}

/** Strength (0–1, the sheet's) as the lift's own scale (0.53.5, SIMPLE.strengthMax × s²). */
export const strengthCurve = s => SIMPLE.strengthMax * Math.min(1, Math.max(0, Number(s) || 0)) ** 2;
/** Spread (0–1) as the reach's scale (× REACH.half squares to halve), never quite 0. */
export const spreadCurve = s => SIMPLE.spreadMin + (SIMPLE.spreadMax - SIMPLE.spreadMin) * Math.min(1, Math.max(0, Number(s) || 0)) ** 2;
export const DEFAULT_SPREAD = 0.5;

/** The lift for a lit share at a light's Strength and Brightness gain. */
export function simpleLift(share, strength, gain) {
  return Math.min(SIMPLE.cap, Math.max(0, strength * gain * SIMPLE.gain * Math.pow(Math.max(0, share), SIMPLE.exp)));
}

/* ---- Reach (0.51.2): how near lit ground, measured around walls ---- */

export const REACH = { half: 4, maxCells: 65536 };

/** How far (cells) from a cell's middle its wall line is kept (a point blends cells up to 1.5 away, 2 in the fallback). */
export const LINE_REACH = 2;

function segmentsCross(ax, ay, bx, by, s) {
  const d1 = (s.bx - s.ax) * (ay - s.ay) - (s.by - s.ay) * (ax - s.ax), d2 = (s.bx - s.ax) * (by - s.ay) - (s.by - s.ay) * (bx - s.ax);
  if ((d1 > 0) === (d2 > 0) && d1 !== 0 && d2 !== 0) return false;
  const d3 = (bx - ax) * (s.ay - ay) - (by - ay) * (s.ax - ax), d4 = (bx - ax) * (s.by - ay) - (by - ay) * (s.bx - ax);
  return !((d3 > 0) === (d4 > 0) && d3 !== 0 && d4 !== 0);
}

const cellX = (grid, i) => grid.rect.x + (i + 0.5) * grid.cell;
const cellY = (grid, j) => grid.rect.y + (j + 0.5) * grid.cell;

/**
 * A wall line's normal, pointing into the half turn [0, π), as one of 63 angles. The offset is measured along that
 * stored normal, so the shader's sides agree.
 */
function storedNormal(ux, uy) {
  let nx = -uy, ny = ux;
  if (ny < 0 || (ny === 0 && nx < 0)) { nx = -nx; ny = -ny; }
  const ang = Math.round(Math.atan2(ny, nx) / Math.PI * 63) % 63;
  return { ang, nx: Math.cos(ang / 63 * Math.PI), ny: Math.sin(ang / 63 * Math.PI) };
}

/** Marks the wall between a cell and its right and lower neighbours where the wall crosses between their middles. */
function markBlocked(grid, s, i, j) {
  const c = j * grid.w + i, x = cellX(grid, i), y = cellY(grid, j);
  if (i + 1 < grid.w && segmentsCross(x, y, cellX(grid, i + 1), y, s)) grid.right[c] = 1;
  if (j + 1 < grid.h && segmentsCross(x, y, x, cellY(grid, j + 1), s)) grid.down[c] = 1;
}

/** Keeps this wall's line for a cell when it is the nearest so far and passes within LINE_REACH cells of its middle. */
function noteLine(grid, line, i, j) {
  const { s, len, ux, uy, nx, ny } = line;
  const c = j * grid.w + i, px = cellX(grid, i), py = cellY(grid, j);
  const t = (px - s.ax) * ux + (py - s.ay) * uy;
  if (t <= 0 || t >= len) return;
  // Measured from the wall's nearest point to this cell (the stored angle is a little off: from the wall's
  // end the error grew along it).
  const qx = s.ax + ux * t, qy = s.ay + uy * t;
  const off = ((qx - px) * nx + (qy - py) * ny) / grid.cell, d = Math.abs(off);
  if (d >= LINE_REACH || d >= grid.lineD[c]) return;
  grid.lineD[c] = d; grid.lineAng[c] = line.ang;
  grid.lineOff[c] = Math.max(0, Math.min(254, Math.round((off / LINE_REACH * 0.5 + 0.5) * 254)));
}

/** Visits the cells within 2 of a cell, each with whether it is the cell itself or touches it. */
function eachCellNear(grid, ci, cj, visit) {
  for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
    const i = ci + di, j = cj + dj;
    if (i < 0 || j < 0 || i >= grid.w || j >= grid.h) continue;
    visit(i, j, Math.abs(di) <= 1 && Math.abs(dj) <= 1);
  }
}

function fileWall(grid, s) {
  const { rect, cell, w } = grid;
  const len = Math.hypot(s.bx - s.ax, s.by - s.ay), steps = Math.max(1, Math.ceil(len / (cell / 2)));
  if (!(len > 0)) return;
  const ux = (s.bx - s.ax) / len, uy = (s.by - s.ay) / len;
  const line = { s, len, ux, uy, ...storedNormal(ux, uy) };
  const seen = new Set(), lined = new Set();
  const visit = (i, j, touching) => {
    const c = j * w + i;
    if (touching && !seen.has(c)) { seen.add(c); markBlocked(grid, s, i, j); }
    if (lined.has(c)) return;
    lined.add(c);
    noteLine(grid, line, i, j);
  };
  for (let k = 0; k <= steps; k++) {
    const x = s.ax + (s.bx - s.ax) * k / steps, y = s.ay + (s.by - s.ay) * k / steps;
    eachCellNear(grid, Math.floor((x - rect.x) / cell), Math.floor((y - rect.y) / cell), visit);
  }
}

/**
 * A coarse grid over the scene with the walls between its cells (cell centre to neighbour centre crossing a wall).
 * Kept with the areas (same walls). Half a square a cell, coarser for big scenes (at most REACH.maxCells).
 */
export function simpleGrid({ rect, walls, g }) {
  let cell = g / 2;
  if ((rect.width * rect.height) / (cell * cell) > REACH.maxCells) cell = Math.sqrt((rect.width * rect.height) / REACH.maxCells);
  const w = Math.max(1, Math.ceil(rect.width / cell)), h = Math.max(1, Math.ceil(rect.height / cell));
  // 0.52.2: the nearest wall's line through each cell's neighbourhood (within LINE_REACH cells of its middle, nearest
  // point inside the wall): its angle (0–62, 63 none) and offset from the middle, so the shader can tell which side of
  // a slanted wall a point is on (it took the nearest cell's side: a sawtooth of the other side's light).
  const building = {
    rect, cell, w, h, right: new Uint8Array(w * h), down: new Uint8Array(w * h),
    lineAng: new Uint8Array(w * h).fill(63), lineOff: new Uint8Array(w * h).fill(255), lineD: new Float32Array(w * h).fill(Infinity)
  };
  for (const s of walls) fileWall(building, s);
  const { lineD, ...grid } = building;
  return grid;
}

/** Adds to `rows` (row → x of each crossing) where the edge a→b crosses the middle lines of the grid's rows. */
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

/**
 * Calls visit(c) for each cell whose centre lies in the polygons (even-odd: holes left out), by scanlines. Each edge
 * is filed under the rows it crosses: a directional light's lit area on thousands of walls has too many edges to
 * test them all on every row.
 */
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

/** Cells whose centre is lit (polygons with holes, even-odd). */
export function litCells(grid, polys) {
  const out = new Uint8Array(grid.w * grid.h);
  eachCellInside(grid, polys, c => { out[c] = 1; });
  return out;
}

/**
 * How near lit ground each cell is, around walls: 0.5 ^ (distance ÷ half), from the cells the lights land on
 * (8 neighbours, never across a wall). Returns { data: Uint8Array RGBA (R), w, h, at(x, y) }.
 */
export function nearness(grid, lit, half, areas = null, maxDist = Infinity, litC = null, valueOf = null, seed = null) {
  const { w, h, right, down, cell, rect } = grid, n = w * h;
  const dist = new Float32Array(n).fill(Infinity);
  const src = litC ?? litCells(grid, lit);
  // Dijkstra (binary heap of cells).
  let heap = new Int32Array(n * 2 + 16), key = new Float32Array(n * 2 + 16);
  let size = 0;
  const push = (c, d) => {
    if (size >= heap.length) { const h2 = new Int32Array(heap.length * 2), k2 = new Float32Array(heap.length * 2); h2.set(heap); k2.set(key); heap = h2; key = k2; }
    let i = size++; heap[i] = c; key[i] = d;
    while (i > 0) { const p = (i - 1) >> 1; if (key[p] <= key[i]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; [key[p], key[i]] = [key[i], key[p]]; i = p; }
  };
  const pop = () => {
    const c = heap[0], d = key[0];
    size--; heap[0] = heap[size]; key[0] = key[size];
    let i = 0;
    for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < size && key[l] < key[m]) m = l; if (r < size && key[r] < key[m]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; [key[m], key[i]] = [key[i], key[m]]; i = m; }
    return [c, d];
  };
  // seed (0.52.1): a starting distance (cells) per source cell (a lamp's straight-line distance where it sees), else 0.
  for (let c = 0; c < n; c++) if (src[c]) { const d0 = seed ? seed[c] : 0; dist[c] = d0; push(c, d0); }
  const open = (c, di, dj) => {
    // Can we step from c by (di, dj)? Orthogonal: no wall between; diagonal: one of the two L paths is clear.
    const ok = (a, ddi, ddj) => {
      if (ddi === 1) return !right[a];
      if (ddi === -1) return (a % w) > 0 && !right[a - 1];
      if (ddj === 1) return !down[a];
      return a >= w && !down[a - w];
    };
    if (!di || !dj) return ok(c, di, dj);
    const viaX = ok(c, di, 0) && ok(c + di, 0, dj), viaY = ok(c, 0, dj) && ok(c + dj * w, di, 0);
    return viaX || viaY;
  };
  const D = Math.SQRT2;
  while (size > 0) {
    const [c, d] = pop();
    if (d > dist[c]) continue;
    // Past maxDist (px) it's as good as nothing: stop there (a lamp's map stays local and cheap).
    if (d * cell > maxDist) continue;
    const i = c % w, j = (c - i) / w;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= w || nj >= h) continue;
      if (!open(c, di, dj)) continue;
      const nc = nj * w + ni, nd = d + (di && dj ? D : 1);
      if (nd < dist[nc]) { dist[nc] = nd; push(nc, nd); }
    }
  }
  const data = new Uint8Array(n * 4), halfCells = Math.max(1e-3, half / cell);
  // Which area each cell's centre is in (G, B: index + 1), so the shader blends only cells of its own area (0.51.4).
  // areas: the areas (their cells worked out here), or their cells already (areaCells).
  const ids = !areas ? null : areas instanceof Uint16Array ? areas : areaCells(grid, areas);
  for (let c = 0; c < n; c++) {
    // valueOf(distance px) → 0–1 (0.52.0: Shadow Tint's "within its radius"); else halving every `half`.
    const v = !Number.isFinite(dist[c]) ? 0 : valueOf ? valueOf(dist[c] * cell) : Math.pow(0.5, dist[c] / halfCells);
    data[c * 4] = Math.round(v * 255); data[c * 4 + 3] = grid.lineOff ? grid.lineOff[c] : 255;
    // G: the walls on this cell's right (1) and lower (2) sides, × 64; B: its area (1–255, 0 none), so the shader
    // blends only cells it can reach without crossing a wall (0.51.6: within one area a wall with the same area on
    // both sides, joined round its end, was blended across).
    // G's low 6 bits, A (0.52.2): the cell's wall line (grid.lineAng, lineOff). The texture must be uploaded as is
    // (alphaMode NPM), or the browser scales R, G, B by A.
    data[c * 4 + 1] = (right[c] ? 64 : 0) + (down[c] ? 128 : 0) + (grid.lineAng ? grid.lineAng[c] : 63);
    if (ids) data[c * 4 + 2] = ids[c] ? ((ids[c] - 1) % 255) + 1 : 0;
  }
  const at = (x, y) => {
    const i = Math.min(w - 1, Math.max(0, Math.floor((x - rect.x) / cell))), j = Math.min(h - 1, Math.max(0, Math.floor((y - rect.y) / cell)));
    return data[(j * w + i) * 4] / 255;
  };
  return { data, w, h, at };
}

/**
 * Each light's reach map in one texture (0.51.8): tiles of the grid's size side by side, rows of `cols`. Each lift
 * reads its own light's tile (aFlags.w): one map for every light let a lamp's lift show wherever any light lands.
 * maps: [data (Uint8Array RGBA, grid-sized)] → { data, w, h, cols }.
 */
export function nearAtlas(maps, grid, maxSide = 4096) {
  const cols = Math.max(1, Math.min(maps.length, Math.floor(maxSide / grid.w)));
  const rows = Math.max(1, Math.ceil(maps.length / cols));
  const w = cols * grid.w, h = rows * grid.h, data = new Uint8Array(w * h * 4);
  maps.forEach((m, k) => {
    const ox = (k % cols) * grid.w, oy = Math.floor(k / cols) * grid.h;
    for (let j = 0; j < grid.h; j++) data.set(m.subarray(j * grid.w * 4, (j + 1) * grid.w * 4), ((oy + j) * w + ox) * 4);
  });
  return { data, w, h, cols };
}

/** Each cell's area (index + 1, 0: none). */
export function areaCells(grid, areas) {
  const out = new Uint16Array(grid.w * grid.h);
  areas.forEach((a, k) => {
    const id = Math.min(65535, k + 1);
    eachCellInside(grid, a.polys, c => { out[c] = id; });
  });
  return out;
}

/**
 * One light's lifts from the grid (0.51.9): the cells it lights, counted per area (`ids`: areaCells), over the
 * area's cells (a lamp: those within its range). No cutting at walls and no search for which area a piece is in:
 * with 3000 walls that took over a second per plan. Areas smaller than a cell get none.
 * Returns [{ polys, share, area }]: the polygons to lift (the whole area) and how much of it the light lit.
 */
export function planByCells({ grid, ids, areas, litC, circle = null }) {
  const n = areas.length, lit = new Float64Array(n + 1);
  for (let c = 0; c < grid.w * grid.h; c++) if (litC[c] && ids[c]) lit[ids[c]]++;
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

function cellsPerArea(grid, ids, n) {
  const total = new Float64Array(n + 1);
  for (let c = 0; c < grid.w * grid.h; c++) if (ids[c]) total[ids[c]]++;
  return total;
}

/** Each area's cells within a lamp's range. */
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

/**
 * 0.52.1: where the light sees (its lit cells), the straight-line distance, so the edge is round; round walls the
 * steps go on from there (an 8-way walk alone made an octagon). Adds the lit cells to `src`.
 */
function straightSeed(grid, x, y, litC, src) {
  const n = grid.w * grid.h, seed = new Float32Array(n);
  const c = grid.cell, ox = (x - grid.rect.x) / c - 0.5, oy = (y - grid.rect.y) / c - 0.5;
  for (let q = 0; q < n; q++) {
    if (!litC[q] && !src[q]) continue;
    const qi = q % grid.w, qj = (q - qi) / grid.w;
    src[q] = 1; seed[q] = Math.hypot(qi - ox, qj - oy);
  }
  return seed;
}

/**
 * Shadow Tint (0.52.0): within a radius of a point, measured round walls (the cells reachable from the point's cell
 * within r), with a soft last 15%: { data (a reach-map tile), at, areas: Set of area ids reached }.
 */
export function withinMap(grid, x, y, r, ids, litC = null, mask = null) {
  const n = grid.w * grid.h, src = new Uint8Array(n);
  const i = Math.floor((x - grid.rect.x) / grid.cell), j = Math.floor((y - grid.rect.y) / grid.cell);
  if (i >= 0 && j >= 0 && i < grid.w && j < grid.h) src[j * grid.w + i] = 1;
  const seed = litC ? straightSeed(grid, x, y, litC, src) : null;
  // The edge fades over the last 15% of the radius, and never less than 2 cells (0.52.2: a cell's steps showed).
  const fw = Math.min(r, Math.max(0.15 * r, 2 * grid.cell)), f0 = r - fw;
  const k = d => { const t = Math.min(1, Math.max(0, (d - f0) / fw)); return 1 - t * t * (3 - 2 * t); };
  const m = nearness(grid, null, 1, ids, r + grid.cell, src, k, seed);
  // mask (0.52.2, a spotlight): 0–1 per cell, how much of it is in the beam's pool (else the whole range is filled).
  if (mask) for (let q = 0; q < n; q++) m.data[q * 4] = Math.round(m.data[q * 4] * mask[q]);
  const reached = new Set();
  for (let q = 0; q < n; q++) if (m.data[q * 4] > 0 && ids?.[q]) reached.add(ids[q]);
  m.areas = reached;
  return m;
}

/** A Shadow Tint colour "#rrggbb" as { lift (its brightest channel), tint (the colour at full) }, or null. */
export function tintLift(hex) {
  const n = /^#[0-9a-f]{6}$/i.test(hex ?? "") ? Number.parseInt(hex.slice(1), 16) : NaN;
  if (!Number.isFinite(n)) return null;
  const c = [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255], m = Math.max(...c);
  return m > 0 ? { lift: m, tint: c.map(v => v / m) } : null;
}

/* ---- Doors (0.51.2): an open door passes some lift into the next area ---- */

export const DOOR = { pass: 0.4, widthReach: 3, minReach: 2, maxReach: 8 };

/** The stretch of a doorway (0 to len along it) that an edge lying along it covers, or null. */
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

/** How open a doorway is: the share of it not covered by light-blocking edges lying along it (a door's own edge, Slow Doors' panels). */
export function doorOpenness(door, edges) {
  const dx = door.bx - door.ax, dy = door.by - door.ay, len = Math.hypot(dx, dy);
  if (!(len > 1)) return 0;
  const along = { ux: dx / len, uy: dy / len, len };
  const spans = edges.map(e => spanAlong(door, e, along)).filter(Boolean);
  return Math.max(0, Math.min(1, 1 - coveredLength(spans) / len));
}

/**
 * Door glows: for each open doorway between two areas, the lift on one side at the doorway (liftAt(area, x, y) →
 * { lift, tint, spread } or null)
 * goes through into the other as a glow from the doorway, × DOOR.pass × how open it is, reaching DOOR.widthReach
 * door widths (2 to 8 squares, × spread). One step only. Returns entries (key, polys, lift, tint, fade, door).
 */
export function doorGlows({ areas, doors, liftAt, Clipper, g, spread = 1 }) {
  const out = [];
  for (const d of doors) {
    const way = doorway(areas, d);
    if (!way) continue;
    const reach = Math.min(DOOR.maxReach * g, Math.max(DOOR.minReach * g, way.len * DOOR.widthReach));
    for (const [from, to, side] of [[way.A, way.B, -1], [way.B, way.A, 1]]) {
      const glow = glowThrough(d, way, { from, to, side }, { liftAt, Clipper, reach, spread });
      if (glow) out.push(glow);
    }
  }
  return out;
}

/** An open door's middle, normal, width and the two different areas it joins, or null. */
function doorway(areas, d) {
  if (!(d.open > 0.01)) return null;
  const mx = (d.ax + d.bx) / 2, my = (d.ay + d.by) / 2, len = Math.hypot(d.bx - d.ax, d.by - d.ay);
  if (!(len > 1)) return null;
  const nx = -(d.by - d.ay) / len, ny = (d.bx - d.ax) / len, off = SIMPLE.cutWidth;
  const A = areaAt(areas, mx + nx * off, my + ny * off), B = areaAt(areas, mx - nx * off, my - ny * off);
  if (!A || !B || A === B) return null;
  return { mx, my, nx, ny, len, A, B };
}

/** The glow one side's lift sends through the doorway into the other, or null when too faint. */
function glowThrough(d, { mx, my, nx, ny }, { from, to, side }, { liftAt, Clipper, reach, spread }) {
  const sx = side < 0 ? 1 : -1, off = SIMPLE.cutWidth;
  const L = liftAt(from, mx + nx * off * 2 * sx, my + ny * off * 2 * sx);
  if (!(L?.lift > 0.003)) return null;
  const lift = Math.min(SIMPLE.cap, L.lift * DOOR.pass * d.open);
  if (!(lift > 0.003)) return null;
  const R = reach * (L.spread ?? spread);
  const polys = geo.clip("intersection", to.polys, [circle(mx, my, R, SIMPLE.circleSides)], Clipper);
  if (!(geo.polysArea(polys) > 1)) return null;
  return { key: `door|${d.id}|${side}`, door: d.id, polys, lift, tint: L.tint, fade: [mx, my, R, 0], near: 0, area: to };
}
