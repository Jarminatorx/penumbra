/**
 * Penumbra – Bounce: pure geometry.
 *
 * PURE: no Foundry globals, no DOM, no canvas. Clipper (clipper-lib, Foundry's
 * ClipperLib global) is passed in where it's needed. Node-tested
 * (test/unit/bounce-geometry.test.js).
 *
 * Polygon helpers, Clipper operations, wall cuts, and where a directional
 * light lands (directionalLitArea): its parallel lit area for the walls that
 * reach the sky, minus each lower wall's shadow band (its height ÷
 * tan(altitude) long). core/bounce/simple.js plans the bounce from these.
 */

import { fromPath, pointInPolygon, positive, toPath } from "../polygon.js";

/* -------------------------------------------- */
/*  Polygons                                    */
/* -------------------------------------------- */

/** Even-odd over several polygons (outer rings and their holes, as Clipper returns them). */
export function pointInPolygons(polys, x, y) {
  let inside = false;
  for (const p of polys ?? []) if (pointInPolygon(p, x, y)) inside = !inside;
  return inside;
}

/* -------------------------------------------- */
/*  Clipper                                     */
/* -------------------------------------------- */

/**
 * A Clipper boolean of two sets of flat polygons ("intersection",
 * "difference", "union"). Subjects and clips are each filled non-zero, with
 * their outlines oriented as given (so a set from Clipper keeps its holes).
 * Returns flat polygons: outer rings and holes, for even-odd use.
 */
export function clip(op, subjects, clips, Clipper, { clipFill = "evenodd" } = {}) {
  if (!Clipper) return [];
  const types = { intersection: Clipper.ClipType.ctIntersection, difference: Clipper.ClipType.ctDifference, union: Clipper.ClipType.ctUnion };
  const c = new Clipper.Clipper();
  const EO = Clipper.PolyFillType.pftEvenOdd, NZ = Clipper.PolyFillType.pftNonZero;
  // Shapes filled non-zero are simple outlines: wind them all the same way, so overlaps add up.
  const orient = p => positive(p, Clipper);
  const subs = (subjects ?? []).filter(f => f?.length >= 6).map(toPath).map(p => (op === "union" ? orient(p) : p));
  const cls = (clips ?? []).filter(f => f?.length >= 6).map(toPath).map(p => (clipFill === "nonzero" ? orient(p) : p));
  if (!subs.length) return [];
  c.AddPaths(subs, Clipper.PolyType.ptSubject, true);
  if (cls.length) c.AddPaths(cls, Clipper.PolyType.ptClip, true);
  const sol = new Clipper.Paths();
  // Union: overlapping shapes merge (non-zero). Otherwise outer rings and holes (even-odd).
  c.Execute(types[op], sol, op === "union" ? NZ : EO, op === "union" || clipFill === "nonzero" ? NZ : EO);
  return sol.map(fromPath).filter(f => f.length >= 6);
}

/** Area of a set of polygons with holes (even-odd: holes subtract). */
export function polysArea(polys) {
  let a = 0;
  for (const p of polys ?? []) {
    let s = 0;
    for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) s += p[j] * p[i + 1] - p[i] * p[j + 1];
    a += s / 2;
  }
  return Math.abs(a);
}

/**
 * Split a Clipper result (outer rings and holes) into separate pieces: each
 * outer ring with the holes inside it. Orientation tells them apart.
 */
export function pieces(polys) {
  const signed = p => { let s = 0; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) s += p[j] * p[i + 1] - p[i] * p[j + 1]; return s / 2; };
  if (!polys?.length) return [];
  const withArea = polys.map(p => ({ p, a: signed(p) }));
  // The orientation of the biggest ring is "outer".
  const outerSign = Math.sign(withArea.reduce((m, x) => (Math.abs(x.a) > Math.abs(m.a) ? x : m)).a) || 1;
  const outers = withArea.filter(x => Math.sign(x.a) === outerSign).map(x => ({ outer: x.p, area: Math.abs(x.a), holes: [] }));
  for (const h of withArea.filter(x => Math.sign(x.a) !== outerSign)) {
    const host = outers.filter(o => pointInPolygon(o.outer, h.p[0], h.p[1])).sort((a, b) => a.area - b.area)[0];
    if (host) { host.holes.push(h.p); host.area -= Math.abs(h.a); }
  }
  return outers;
}

/* -------------------------------------------- */
/*  Where a directional light lands             */
/* -------------------------------------------- */

/** The band a wall's shadow covers on the floor: from where its bottom's shadow falls to where its top's does. */
export function shadowBand(seg, travel, near, far) {
  const { ax, ay, bx, by } = seg;
  return [ax + travel.x * near, ay + travel.y * near, bx + travel.x * near, by + travel.y * near,
    bx + travel.x * far, by + travel.y * far, ax + travel.x * far, ay + travel.y * far];
}

/**
 * Where a directional light lands on the floor, as polygons with holes.
 * - rect: the scene rectangle; toLight: degrees (0 = east, 90 = south), the way to the light;
 *   altitude: degrees above the horizon; floor: the floor's elevation (scene units);
 *   pxPerUnit: pixels per scene unit.
 * - segments: walls that stop light {ax, ay, bx, by, bottom, top} (elevations;
 *   ±Infinity for none); walls that reach the sky go to `parallelLit`
 *   (Directional's parallelLitPolygon), lower ones cast a band.
 */
export function directionalLitArea({ rect, toLight, altitude, floor = 0, pxPerUnit, segments, parallelLit, Clipper }) {
  const t = toLight * Math.PI / 180;
  const travel = { x: -Math.cos(t), y: -Math.sin(t) };
  const tanAlt = Math.tan(Math.min(89.9, Math.max(0.1, altitude)) * Math.PI / 180);
  const tall = [], bands = [];
  for (const s of segments) {
    const bottom = Number.isFinite(s.bottom) ? s.bottom : -Infinity, top = Number.isFinite(s.top) ? s.top : Infinity;
    if (top <= floor) continue;                                  // below the floor: no shadow here
    const near = Math.max(0, bottom - floor) * pxPerUnit / tanAlt;
    if (top === Infinity && near === 0) { tall.push(s); continue; }
    const far = top === Infinity ? Math.hypot(rect.width, rect.height) * 2 : (top - floor) * pxPerUnit / tanAlt;
    // Standing on the floor and casting past the scene's far side: as good as a full-height wall (cheaper).
    if (near === 0 && far >= Math.hypot(rect.width, rect.height)) { tall.push(s); continue; }
    if (far > near + 0.5) bands.push(shadowBand(s, travel, near, far));
  }
  const base = parallelLit(rect, toLight, tall);
  if (!bands.length) return [base];
  return clip("difference", [base], clip("union", bands, [], Clipper), Clipper);
}

/** Thin rectangles along walls (to cut the lit area apart at every wall). */
export function wallCuts(segments, width = 1.5, extend = 0) {
  const out = [];
  for (const s of segments) {
    const ex = s.bx - s.ax, ey = s.by - s.ay, len = Math.hypot(ex, ey);
    if (!(len > 1e-6)) continue;
    const nx = -ey / len * width / 2, ny = ex / len * width / 2;
    const ux = ex / len * (width / 2 + extend), uy = ey / len * (width / 2 + extend);   // a little past each end
    out.push([s.ax - ux + nx, s.ay - uy + ny, s.bx + ux + nx, s.by + uy + ny, s.bx + ux - nx, s.by + uy - ny, s.ax - ux - nx, s.ay - uy - ny]);
  }
  return out;
}
