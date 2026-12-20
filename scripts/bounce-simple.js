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
 * (brightest wins; Lights add up adds it). Drawing only: it doesn't count as
 * light for the game's rules.
 *
 * Pure geometry here (tested in node); bounce.js finds the lights and draws.
 */

import * as geo from "./bounce-geometry.js";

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
  relCap: 0.625,     // 0.53.7: 25% more at the top (was 0.5)      // 0.53.4: the most a light's bounce may lift, as a share of its own light there (a lamp: its bright
                    // zone, half that in its dim zone, fading at its edge; × its Brightness): never brighter than the light
  circleSides: 48
};

const bboxOf = flat => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < flat.length; i += 2) {
    x0 = Math.min(x0, flat[i]); x1 = Math.max(x1, flat[i]); y0 = Math.min(y0, flat[i + 1]); y1 = Math.max(y1, flat[i + 1]);
  }
  return [x0, y0, x1, y1];
};
const overlaps = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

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

/** A circle as a flat polygon. */
export function circlePoly(cx, cy, r, n = SIMPLE.circleSides) {
  const out = [];
  for (let i = 0; i < n; i++) { const t = (i / n) * Math.PI * 2; out.push(cx + Math.cos(t) * r, cy + Math.sin(t) * r); }
  return out;
}

/**
 * One light's lifts: where it lands (lit: polygons with holes, even-odd), cut
 * at the walls, each piece credited to the area holding it. Returns
 * [{ polys, share, area }]: the polygons to lift (a whole area, or the area
 * within the light's range for `circle` {x, y, r}) and how much of them it lit.
 */
