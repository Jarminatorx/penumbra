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
export function heightBlockers(edges, { floor, x, y, range }) {
  return occluders(edges, { lightEdgesOnly: true, lightEdges: "standing", senses: "any", floor, heights: false, within: { x, y, range } }).map(s => s.edge);
}

const SCALE = 100;
const toPath = points => {
  const path = [];
  for (let i = 0; i + 1 < points.length; i += 2) path.push({ X: Math.round(points[i] * SCALE), Y: Math.round(points[i + 1] * SCALE) });
  return path;
};

/** The shadow of `edge` seen from the light: a wedge behind it, out past `far`. Null for an edge through the light or edge-on. */
function wedgeBehind(edge, { x, y, far }) {
  const ax = edge.a.x - x, ay = edge.a.y - y, bx = edge.b.x - x, by = edge.b.y - y;
  const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
  const throughLight = !(la > 0.5 && lb > 0.5), edgeOn = Math.abs(ax * by - ay * bx) < 1e-6;
  if (throughLight || edgeOn) return null;
  const k = far * 2;
  return [edge.a.x, edge.a.y, edge.b.x, edge.b.y, x + bx / lb * k, y + by / lb * k, x + ax / la * k, y + ay / la * k];
}

function wedgePaths(edges, light, Clipper) {
  const paths = [];
  for (const edge of edges) {
    const wedge = wedgeBehind(edge, light);
    if (!wedge) continue;
    const path = toPath(wedge);
    if (!Clipper.Clipper.Orientation(path)) path.reverse();
    paths.push(path);
  }
  return paths;
}

/** Of the pieces a cut leaves, the one round the light; the largest when the light stands in none. */
function pieceRoundLight(rings, { x, y }, Clipper) {
  const at = { X: Math.round(x * SCALE), Y: Math.round(y * SCALE) };
  const area = ring => Math.abs(Clipper.Clipper.Area(ring));
  return rings.find(ring => Clipper.Clipper.PointInPolygon(at, ring) !== 0) ?? rings.reduce((a, ring) => (area(ring) > area(a) ? ring : a));
}

/**
 * A light polygon (flat points, star-shaped around the light) less the shadows of `edges` seen from `light`
 * ({ x, y, far }): a wedge behind each, out to `far`. The piece around the light is kept. Unchanged with no edges.
 */
export function cutPolygon(points, light, edges, Clipper = globalThis.ClipperLib) {
  if (!edges.length || points.length < 6) return points;
  const wedges = wedgePaths(edges, light, Clipper);
  if (!wedges.length) return points;
  const clipper = new Clipper.Clipper();
  clipper.AddPath(toPath(points), Clipper.PolyType.ptSubject, true);
  clipper.AddPaths(wedges, Clipper.PolyType.ptClip, true);
  const solution = new Clipper.Paths();
  clipper.Execute(Clipper.ClipType.ctDifference, solution, Clipper.PolyFillType.pftNonZero, Clipper.PolyFillType.pftNonZero);
  const rings = solution.filter(ring => ring.length >= 3 && Clipper.Clipper.Orientation(ring));
  if (!rings.length) return points;
  return pieceRoundLight(rings, light, Clipper).flatMap(q => [q.X / SCALE, q.Y / SCALE]);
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
  const { x, y } = source.data;
  const blockers = heightBlockers(level.values(), { floor, x, y, range: r });
  if (!blockers.length) return 0;
  const pts = cutPolygon(source.shape.points, { x, y, far: r }, blockers);
  if (pts !== source.shape.points) source.shape = shapeLike(source.shape, pts);
  return blockers.length;
}
