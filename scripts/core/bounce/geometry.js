// Clipper (Foundry's ClipperLib global) is passed in where it's needed, which keeps this file free of Foundry globals.

import { fromPath, pointInPolygon, positive, toPath } from "../polygon.js";

// Even-odd over several polygons (outer rings and their holes, as Clipper returns them).
export function pointInPolygons(polys, x, y) {
  let inside = false;
  for (const p of polys ?? []) if (pointInPolygon(p, x, y)) inside = !inside;
  return inside;
}

const clipperPaths = polys => (polys ?? []).filter(f => f?.length >= 6).map(toPath);

// Shapes filled non-zero are simple outlines: wind them all the same way, so overlaps add up.
const woundAlike = (paths, Clipper) => paths.map(p => positive(p, Clipper));

const clipTypeOf = (op, Clipper) => ({
  intersection: Clipper.ClipType.ctIntersection, difference: Clipper.ClipType.ctDifference, union: Clipper.ClipType.ctUnion
})[op];

const fillTypeOf = (nonZero, Clipper) => (nonZero ? Clipper.PolyFillType.pftNonZero : Clipper.PolyFillType.pftEvenOdd);

function clipPaths({ op, subjects, clips, clipNonZero }, Clipper) {
  if (!Clipper) return [];
  const union = op === "union";
  const subs = union ? woundAlike(clipperPaths(subjects), Clipper) : clipperPaths(subjects);
  const cls = clipNonZero ? woundAlike(clipperPaths(clips), Clipper) : clipperPaths(clips);
  if (!subs.length) return [];
  const c = new Clipper.Clipper();
  c.AddPaths(subs, Clipper.PolyType.ptSubject, true);
  if (cls.length) c.AddPaths(cls, Clipper.PolyType.ptClip, true);
  const sol = new Clipper.Paths();
  // Union: overlapping shapes merge (non-zero). Otherwise outer rings and holes (even-odd).
  c.Execute(clipTypeOf(op, Clipper), sol, fillTypeOf(union, Clipper), fillTypeOf(union || clipNonZero, Clipper));
  return sol.map(fromPath).filter(f => f.length >= 6);
}

// A Clipper boolean ("intersection", "difference", "union") of two sets of flat polygons. Outlines keep their given
// orientation, so a set from Clipper keeps its holes. Returns outer rings and holes, for even-odd use.
export function clip(op, subjects, clips, Clipper) {
  return clipPaths({ op, subjects, clips, clipNonZero: false }, Clipper);
}

// The subjects less every cut. The cuts are simple outlines that may overlap, so they fill non-zero.
export function cutAway(subjects, cuts, Clipper) {
  return clipPaths({ op: "difference", subjects, clips: cuts, clipNonZero: true }, Clipper);
}

// Area of a set of polygons with holes (even-odd: holes subtract).
export function polysArea(polys) {
  let a = 0;
  for (const p of polys ?? []) {
    let s = 0;
    for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) s += p[j] * p[i + 1] - p[i] * p[j + 1];
    a += s / 2;
  }
  return Math.abs(a);
}

// Splits a Clipper result into pieces: each outer ring with the holes inside it. Orientation tells them apart.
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

// The band a wall's shadow covers on the floor: from where its bottom's shadow falls to where its top's does.
export function shadowBand(seg, travel, near, far) {
  const { ax, ay, bx, by } = seg;
  return [ax + travel.x * near, ay + travel.y * near, bx + travel.x * near, by + travel.y * near,
    bx + travel.x * far, by + travel.y * far, ax + travel.x * far, ay + travel.y * far];
}

// A wall's shadow along the light's travel: where it starts and ends on the floor (px) and whether the wall reaches
// the sky. Null for a wall below the floor, which casts no shadow here.
function shadowSpan(s, { floor, pxPerUnit, tanAlt, sceneSpan }) {
  const bottom = Number.isFinite(s.bottom) ? s.bottom : -Infinity, top = Number.isFinite(s.top) ? s.top : Infinity;
  if (top <= floor) return null;
  const near = Math.max(0, bottom - floor) * pxPerUnit / tanAlt;
  const far = top === Infinity ? sceneSpan * 2 : (top - floor) * pxPerUnit / tanAlt;
  return { near, far, toSky: top === Infinity };
}

// Standing on the floor and casting past the scene's far side: as good as a full-height wall (cheaper).
const castsLikeFullHeight = (span, sceneSpan) => span.near === 0 && (span.toSky || span.far >= sceneSpan);

// toLight: degrees towards the light (0 = east, 90 = south); altitude: degrees above the horizon; elevations in scene
// units, ±Infinity for none. Walls that reach the sky go to `parallelLit`; lower ones cast a band.
export function directionalLitArea({ rect, toLight, altitude, floor = 0, pxPerUnit, segments, parallelLit, Clipper }) {
  const t = toLight * Math.PI / 180;
  const travel = { x: -Math.cos(t), y: -Math.sin(t) };
  const tanAlt = Math.tan(Math.min(89.9, Math.max(0.1, altitude)) * Math.PI / 180);
  const sceneSpan = Math.hypot(rect.width, rect.height);
  const tall = [], bands = [];
  for (const s of segments) {
    const span = shadowSpan(s, { floor, pxPerUnit, tanAlt, sceneSpan });
    if (!span) continue;
    if (castsLikeFullHeight(span, sceneSpan)) tall.push(s);
    else if (span.far > span.near + 0.5) bands.push(shadowBand(s, travel, span.near, span.far));
  }
  const base = parallelLit(rect, toLight, tall);
  if (!bands.length) return [base];
  return clip("difference", [base], clip("union", bands, [], Clipper), Clipper);
}

// Thin rectangles along walls (to cut the lit area apart at every wall).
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