export function simplePlan({ areas, lit, walls, Clipper, circle = null }) {
  if (!areas?.length || !lit?.length) return [];
  const litBox = bboxOf(lit.flat());
  // Cut where it lands at the walls (only those near it): each piece lies in one area.
  const near = walls.filter(s => overlaps(litBox, [Math.min(s.ax, s.bx), Math.min(s.ay, s.by), Math.max(s.ax, s.bx), Math.max(s.ay, s.by)]));
  const cut = near.length ? geo.clip("difference", lit, geo.wallCuts(near, SIMPLE.cutWidth, SIMPLE.extend), Clipper, { clipFill: "nonzero" }) : lit;
  const litIn = new Map();
  for (const p of geo.pieces(cut)) {
    if (!(p.area > 1)) continue;
    const q = geo.interiorPoint(p.outer, p.holes);
    const a = areaAt(areas, q.x, q.y);
    if (a) litIn.set(a, (litIn.get(a) ?? 0) + p.area);
  }
  const out = [];
  for (const [a, litArea] of litIn) {
    // A lamp's share is of the area within its range; its lift covers the whole area, fading with distance from
    // where it lands round walls (the reach map), never by a circle through them (0.51.6: its circle's edge showed
    // through walls as an arc).
    const polys = a.polys;
    let total = a.area;
    if (circle) {
      total = geo.polysArea(geo.clip("intersection", a.polys, [circlePoly(circle.x, circle.y, circle.r)], Clipper));
      if (!(total > 1)) continue;
    }
    const share = Math.min(1, litArea / total);
    if (share < SIMPLE.minShare) continue;
    out.push({ polys, share, area: a });
  }
  return out;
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

/**
 * Triangles for the mesh: entries [{ polys, lift, tint: [r, g, b], fade: [x, y, r, from] (r 0: none), near (1: fades
 * with distance from lit ground), see (1: counts for what players see) }] → typed arrays, and each entry's vertex
 * range ({ start, count }, for easing its lift without rebuilding). triangulate: earcut(flat, holeIndices).
 */
/** Triangles of a set of polygons, kept with it (0.51.9: an area with thousands of holes, cut again per light per plan, was slow). */
const triCache = new WeakMap();
function trianglesOf(polys, triangulate) {
  let t = triCache.get(polys);
  if (t) return t;
  t = [];
  for (const piece of geo.pieces(polys)) {
    const flat = [...piece.outer], holes = [];
    for (const h of piece.holes) { holes.push(flat.length / 2); flat.push(...h); }
    const tri = triangulate(flat, holes.length ? holes : null);
    if (tri?.length) t.push({ flat, tri });
  }
  triCache.set(polys, t);
  return t;
}

/**
 * How far what tokens see of the bounce reaches back out to the walls (0.52.5): the areas are cut cutWidth (2 px) at
 * every wall, so a strip along each wall was never seen, never explored, and Foundry's fog kept it as a black line
 * (thinner than a screen pixel, so it came and went as the view panned). Grown back by half the cut and half a pixel
 * past the wall line; Foundry's line of sight still stops at the wall, so nothing beyond it is seen.
 */
export const SEE_GROW = SIMPLE.cutWidth / 2 + 0.5;
const grownCache = new WeakMap();
/** Polygons (outer rings and holes, as Clipper gives them) grown by `by` px; themselves without ClipperLib. */
export function grownPolys(polys, by, Clipper = globalThis.ClipperLib) {
  if (!(by > 0) || !Clipper?.ClipperOffset || !polys?.length) return polys;
  let g = grownCache.get(polys);
  if (g?.by === by) return g.out;
  let out = polys;
  try {
    const S = 100, co = new Clipper.ClipperOffset(2, 0.25 * S);
    const paths = polys.filter(p => p?.length >= 6).map(f => { const q = []; for (let i = 0; i + 1 < f.length; i += 2) q.push({ X: Math.round(f[i] * S), Y: Math.round(f[i + 1] * S) }); return q; });
    // Orientation as given: pieces() takes the biggest ring's as outer; ClipperOffset wants outers positive.
    const big = paths.reduce((m, q) => (Math.abs(Clipper.Clipper.Area(q)) > Math.abs(Clipper.Clipper.Area(m)) ? q : m), paths[0]);
    if (big && !Clipper.Clipper.Orientation(big)) for (const q of paths) q.reverse();
    co.AddPaths(paths, Clipper.JoinType.jtMiter, Clipper.EndType.etClosedPolygon);
    const res = new Clipper.Paths();
    co.Execute(res, by * S);
    if (res.length) out = res.map(q => q.flatMap(v => [v.X / S, v.Y / S]));
  } catch { out = polys; }
  grownCache.set(polys, { by, out });
  return out;
}

/** grow (px): each entry's polygons grown (the seeing mesh, SEE_GROW). */
export function simpleBuffers(entries, triangulate, { grow = 0 } = {}) {
  const pos = [], tint = [], lift = [], fade = [], flags = [], own = [], cap = [], index = [], ranges = [];
  for (const e of entries) {
    const start = pos.length / 2;
    const f = e.fade ?? [0, 0, 0];
    const f4 = [f[0], f[1], f[2], f[3] ?? SIMPLE.fadeFrom];
    const o4 = e.own ?? [0, 0, 0, 0], c1 = e.cap ?? 0;
    for (const { flat, tri } of trianglesOf(grow > 0 ? grownPolys(e.polys, grow) : e.polys, triangulate)) {
      const base = pos.length / 2;
      for (let i = 0; i < flat.length; i += 2) {
        pos.push(flat[i], flat[i + 1]);
        tint.push(...e.tint);
        lift.push(e.lift);
        fade.push(...f4);
        flags.push(e.near > 0 ? e.near : 0, e.see === false ? 0 : 1, e.areaId ? ((e.areaId - 1) % 255) + 1 : 0, e.tile ?? 0);
        own.push(...o4); cap.push(c1);
      }
      for (const t of tri) index.push(base + t);
    }
    ranges.push({ start, count: pos.length / 2 - start });
  }
  const big = pos.length / 2 > 65535;
  return {
    position: new Float32Array(pos), tint: new Float32Array(tint), lift: new Float32Array(lift), fade: new Float32Array(fade), flags: new Float32Array(flags),
    own: new Float32Array(own), cap: new Float32Array(cap),
    index: big ? new Uint32Array(index) : new Uint16Array(index), ranges
  };
}

/* ---- Reach (0.51.2): how near lit ground, measured around walls ---- */

export const REACH = { half: 4, maxCells: 65536 };

/**
 * A coarse grid over the scene with the walls between its cells (cell centre to neighbour centre crossing a wall).
 * Kept with the areas (same walls). Half a square a cell, coarser for big scenes (at most REACH.maxCells).
 */
/** How far (cells) from a cell's middle its wall line is kept (a point blends cells up to 1.5 away, 2 in the fallback). */
export const LINE_REACH = 2;

export function simpleGrid({ rect, walls, g, maxCells: cap }) {
  let cell = g / 2;
  // 0.53.9: fewer cells at lower Quality (shared.js reachCells).
  const maxCells = Math.min(REACH.maxCells, Number(cap) || REACH.maxCells);
  if ((rect.width * rect.height) / (cell * cell) > maxCells) cell = Math.sqrt((rect.width * rect.height) / maxCells);
  const w = Math.max(1, Math.ceil(rect.width / cell)), h = Math.max(1, Math.ceil(rect.height / cell));
  const right = new Uint8Array(w * h), down = new Uint8Array(w * h);
  // 0.52.2: the nearest wall's line through each cell's neighbourhood (within LINE_REACH cells of its middle, nearest
  // point inside the wall): its angle (0–62, 63 none) and offset from the middle, so the shader can tell which side of
  // a slanted wall a point is on (it took the nearest cell's side: a sawtooth of the other side's light).
  const lineAng = new Uint8Array(w * h).fill(63), lineOff = new Uint8Array(w * h).fill(255), lineD = new Float32Array(w * h).fill(Infinity);
  const cx = i => rect.x + (i + 0.5) * cell, cy = j => rect.y + (j + 0.5) * cell;
  const cross = (ax, ay, bx, by, s) => {
    const d1 = (s.bx - s.ax) * (ay - s.ay) - (s.by - s.ay) * (ax - s.ax), d2 = (s.bx - s.ax) * (by - s.ay) - (s.by - s.ay) * (bx - s.ax);
    if ((d1 > 0) === (d2 > 0) && d1 !== 0 && d2 !== 0) return false;
    const d3 = (bx - ax) * (s.ay - ay) - (by - ay) * (s.ax - ax), d4 = (bx - ax) * (s.by - ay) - (by - ay) * (s.bx - ax);
    return !((d3 > 0) === (d4 > 0) && d3 !== 0 && d4 !== 0);
  };
  for (const s of walls) {
    const len = Math.hypot(s.bx - s.ax, s.by - s.ay), steps = Math.max(1, Math.ceil(len / (cell / 2)));
    if (!(len > 0)) continue;
    const ux = (s.bx - s.ax) / len, uy = (s.by - s.ay) / len;
    // The line's normal, pointing into the half turn [0, π) (angle) and its offset from a cell's middle.
    let nx = -uy, ny = ux;
    if (ny < 0 || (ny === 0 && nx < 0)) { nx = -nx; ny = -ny; }
    // Stored as one of 63 angles; the offset is measured along that stored normal, so the shader's sides agree.
    const ang = Math.round(Math.atan2(ny, nx) / Math.PI * 63) % 63;
    nx = Math.cos(ang / 63 * Math.PI); ny = Math.sin(ang / 63 * Math.PI);
    const seen = new Set(), lined = new Set();
    for (let k = 0; k <= steps; k++) {
      const x = s.ax + (s.bx - s.ax) * k / steps, y = s.ay + (s.by - s.ay) * k / steps;
      const ci = Math.floor((x - rect.x) / cell), cj = Math.floor((y - rect.y) / cell);
      for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
        const i = ci + di, j = cj + dj;
        if (i < 0 || j < 0 || i >= w || j >= h) continue;
        const c = j * w + i;
        if (Math.abs(di) <= 1 && Math.abs(dj) <= 1 && !seen.has(c)) {
          seen.add(c);
          if (i + 1 < w && cross(cx(i), cy(j), cx(i + 1), cy(j), s)) right[c] = 1;
          if (j + 1 < h && cross(cx(i), cy(j), cx(i), cy(j + 1), s)) down[c] = 1;
        }
        if (lined.has(c)) continue;
        lined.add(c);
        const px = cx(i), py = cy(j), t = (px - s.ax) * ux + (py - s.ay) * uy;
        if (t <= 0 || t >= len) continue;
        // Measured from the wall's nearest point to this cell (the stored angle is a little off: from the wall's
        // end the error grew along it).
        const qx = s.ax + ux * t, qy = s.ay + uy * t;
        const off = ((qx - px) * nx + (qy - py) * ny) / cell, d = Math.abs(off);
        if (d >= LINE_REACH || d >= lineD[c]) continue;
        lineD[c] = d; lineAng[c] = ang;
        lineOff[c] = Math.max(0, Math.min(254, Math.round((off / LINE_REACH * 0.5 + 0.5) * 254)));
      }
    }
  }
  return { rect, cell, w, h, right, down, lineAng, lineOff };
}

