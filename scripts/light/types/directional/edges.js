import { lightEdgeBounds } from "../../../host/walls/heights.js";
import { occluders } from "../../../host/walls/occluders.js";

// The edges that shade a directional light, as segments for parallelLitPolygon.
// Foundry's sweep set already accounts for door states, one-way edges and modules that change canvas.edges.
export function collectSegments(shape, angleDeg, levelEdges = canvas.edges, { heightEdges = false, floor = 0 } = {}) {
  // Soft Shadows' mask draws light-only edges' finite shadows; without it, those standing on the floor count as walls.
  const rules = { heights: false, floor, lightEdges: heightEdges ? "standing" : "none" };
  const pick = (edges, more) => ({ segments: occluders(edges, { ...rules, ...more }) });

  const sweepEdges = shape?.edges;
  // Light-only edges never enter the sweep, so they come from the level.
  const extra = [];
  if (heightEdges && levelEdges?.values) for (const e of levelEdges.values()) if (lightEdgeBounds(e) && !sweepEdges?.has?.(e)) extra.push(e);
  // In v14 each Level has its own edges; canvas.edges holds the viewed level's.
  const canvasEdges = () => (levelEdges?.values ? [...levelEdges.values()] : []);
  if (sweepEdges && typeof sweepEdges[Symbol.iterator] === "function") {
    const chosen = [...sweepEdges, ...extra].map(item => (Array.isArray(item) ? item[1] : item));
    const r = pick(chosen, { chosenBy: "sweep" });
    // An empty sweep set beside blocking canvas edges means the sweep lost its edges, so the canvas supplies them.
    if (r.segments.length || !pick(canvasEdges()).segments.length) return { ...r, from: "sweep" };
  }
  // One-way edges the light shines through are left out, as in the sweep.
  return { ...pick(canvasEdges(), { oneWay: { toward: angleDeg } }), from: "canvas" };
}

// Debug only.
export function collectSegmentsFromCanvasCount(angleDeg, levelEdges) {
  return collectSegments(null, angleDeg, levelEdges).segments.length;
}

// A debug summary. Synthetic edges have no WallDocument (Slow Doors' moving door edges); their ids match Slow Doors' own log.
export function describeEdges(segments) {
  const used = segments.map(s => s.edge);
  const synthetic = used.filter(e => !e?.object?.document);
  const doors = used.filter(e => (e?.object?.document?.door ?? 0) > 0).length;
  const ids = synthetic.slice(0, 6).map(e => e?.id ?? "?").join(",");
  const more = synthetic.length > 6 ? ",…" : "";
  return `segments=${used.length} doors=${doors} synthetic=${synthetic.length}${synthetic.length ? ` [${ids}${more}]` : ""}`;
}
