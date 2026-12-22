import { lightEdgeBounds } from "../../../host/walls/heights.js";
import { occluders } from "../../../host/walls/occluders.js";

/**
 * Convert the edges that should shade a directional light into segments for
 * parallelLitPolygon. Prefers the edge set Foundry's own sweep chose for this
 * source (so door states, one-way edges, darkness sources and any module that
 * mutates canvas.edges — Slow Doors included — are already accounted for),
 * falling back to reading the source level's edges directly.
 *
 * @returns {{segments: object[], from: "sweep"|"canvas"}} host/walls/occluders.js segments, at full height.
 */
export function collectSegments(shape, angleDeg, levelEdges = canvas.edges, { heightEdges = false, floor = 0 } = {}) {
  // Light-only edges with their own heights aren't full-height walls: Soft Shadows' mask draws their finite
  // shadows. Without soft shadows (heightEdges), those standing on the floor count as walls (a moving door's
  // panels: else it cast nothing until its own wall came back); raised ones and glass still pass.
  const rules = { heights: false, floor, lightEdges: heightEdges ? "standing" : "none" };
  const pick = (edges, more) => ({ segments: occluders(edges, { ...rules, ...more }) });

  const sweepEdges = shape?.edges;
  // Light-only edges are never in the sweep (their maker keeps them out): added from the level when wanted.
  const extra = [];
  if (heightEdges && levelEdges?.values) for (const e of levelEdges.values()) if (lightEdgeBounds(e) && !sweepEdges?.has?.(e)) extra.push(e);
  // In v14 each Level has its own edges; canvas.edges is only the viewed level's.
  const canvasEdges = () => (levelEdges?.values ? [...levelEdges.values()] : []);
  if (sweepEdges && typeof sweepEdges[Symbol.iterator] === "function") {
    const chosen = [...sweepEdges, ...extra].map(item => (Array.isArray(item) ? item[1] : item));
    const r = pick(chosen, { chosenBy: "sweep" });
    // An empty sweep set while the canvas has blocking edges means the sweep
    // didn't keep its edges; use the canvas instead.
    if (r.segments.length || !pick(canvasEdges()).segments.length) return { ...r, from: "sweep" };
  }
  // One-way edges: those the light shines through are left out (same test as the sweep).
  return { ...pick(canvasEdges(), { oneWay: { toward: angleDeg } }), from: "canvas" };
}

/** Debug only: how many of the level's edges would shade a directional light at this angle. */
export function collectSegmentsFromCanvasCount(angleDeg, levelEdges) {
  return collectSegments(null, angleDeg, levelEdges).segments.length;
}

/**
 * One-line summary of the edges behind a shape, for the debug log. "synthetic"
 * edges have no WallDocument behind them (e.g. Slow Doors' animated door edges);
 * their ids are listed so they can be matched against Slow Doors' own log.
 */
export function describeEdges(segments) {
  const used = segments.map(s => s.edge);
  const synthetic = used.filter(e => !e?.object?.document);
  const doors = used.filter(e => (e?.object?.document?.door ?? 0) > 0).length;
  const ids = synthetic.slice(0, 6).map(e => e?.id ?? "?").join(",");
  const more = synthetic.length > 6 ? ",…" : "";
  return `segments=${used.length} doors=${doors} synthetic=${synthetic.length}${synthetic.length ? ` [${ids}${more}]` : ""}`;
}