/** Cells whose centre is lit (polygons with holes, even-odd), by scanlines. */
export function litCells(grid, polys) {
  const { rect, cell, w, h } = grid, out = new Uint8Array(w * h);
  // 0.53.13: each edge filed under the rows it crosses (was every edge tested on every row: a directional light's lit
  // area on 3000 walls, ~15 000 corners × 200 rows, took ~120 ms each replan).
  const rows = Array.from({ length: h }, () => []);
  for (const p of polys) for (let i = 0; i < p.length; i += 2) {
    const j = (i + 2) % p.length;
    const ax = p[i], ay = p[i + 1], bx = p[j], by = p[j + 1];
    if (ay === by) continue;
    const lo = Math.min(ay, by), hi = Math.max(ay, by);
    const r0 = Math.max(0, Math.ceil((lo - rect.y) / cell - 0.5)), r1 = Math.min(h - 1, Math.floor((hi - rect.y) / cell - 0.5));
    for (let r = r0; r <= r1; r++) rows[r].push(ax, ay, bx, by);
  }
  for (let r = 0; r < h; r++) {
    const e = rows[r];
    if (!e.length) continue;
    const y = rect.y + (r + 0.5) * cell, xs = [];
    for (let k = 0; k < e.length; k += 4) {
      const ay = e[k + 1], by = e[k + 3];
      if ((ay > y) !== (by > y)) xs.push(e[k] + (y - ay) / (by - ay) * (e[k + 2] - e[k]));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil((xs[k] - rect.x) / cell - 0.5)), i1 = Math.min(w - 1, Math.floor((xs[k + 1] - rect.x) / cell - 0.5));
      for (let i = i0; i <= i1; i++) out[r * w + i] = 1;
    }
  }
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

