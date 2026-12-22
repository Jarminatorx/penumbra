import { pointInPolygon } from "./polygon.js";

const cross = (ax, ay, bx, by) => ax * by - ay * bx;

/**
 * Segments cut where they cross each other or one ends on another's middle (0.50.31), so the wall graph finds the
 * closed shapes they make. Exported for tests.
 */
export function splitAtCrossings(segs, eps = 0.5) {
  const cuts = segs.map(() => []);
  const n = segs.length;
  for (let i = 0; i < n; i++) {
    const p = segs[i], rx = p.bx - p.ax, ry = p.by - p.ay;
    const pl = Math.hypot(rx, ry);
    if (!(pl > 0)) continue;
    const px0 = Math.min(p.ax, p.bx) - eps, px1 = Math.max(p.ax, p.bx) + eps, py0 = Math.min(p.ay, p.by) - eps, py1 = Math.max(p.ay, p.by) + eps;
    for (let j = i + 1; j < n; j++) {
      const q = segs[j];
      if (Math.max(q.ax, q.bx) < px0 || Math.min(q.ax, q.bx) > px1 || Math.max(q.ay, q.by) < py0 || Math.min(q.ay, q.by) > py1) continue;
      const sx = q.bx - q.ax, sy = q.by - q.ay, ql = Math.hypot(sx, sy);
      if (!(ql > 0)) continue;
      const den = rx * sy - ry * sx;
      if (Math.abs(den) < 1e-9) continue;   // parallel: nothing to cut
      const wx = q.ax - p.ax, wy = q.ay - p.ay;
      const t = (wx * sy - wy * sx) / den, u = (wx * ry - wy * rx) / den;
      const et = eps / pl, eu = eps / ql;
      if (t < -et || t > 1 + et || u < -eu || u > 1 + eu) continue;
      if (t > et && t < 1 - et) cuts[i].push(t);
      if (u > eu && u < 1 - eu) cuts[j].push(u);
    }
  }
  const out = [];
  segs.forEach((s, i) => {
    const ts = [0, ...cuts[i].sort((a, b) => a - b), 1];
    for (let k = 0; k + 1 < ts.length; k++) {
      if (ts[k + 1] - ts[k] < 1e-6) continue;
      out.push({ ax: s.ax + (s.bx - s.ax) * ts[k], ay: s.ay + (s.by - s.ay) * ts[k], bx: s.ax + (s.bx - s.ax) * ts[k + 1], by: s.ay + (s.by - s.ay) * ts[k + 1] });
    }
  });
  return out;
}


/**
 * Build the planar graph of fully blocking walls and its faces.
 *
 * @param {{ax:number, ay:number, bx:number, by:number, weight?:number, oneWay?:number}[]} segments
 *   topA/topB (optional): the wall's top elevation at each end; walls with a
 *   top stay out of the graph (light can pass over them).
 *   weight: 1 = blocks, 0.5 = limited (two block). oneWay: 0, or ±1 = blocks
 *   only when cross(b - a, light - a) has that sign.
 * @param {{snap?:number}} [options]  endpoints closer than `snap` px are joined.
 * @returns {{
 *   edges: {ax:number, ay:number, bx:number, by:number, weight:number, oneWay:number, left:number, right:number}[],
 *   faces: {id:number, points:number[], area:number, minX:number, minY:number, maxX:number, maxY:number}[]
 * }}
 *   left/right: face on the side where cross(b - a, p - a) is > 0 / < 0.
 *   0 = the unbounded face. -1 on both = not in the graph (always counts).
 *   Faces are the bounded ones only (id ≥ 1), points flat and positive.
 */
