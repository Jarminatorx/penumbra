import { lightHeights } from "../host/heights.js";
import { sourceRadius } from "../host/lights.js";
import { occluders } from "../host/occluders.js";
import { describeLight } from "./descriptor.js";
import { shapeLike } from "./polygon.js";

/**
 * Light-only edges with their own heights (a moving door's panels, the wall over a doorway) that a
 * light without soft shadows should stop at: standing on its floor, in range, blocking light, not glass. A
 * raised one (light passes under) or glass is left out: a hard shape can't show part of a wall.
 */
export function heightBlockers(edges, floor, x, y, range) {
  return occluders(edges, { lightEdgesOnly: true, lightEdges: "standing", senses: "any", floor, heights: false, within: { x, y, range } }).map(s => s.edge);
}

/**
 * A light polygon (flat points, star-shaped around x, y) less the shadows of `edges` seen from x, y: a wedge
 * behind each, out to `far`. The piece around the light is kept. Unchanged with no edges or no ClipperLib.
 */
export function cutPolygon(points, x, y, edges, far, Clipper = globalThis.ClipperLib) {
  if (!edges?.length || !Clipper || !(points?.length >= 6)) return points;
  const SC = 100;
  const path = pts => { const p = []; for (let i = 0; i + 1 < pts.length; i += 2) p.push({ X: Math.round(pts[i] * SC), Y: Math.round(pts[i + 1] * SC) }); return p; };
  const wedges = [];
  for (const e of edges) {
    const ax = e.a.x - x, ay = e.a.y - y, bx = e.b.x - x, by = e.b.y - y;
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (!(la > 0.5 && lb > 0.5) || Math.abs(ax * by - ay * bx) < 1e-6) continue;   // through the light, or edge-on
    const k = far * 2;
    const w = [e.a.x, e.a.y, e.b.x, e.b.y, x + bx / lb * k, y + by / lb * k, x + ax / la * k, y + ay / la * k];
    const p = path(w);
    if (!Clipper.Clipper.Orientation(p)) p.reverse();
    wedges.push(p);
  }
  if (!wedges.length) return points;
  const c = new Clipper.Clipper();
  c.AddPath(path(points), Clipper.PolyType.ptSubject, true);
  c.AddPaths(wedges, Clipper.PolyType.ptClip, true);
  const sol = new Clipper.Paths();
  c.Execute(Clipper.ClipType.ctDifference, sol, Clipper.PolyFillType.pftNonZero, Clipper.PolyFillType.pftNonZero);
  const rings = sol.filter(r => r.length >= 3 && Clipper.Clipper.Orientation(r));
  if (!rings.length) return points;
  const at = { X: Math.round(x * SC), Y: Math.round(y * SC) };
  const ring = rings.find(r => Clipper.Clipper.PointInPolygon(at, r) !== 0)
    ?? rings.reduce((a, r) => (Math.abs(Clipper.Clipper.Area(r)) > Math.abs(Clipper.Clipper.Area(a)) ? r : a));
  return ring.flatMap(q => [q.X / SC, q.Y / SC]);
}

/**
 * Cut a light's hard shape by the door panels it stops at (heightBlockers). Another module keeps those edges out of
 * Foundry's sweep, so a light drawn without a shadow mask would shine through them. Returns how many cut it.
 */
export function cutHardShape(source) {
  const level = source.level?.edges ?? canvas.edges;
  if (!level?.values) return 0;
  const r = sourceRadius(source);
  const floor = describeLight(source).floor ?? lightHeights(source).floor ?? 0;
  const blockers = heightBlockers(level.values(), floor, source.data.x, source.data.y, r);
  if (!blockers.length) return 0;
  const pts = cutPolygon(source.shape.points, source.data.x, source.data.y, blockers, r);
  if (pts !== source.shape.points) source.shape = shapeLike(source.shape, pts);
  return blockers.length;
}