/** Each cell's area (index + 1, 0: none), by scanlines over each area's polygons (even-odd: holes left out). */
export function areaCells(grid, areas) {
  const { rect, cell, w, h } = grid, out = new Uint16Array(w * h);
  areas.forEach((a, k) => {
    const id = Math.min(65535, k + 1);
    const edges = [];
    for (const p of a.polys) for (let i = 0; i < p.length; i += 2) { const j = (i + 2) % p.length; edges.push([p[i], p[i + 1], p[j], p[j + 1]]); }
    const r0 = Math.max(0, Math.floor((a.bbox[1] - rect.y) / cell)), r1 = Math.min(h - 1, Math.ceil((a.bbox[3] - rect.y) / cell));
    for (let r = r0; r <= r1; r++) {
      const y = rect.y + (r + 0.5) * cell, xs = [];
      for (const [ax, ay, bx, by] of edges) if ((ay > y) !== (by > y)) xs.push(ax + (y - ay) / (by - ay) * (bx - ax));
      xs.sort((u, v) => u - v);
      for (let q = 0; q + 1 < xs.length; q += 2) {
        const i0 = Math.max(0, Math.ceil((xs[q] - rect.x) / cell - 0.5)), i1 = Math.min(w - 1, Math.floor((xs[q + 1] - rect.x) / cell - 0.5));
        for (let i = i0; i <= i1; i++) out[r * w + i] = id;
      }
    }
  });
  return out;
}

/**
 * One light's lifts from the grid (0.51.9): the cells it lights, counted per area (`ids`: areaCells), over the
 * area's cells (a lamp: those within its range). No cutting at walls and no search for which area a piece is in:
 * with 3000 walls that took over a second per plan. Areas smaller than a cell get none.
 * Returns [{ polys, share, area }] as simplePlan.
 */