export function buildWallGraph(segments, { snap = 0.5 } = {}) {
  const edges = [];
  const graphEdges = [];               // indices into edges
  const seen = new Set();
  const vKey = (x, y) => `${Math.round(x / snap)},${Math.round(y / snap)}`;

  for (const s of segments) {
    if (!(Math.hypot(s.bx - s.ax, s.by - s.ay) > 1e-6)) continue;
    const weight = s.weight ?? 1, oneWay = s.oneWay ?? 0;
    if (!(weight > 0)) continue;
    const topA = s.topA ?? Infinity, topB = s.topB ?? Infinity, botA = s.botA ?? -Infinity, botB = s.botB ?? -Infinity;
    const e = { ax: s.ax, ay: s.ay, bx: s.bx, by: s.by, weight, oneWay, topA, topB, botA, botB, left: -1, right: -1 };
    // Walls with a top or a raised bottom (light may pass over or under) never close a room.
    if (weight >= 1 && !oneWay && topA === Infinity && topB === Infinity && botA === -Infinity && botB === -Infinity) {
      const ka = vKey(e.ax, e.ay), kb = vKey(e.bx, e.by);
      if (ka === kb) continue;
      const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      if (seen.has(k)) continue;         // duplicate wall: would double-count
      seen.add(k);
      e.ka = ka; e.kb = kb;
      graphEdges.push(edges.length);
    }
    edges.push(e);
  }

  // Vertices, and half-edges 2i (a→b) and 2i+1 (b→a) for graph edge i.
  const vIndex = new Map(), vx = [], vy = [];
  const vert = (k, x, y) => {
    let i = vIndex.get(k);
    if (i === undefined) { i = vx.length; vIndex.set(k, i); vx.push(x); vy.push(y); }
    return i;
  };
  const hFrom = [], hTo = [];
  for (const ei of graphEdges) {
    const e = edges[ei];
    const a = vert(e.ka, e.ax, e.ay), b = vert(e.kb, e.bx, e.by);
    hFrom.push(a, b); hTo.push(b, a);
  }
  const H = hFrom.length;

  // Outgoing half-edges around each vertex, sorted by angle.
  const out = vx.map(() => []);
  for (let h = 0; h < H; h++) out[hFrom[h]].push(h);
  const ang = h => Math.atan2(vy[hTo[h]] - vy[hFrom[h]], vx[hTo[h]] - vx[hFrom[h]]);
  const pos = new Int32Array(H);
  for (const list of out) {
    list.sort((p, q) => ang(p) - ang(q));
    list.forEach((h, i) => { pos[h] = i; });
  }
  // Face on the left (cross > 0): at the head of h, take the edge just
  // clockwise of h's twin.
  const next = h => {
    const t = h ^ 1, list = out[hFrom[t]];
    return list[(pos[t] - 1 + list.length) % list.length];
  };

  // Trace cycles.
  const cycleOf = new Int32Array(H).fill(-1);
  const cycles = [];
  for (let h0 = 0; h0 < H; h0++) {
    if (cycleOf[h0] >= 0) continue;
    const hs = [];
    let h = h0, guard = 0;
    while (cycleOf[h] < 0 && guard++ <= H) { cycleOf[h] = cycles.length; hs.push(h); h = next(h); }
    let area = 0;
    for (const k of hs) area += cross(vx[hFrom[k]], vy[hFrom[k]], vx[hTo[k]], vy[hTo[k]]);
    cycles.push({ hs, area: area / 2 });
  }

  // Connected components (to tell a component's own faces from enclosing ones).
  const parent = vx.map((_, i) => i);
  const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  for (let h = 0; h < H; h += 2) parent[find(hFrom[h])] = find(hTo[h]);

  // Bounded faces: positive cycles.
  const AREA_EPS = 1e-6;
  const faces = [];
  const faceOfCycle = new Int32Array(cycles.length).fill(0);
  cycles.forEach((c, ci) => {
    if (c.area <= AREA_EPS) return;
    const points = removeSpurs(c.hs.map(h => [vx[hFrom[h]], vy[hFrom[h]]]));
    if (points.length < 6) return;
    const id = faces.length + 1;
    faceOfCycle[ci] = id;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < points.length; i += 2) {
      minX = Math.min(minX, points[i]); maxX = Math.max(maxX, points[i]);
      minY = Math.min(minY, points[i + 1]); maxY = Math.max(maxY, points[i + 1]);
    }
    faces.push({ id, points, area: c.area, minX, minY, maxX, maxY, comp: find(hFrom[c.hs[0]]) });
  });

  // An outer cycle belongs to the smallest face of another component around it.
  cycles.forEach((c, ci) => {
    if (c.area > AREA_EPS) return;
    const v = hFrom[c.hs[0]], comp = find(v);
    faceOfCycle[ci] = smallestFaceAt(faces, vx[v], vy[v], f => f.comp !== comp);
  });

  graphEdges.forEach((ei, i) => {
    const e = edges[ei];
    e.left = faceOfCycle[cycleOf[2 * i]];
    e.right = faceOfCycle[cycleOf[2 * i + 1]];
    delete e.ka; delete e.kb;
  });
  for (const f of faces) delete f.comp;
  return { edges, faces };
}

/** Drop zero-width spikes (a dangling wall walked out and back); returns flat points. */
function removeSpurs(pts) {
  const same = (p, q) => Math.abs(p[0] - q[0]) < 1e-9 && Math.abs(p[1] - q[1]) < 1e-9;
  let changed = true, list = pts;
  while (changed && list.length > 2) {
    changed = false;
    const res = [];
    for (const p of list) {
      if (res.length && same(res[res.length - 1], p)) { changed = true; continue; }
      if (res.length >= 2 && same(res[res.length - 2], p)) { res.pop(); changed = true; continue; }
      res.push(p);
    }
    // Wrap-around spikes.
    while (res.length > 2 && (same(res[res.length - 1], res[1]) || same(res[0], res[res.length - 1]))) {
      if (same(res[0], res[res.length - 1])) res.pop();
      else { res.shift(); res.pop(); }
      changed = true;
    }
    list = res;
  }
  return list.length >= 3 ? list.flat() : [];
}

function smallestFaceAt(faces, x, y, filter = () => true) {
  let best = 0, bestArea = Infinity;
  for (const f of faces) {
    if (x < f.minX || x > f.maxX || y < f.minY || y > f.maxY || f.area >= bestArea) continue;
    if (!filter(f) || !pointInPolygon(f.points, x, y)) continue;
    best = f.id; bestArea = f.area;
  }
  return best;
}

/**
 * Where a light sits in the graph.
 * @returns {{face:number, containing:number[]}}  face = smallest bounded face
 *   around (x, y), 0 if none; containing = every face around it (never filled).
 */
export function locateLight(graph, x, y) {
  const containing = [];
  for (const f of graph.faces) {
    if (x < f.minX || x > f.maxX || y < f.minY || y > f.maxY) continue;
    if (pointInPolygon(f.points, x, y)) containing.push(f.id);
  }
  return { face: smallestFaceAt(graph.faces, x, y), containing };
}