export function planByCells({ grid, ids, areas, litC, circle = null }) {
  const n = areas.length, lit = new Float64Array(n + 1), total = new Float64Array(n + 1);
  const { w, h, cell, rect } = grid;
  for (let c = 0; c < w * h; c++) if (litC[c] && ids[c]) lit[ids[c]]++;
  if (circle) {
    const r2 = circle.r * circle.r;
    const i0 = Math.max(0, Math.floor((circle.x - circle.r - rect.x) / cell)), i1 = Math.min(w - 1, Math.ceil((circle.x + circle.r - rect.x) / cell));
    const j0 = Math.max(0, Math.floor((circle.y - circle.r - rect.y) / cell)), j1 = Math.min(h - 1, Math.ceil((circle.y + circle.r - rect.y) / cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = rect.x + (i + 0.5) * cell - circle.x, y = rect.y + (j + 0.5) * cell - circle.y;
      if (x * x + y * y <= r2) { const id = ids[j * w + i]; if (id) total[id]++; }
    }
  } else for (let c = 0; c < w * h; c++) if (ids[c]) total[ids[c]]++;
  const out = [];
  for (let id = 1; id <= n; id++) {
    if (!(lit[id] > 0) || !(total[id] > 0)) continue;
    const share = Math.min(1, lit[id] / total[id]);
    if (share < SIMPLE.minShare) continue;
    out.push({ polys: areas[id - 1].polys, share, area: areas[id - 1] });
  }
  return out;
}

/**
 * Shadow Tint (0.52.0): within a radius of a point, measured round walls (the cells reachable from the point's cell
 * within r), with a soft last 15%: { data (a reach-map tile), at, areas: Set of area ids reached }.
 */
export function withinMap(grid, x, y, r, ids, litC = null, mask = null) {
  const n = grid.w * grid.h, src = new Uint8Array(n);
  const i = Math.floor((x - grid.rect.x) / grid.cell), j = Math.floor((y - grid.rect.y) / grid.cell);
  if (i >= 0 && j >= 0 && i < grid.w && j < grid.h) src[j * grid.w + i] = 1;
  // 0.52.1: where the light sees (its lit cells), the straight-line distance, so the edge is round; round walls the
  // steps go on from there (an 8-way walk alone made an octagon).
  let seed = null;
  if (litC) {
    seed = new Float32Array(n);
    const c = grid.cell, ox = (x - grid.rect.x) / c - 0.5, oy = (y - grid.rect.y) / c - 0.5;
    for (let q = 0; q < n; q++) {
      if (!litC[q] && !src[q]) continue;
      const qi = q % grid.w, qj = (q - qi) / grid.w;
      src[q] = 1; seed[q] = Math.hypot(qi - ox, qj - oy);
    }
  }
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

/** How open a doorway is: the share of it not covered by light-blocking edges lying along it (a door's own edge, Slow Doors' panels). */
export function doorOpenness(door, edges) {
  const dx = door.bx - door.ax, dy = door.by - door.ay, len = Math.hypot(dx, dy);
  if (!(len > 1)) return 0;
  const ux = dx / len, uy = dy / len;
  const spans = [];
  for (const e of edges) {
    const off = p => Math.abs((p[0] - door.ax) * uy - (p[1] - door.ay) * ux);
    if (off([e.ax, e.ay]) > 3 || off([e.bx, e.by]) > 3) continue;
    let t0 = (e.ax - door.ax) * ux + (e.ay - door.ay) * uy, t1 = (e.bx - door.ax) * ux + (e.by - door.ay) * uy;
    if (t0 > t1) [t0, t1] = [t1, t0];
    t0 = Math.max(0, t0); t1 = Math.min(len, t1);
    if (t1 > t0) spans.push([t0, t1]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  let covered = 0, end = 0;
  for (const [a, b] of spans) { if (b <= end) continue; covered += b - Math.max(a, end); end = b; }
  return Math.max(0, Math.min(1, 1 - covered / len));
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
    if (!(d.open > 0.01)) continue;
    const mx = (d.ax + d.bx) / 2, my = (d.ay + d.by) / 2, len = Math.hypot(d.bx - d.ax, d.by - d.ay);
    if (!(len > 1)) continue;
    const nx = -(d.by - d.ay) / len, ny = (d.bx - d.ax) / len, off = SIMPLE.cutWidth;
    const A = areaAt(areas, mx + nx * off, my + ny * off), B = areaAt(areas, mx - nx * off, my - ny * off);
    if (!A || !B || A === B) continue;
    const R0 = Math.min(DOOR.maxReach * g, Math.max(DOOR.minReach * g, len * DOOR.widthReach));
    for (const [from, to, side] of [[A, B, -1], [B, A, 1]]) {
      const sx = side < 0 ? 1 : -1;
      const L = liftAt(from, mx + nx * off * 2 * sx, my + ny * off * 2 * sx);
      const R = R0 * (L?.spread ?? spread);
      if (!(L?.lift > 0.003)) continue;
      const lift = Math.min(SIMPLE.cap, L.lift * DOOR.pass * d.open);
      if (!(lift > 0.003)) continue;
      const polys = geo.clip("intersection", to.polys, [circlePoly(mx, my, R)], Clipper);
      if (!(geo.polysArea(polys) > 1)) continue;
      out.push({ key: `door|${d.id}|${side}`, door: d.id, polys, lift, tint: L.tint, fade: [mx, my, R, 0], near: 0, area: to });
    }
  }
  return out;
}

/* ---- Easing (0.51.2): lifts glide to their new values ---- */

export const EASE_MS = 300;

/**
 * Step shown lifts toward their targets: shown Map key → { cur, target }. Linear, EASE_MS for a full change
 * (at least 1/8 of the way per second's step so tiny changes finish). Returns whether anything moved.
 */
export function easeLifts(shown, dt) {
  let moved = false;
  const step = Math.max(0, dt) / EASE_MS;
  for (const s of shown.values()) {
    if (s.cur === s.target) continue;
    const d = s.target - s.cur, k = Math.max(Math.abs(s.span ?? d), 0.02) * step;
    s.cur = Math.abs(d) <= k ? s.target : s.cur + Math.sign(d) * k;
    moved = true;
  }
  return moved;
}

export const SIMPLE_VERT = `
precision highp float;
attribute vec2 aVertexPosition;
attribute vec3 aTint;
attribute float aLift;
attribute vec4 aFade;
attribute vec4 aFlags;
attribute vec4 aOwn;
attribute float aCap;
uniform mat3 projectionMatrix;
uniform mat3 translationMatrix;
varying vec2 vWorld;
varying vec3 vTint;
varying float vLift;
varying vec4 vFade;
varying vec4 vFlags;
varying vec4 vOwn;
varying float vCap;
void main() {
  vWorld = aVertexPosition; vTint = aTint; vLift = aLift; vFade = aFade; vFlags = aFlags; vOwn = aOwn; vCap = aCap;
  gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0);
}`;

export const SIMPLE_FRAG = `
precision highp float;
varying vec2 vWorld;
varying vec3 vTint;
varying float vLift;
varying vec4 vFade;
varying vec4 vFlags;
varying vec4 vOwn;      // 0.53.4: a lamp's own light: its middle, bright and dim radius (px; dim 0: even, a directional light)
varying float vCap;     // 0.53.4: the most its bounce may lift there, × its own light (0: no cap)
// A light's own light at this point, 0-1 of its bright zone: 1 there, half in its dim zone, fading at its edge.
float ownLight() {
  if (vOwn.w <= 0.0) return 1.0;
  float d = distance(vWorld, vOwn.xy), br = min(vOwn.z, vOwn.w);
  float l = br > 0.0 ? mix(1.0, 0.5, smoothstep(br * 0.85, br * 1.15 + 1.0, d)) : 0.5;
  return l * (1.0 - smoothstep(vOwn.w * 0.8, vOwn.w, d));
}
uniform sampler2D uNear;   // each light's reach map, a tile each (R near, G walls, B area); NEAREST
uniform vec4 uNearRect;    // a tile's world rect
uniform vec2 uNearSize;    // a tile's cells
uniform vec3 uNearAtlas;   // the atlas's texels (w, h) and tiles per row
// Nearness blended from the four cells round this point, only those of this area (z: its index + 1, mod 255) that
// can be reached from the point's own cell without crossing a wall (0.51.4: per area; 0.51.6: per side of a wall).
vec4 nearTexel(vec2 c) {
  float tile = vFlags.w, col = mod(tile, uNearAtlas.z), row = floor(tile / uNearAtlas.z);
  return texture2D(uNear, (clamp(c, vec2(0.0), uNearSize - 1.0) + vec2(col, row) * uNearSize + 0.5) / uNearAtlas.xy);
}
// 1 if a point (d: the cell's middle minus the point, in cells) is on the same side of the cell's wall line as its
// middle (or it has none). Line: G's low 6 bits its normal's angle (63 none), A its offset (±LINE_REACH cells).
float onSide(vec4 s, vec2 d) {
  float a = mod(floor(s.g * 255.0 + 0.5), 64.0);
  if (a > 62.5) return 1.0;
  float th = a / 63.0 * 3.14159265, off = (floor(s.a * 255.0 + 0.5) / 254.0 - 0.5) * 2.0 * ${LINE_REACH.toFixed(1)};
  vec2 n = vec2(cos(th), sin(th));
  float sp = dot(-d, n) - off, sc = -off;
  return sp * sc >= 0.0 ? 1.0 : 0.0;
}
float nearAt(vec2 world, float id) {
  vec2 t = (world - uNearRect.xy) / uNearRect.zw * uNearSize - 0.5;
  vec2 b0 = floor(t), f = t - b0;
  vec4 s0 = nearTexel(b0), s1 = nearTexel(b0 + vec2(1.0, 0.0)), s2 = nearTexel(b0 + vec2(0.0, 1.0)), s3 = nearTexel(b0 + vec2(1.0));
  // Walls: G × 255 = 64 (on its right) + 128 (below).
  float g0 = floor(s0.g * 255.0 + 0.5), g1 = floor(s1.g * 255.0 + 0.5), g2 = floor(s2.g * 255.0 + 0.5);
  float e01 = 1.0 - step(0.5, mod(floor(g0 / 64.0), 2.0)), e23 = 1.0 - step(0.5, mod(floor(g2 / 64.0), 2.0));
  float e02 = 1.0 - step(0.5, floor(g0 / 128.0)), e13 = 1.0 - step(0.5, floor(g1 / 128.0));
  // Which cells the point's own cell (the nearest) reaches round the 2 x 2 block.
  float ox = step(0.5, f.x), oy = step(0.5, f.y);
  float c0 = (1.0 - ox) * (1.0 - oy), c1 = ox * (1.0 - oy), c2 = (1.0 - ox) * oy, c3 = ox * oy;
  for (int k = 0; k < 2; k++) {
    c0 = max(c0, max(c1 * e01, c2 * e02));
    c1 = max(c1, max(c0 * e01, c3 * e13));
    c2 = max(c2, max(c0 * e02, c3 * e23));
    c3 = max(c3, max(c1 * e13, c2 * e23));
  }
  vec4 ids = floor(vec4(s0.b, s1.b, s2.b, s3.b) * 255.0 + 0.5);
  vec4 same = id < 0.5 ? vec4(1.0) : (vec4(1.0) - step(vec4(0.5), abs(ids - id)));
  // 0.52.2: and on this point's side of each cell's wall line (a slanted wall through the block).
  vec4 keep = same * vec4(onSide(s0, -f), onSide(s1, vec2(1.0, 0.0) - f), onSide(s2, vec2(0.0, 1.0) - f), onSide(s3, vec2(1.0) - f));
  // The own cell (the nearest kept one) and the cells it reaches round the block without crossing a wall.
  vec4 nearest = vec4((1.0 - ox) * (1.0 - oy), ox * (1.0 - oy), (1.0 - ox) * oy, ox * oy);
  float ownKept = dot(keep, nearest * vec4(c0, c1, c2, c3));
  vec4 use = ownKept > 0.5 ? keep * vec4(c0, c1, c2, c3) : keep;
  vec4 w = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y) * use;
  float ws = w.x + w.y + w.z + w.w;
  if (ws > 1e-4) return dot(w, vec4(s0.r, s1.r, s2.r, s3.r)) / ws;
  // 0.52.2: none of the 4 cells is in this point's area (a thin strip along a slanted wall): the nearest of its own
  // cells a step further out (a 4 x 4 block), by distance. It was 0 there: a sawtooth of dark steps along the wall.
  float acc = 0.0, wsum = 0.0;
  for (int dj = -1; dj <= 2; dj++) for (int di = -1; di <= 2; di++) {
    vec4 s = nearTexel(b0 + vec2(float(di), float(dj)));
    if (abs(floor(s.b * 255.0 + 0.5) - id) > 0.5 && id > 0.5) continue;
    vec2 d = vec2(float(di), float(dj)) - f;
    if (onSide(s, d) < 0.5) continue;
    float k = 1.0 / (0.05 + dot(d, d));
    acc += k * s.r; wsum += k;
  }
  return wsum > 0.0 ? acc / wsum : 0.0;
}
float simpleLift() {
  // 0.53.11: nothing past a lamp's dim radius (its cap is its own light there: 0) or a fade's end: no texture reads.
  // Its mesh covers its whole area (a big open area: the whole scene, ~11 ms of the graphics card for three lamps).
  if (vCap > 0.0 && vOwn.w > 0.0 && distance(vWorld, vOwn.xy) >= vOwn.w) return 0.0;
  if (vFade.z > 0.0 && distance(vWorld, vFade.xy) >= vFade.z) return 0.0;
  float b = vLift;
  if (vFade.z > 0.0) b *= 1.0 - smoothstep(vFade.w, 1.0, distance(vWorld, vFade.xy) / vFade.z);
  // Reach: this light's own map (its Spread already in it).
  if (vFlags.x > 0.0) b *= pow(max(nearAt(vWorld, vFlags.z), 0.0), vFlags.x);
  // 0.53.4: never brighter than a share of the light's own light here.
  if (vCap > 0.0) b = min(b, vCap * ownLight());
  return b;
}
uniform vec3 uDark;
uniform vec3 uBright;
uniform float uAdd;        // lights adding up: drawn again as the companion, its share x this
void main() {
  float b = simpleLift();
  vec3 c = mix(uDark, uBright * vTint, b);
  if (uAdd > 0.0) c = clamp(max(c - uDark, vec3(0.0)) / max(vec3(1.0) - uDark, vec3(1e-3)), 0.0, 1.0) * uAdd;
  gl_FragColor = vec4(max(c, vec3(0.0)), 1.0);
}`;

/**
 * Seeing (0.51.1): the same triangles drawn into Foundry's vision (its `vision.light`, brightest wins, under the
 * sight mask so walls still hide): a lifted area counts as lit for what players see and explore, fully from a
 * lift of 1/8 up, fading out with a lamp's lift. Only lights with Dim light on.
 */
export const SIMPLE_SEE_FRAG = `
precision highp float;
varying vec2 vWorld;
varying vec3 vTint;
varying float vLift;
varying vec4 vFade;
varying vec4 vFlags;
varying vec4 vOwn;      // 0.53.4: a lamp's own light: its middle, bright and dim radius (px; dim 0: even, a directional light)
varying float vCap;     // 0.53.4: the most its bounce may lift there, × its own light (0: no cap)
// A light's own light at this point, 0-1 of its bright zone: 1 there, half in its dim zone, fading at its edge.
float ownLight() {
  if (vOwn.w <= 0.0) return 1.0;
  float d = distance(vWorld, vOwn.xy), br = min(vOwn.z, vOwn.w);
  float l = br > 0.0 ? mix(1.0, 0.5, smoothstep(br * 0.85, br * 1.15 + 1.0, d)) : 0.5;
  return l * (1.0 - smoothstep(vOwn.w * 0.8, vOwn.w, d));
}
uniform sampler2D uNear;   // each light's reach map, a tile each (R near, G walls, B area); NEAREST
uniform vec4 uNearRect;    // a tile's world rect
uniform vec2 uNearSize;    // a tile's cells
uniform vec3 uNearAtlas;   // the atlas's texels (w, h) and tiles per row
// Nearness blended from the four cells round this point, only those of this area (z: its index + 1, mod 255) that
// can be reached from the point's own cell without crossing a wall (0.51.4: per area; 0.51.6: per side of a wall).
vec4 nearTexel(vec2 c) {
  float tile = vFlags.w, col = mod(tile, uNearAtlas.z), row = floor(tile / uNearAtlas.z);
  return texture2D(uNear, (clamp(c, vec2(0.0), uNearSize - 1.0) + vec2(col, row) * uNearSize + 0.5) / uNearAtlas.xy);
}
// 1 if a point (d: the cell's middle minus the point, in cells) is on the same side of the cell's wall line as its
// middle (or it has none). Line: G's low 6 bits its normal's angle (63 none), A its offset (±LINE_REACH cells).
float onSide(vec4 s, vec2 d) {
  float a = mod(floor(s.g * 255.0 + 0.5), 64.0);
  if (a > 62.5) return 1.0;
  float th = a / 63.0 * 3.14159265, off = (floor(s.a * 255.0 + 0.5) / 254.0 - 0.5) * 2.0 * ${LINE_REACH.toFixed(1)};
  vec2 n = vec2(cos(th), sin(th));
  float sp = dot(-d, n) - off, sc = -off;
  return sp * sc >= 0.0 ? 1.0 : 0.0;
}
float nearAt(vec2 world, float id) {
  vec2 t = (world - uNearRect.xy) / uNearRect.zw * uNearSize - 0.5;
  vec2 b0 = floor(t), f = t - b0;
  vec4 s0 = nearTexel(b0), s1 = nearTexel(b0 + vec2(1.0, 0.0)), s2 = nearTexel(b0 + vec2(0.0, 1.0)), s3 = nearTexel(b0 + vec2(1.0));
  // Walls: G × 255 = 64 (on its right) + 128 (below).
  float g0 = floor(s0.g * 255.0 + 0.5), g1 = floor(s1.g * 255.0 + 0.5), g2 = floor(s2.g * 255.0 + 0.5);
  float e01 = 1.0 - step(0.5, mod(floor(g0 / 64.0), 2.0)), e23 = 1.0 - step(0.5, mod(floor(g2 / 64.0), 2.0));
  float e02 = 1.0 - step(0.5, floor(g0 / 128.0)), e13 = 1.0 - step(0.5, floor(g1 / 128.0));
  // Which cells the point's own cell (the nearest) reaches round the 2 x 2 block.
  float ox = step(0.5, f.x), oy = step(0.5, f.y);
  float c0 = (1.0 - ox) * (1.0 - oy), c1 = ox * (1.0 - oy), c2 = (1.0 - ox) * oy, c3 = ox * oy;
  for (int k = 0; k < 2; k++) {
    c0 = max(c0, max(c1 * e01, c2 * e02));
    c1 = max(c1, max(c0 * e01, c3 * e13));
    c2 = max(c2, max(c0 * e02, c3 * e23));
    c3 = max(c3, max(c1 * e13, c2 * e23));
  }
  vec4 ids = floor(vec4(s0.b, s1.b, s2.b, s3.b) * 255.0 + 0.5);
  vec4 same = id < 0.5 ? vec4(1.0) : (vec4(1.0) - step(vec4(0.5), abs(ids - id)));
  // 0.52.2: and on this point's side of each cell's wall line (a slanted wall through the block).
  vec4 keep = same * vec4(onSide(s0, -f), onSide(s1, vec2(1.0, 0.0) - f), onSide(s2, vec2(0.0, 1.0) - f), onSide(s3, vec2(1.0) - f));
  // The own cell (the nearest kept one) and the cells it reaches round the block without crossing a wall.
  vec4 nearest = vec4((1.0 - ox) * (1.0 - oy), ox * (1.0 - oy), (1.0 - ox) * oy, ox * oy);
  float ownKept = dot(keep, nearest * vec4(c0, c1, c2, c3));
  vec4 use = ownKept > 0.5 ? keep * vec4(c0, c1, c2, c3) : keep;
  vec4 w = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y) * use;
  float ws = w.x + w.y + w.z + w.w;
  if (ws > 1e-4) return dot(w, vec4(s0.r, s1.r, s2.r, s3.r)) / ws;
  // 0.52.2: none of the 4 cells is in this point's area (a thin strip along a slanted wall): the nearest of its own
  // cells a step further out (a 4 x 4 block), by distance. It was 0 there: a sawtooth of dark steps along the wall.
  float acc = 0.0, wsum = 0.0;
  for (int dj = -1; dj <= 2; dj++) for (int di = -1; di <= 2; di++) {
    vec4 s = nearTexel(b0 + vec2(float(di), float(dj)));
    if (abs(floor(s.b * 255.0 + 0.5) - id) > 0.5 && id > 0.5) continue;
    vec2 d = vec2(float(di), float(dj)) - f;
    if (onSide(s, d) < 0.5) continue;
    float k = 1.0 / (0.05 + dot(d, d));
    acc += k * s.r; wsum += k;
  }
  return wsum > 0.0 ? acc / wsum : 0.0;
}
float simpleLift() {
  // 0.53.11: nothing past a lamp's dim radius (its cap is its own light there: 0) or a fade's end: no texture reads.
  // Its mesh covers its whole area (a big open area: the whole scene, ~11 ms of the graphics card for three lamps).
  if (vCap > 0.0 && vOwn.w > 0.0 && distance(vWorld, vOwn.xy) >= vOwn.w) return 0.0;
  if (vFade.z > 0.0 && distance(vWorld, vFade.xy) >= vFade.z) return 0.0;
  float b = vLift;
  if (vFade.z > 0.0) b *= 1.0 - smoothstep(vFade.w, 1.0, distance(vWorld, vFade.xy) / vFade.z);
  // Reach: this light's own map (its Spread already in it).
  if (vFlags.x > 0.0) b *= pow(max(nearAt(vWorld, vFlags.z), 0.0), vFlags.x);
  // 0.53.4: never brighter than a share of the light's own light here.
  if (vCap > 0.0) b = min(b, vCap * ownLight());
  return b;
}
void main() {
  float b = simpleLift() * vFlags.y;
  // Fully seen until the lift is almost nothing (0.51.5: from 1/8 before; Foundry's fog ends where seeing does, a
  // hard, blobby edge in dim shade): the shade has faded to black by the time the fog takes over.
  gl_FragColor = vec4(clamp(b * 40.0, 0.0, 1.0), 0.0, 0.0, 1.0);
}`;
