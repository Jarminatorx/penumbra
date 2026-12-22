import { parallelLitPolygon } from "../../../core/directional-geometry.js";
import { fromPath, positive, toPath } from "../../../core/polygon.js";
import { errorOnce } from "../../../core/report.js";
import { spanCover } from "../../../core/span-cover.js";
import { edgeBounds, floorOf } from "../../../host/walls/heights.js";
import { descriptorOf, typeState } from "../../descriptor.js";
import { maskService } from "../../shape/mask-service.js";
import { replaceShapePoints } from "../../shape/polygon.js";
import { collectSegments, collectSegmentsFromCanvasCount, describeEdges } from "./edges.js";
import { debugging, log } from "./setup.js";

/** Flat points of the scene rectangle. */
export function sceneRectPoints() {
  const r = canvas.dimensions.sceneRect;
  return [r.x, r.y, r.x + r.width, r.y, r.x + r.width, r.y + r.height, r.x, r.y + r.height];
}

/** The floor of a light's level; 0 if unknown. */
export function levelBase(source) {
  return floorOf(source?.level ?? canvas.level ?? null);
}

/** The parallel lit area in place of the swept shape, and what Soft Shadows reads of it. */
export function parallelShape(source) {
  const dir = typeState(source.object, "directional");
  if (source.shape && dir) {
    try {
      const t0 = performance.now();
      const levelEdges = source.level?.edges ?? canvas.edges;
      const soft = maskService().isSoft(source);
      const { segments, from } = collectSegments(source.shape, dir.toLight, levelEdges, { heightEdges: !soft, floor: levelBase(source) });
      const lit = parallelLitPolygon(canvas.dimensions.sceneRect, dir.toLight, segments);
      replaceShapePoints(source.shape, lit);
      // Where some of the light reaches (0.50.38): its lit area from the edges of its disc too (± its angular size).
      // What tokens see as lit: the hard area alone cut the vision off in the middle of every soft edge.
      const own = descriptorOf(source);
      own.reach = soft ? reachPolygon(source, dir, levelEdges, lit) : null;
      own.segments = segments;
      if (debugging()) {
        const canvasCount = from === "sweep" ? ` canvas=${collectSegmentsFromCanvasCount(dir.toLight, levelEdges)}` : "";
        log(`reshape light=${source.object?.id} toLight=${dir.toLight.toFixed(1)} altitude=${dir.altitude} level=${source.level?.id ?? "none"} edges=${from} ${describeEdges(segments)}${canvasCount} ms=${(performance.now() - t0).toFixed(1)}`);
      }
    } catch (err) {
      // Keep the swept shape rather than breaking the light.
      errorOnce("directional.shape", `directional | failed to build the parallel shape`, err);
    }
  }
}

/**
 * A directional light's lit area widened to where any of its disc reaches: the union of its parallel lit
 * area from the light's direction turned by ± its angular size (Soft Shadows' bulb), counting only walls as tall as
 * the sky. Kept while the light's direction, size and those walls stay the same. Null without ClipperLib.
 */
const reachCache = new WeakMap();

function reachPolygon(source, dir, levelEdges, lit) {
  const C = globalThis.ClipperLib;
  const deg = Math.max(0, Number(maskService().bulbOf(source)?.deg) || 0);
  if (!C) {
    errorOnce("directional.no-clipper", "ClipperLib is missing; a directional light's lit area isn't widened by its angular size", new Error("ClipperLib is missing"));
    return null;
  }
  if (!(lit?.length >= 6)) return null;
  // Only walls as tall as the sky stop it here. A wall with a top (Wall Profile) casts a finite shadow, which
  // Soft Shadows' mask draws; counted here it cut what tokens see off in a long strip behind it, out to the scene's
  // edge (seen only where Bounce's lift happened to show it). As Wall Profile's own rule: a light above a wall's top
  // isn't stopped by it.
  const floor = levelBase(source);
  const full = edge => spanCover(edgeBounds(edge, source.level), floor, Infinity) === "full";
  const angles = deg > 0.01 ? [dir.toLight, dir.toLight - deg, dir.toLight + deg] : [dir.toLight];
  const sets = angles.map(a => {
    return collectSegments(source.shape, a, levelEdges, { floor }).segments.filter(s => full(s.edge));
  });
  let h = 0;
  for (const s of sets[0]) h = (h * 31 + Math.round(s.ax * 4 + s.ay * 7 + s.bx * 11 + s.by * 13)) | 0;
  const key = `${dir.toLight}|${deg}|${sets[0].length}|${h}`;
  const kept = reachCache.get(source);
  if (kept?.key === key) return kept.reach;
  const path = points => positive(toPath(points), C);
  const paths = [];
  angles.forEach((a, i) => {
    const poly = parallelLitPolygon(canvas.dimensions.sceneRect, a, sets[i]);
    if (poly?.length >= 6) paths.push(path(poly));
  });
  let res = null;
  if (paths.length === 1) res = fromPath(paths[0]);
  else if (paths.length) {
    const out = new C.Paths(), c = new C.Clipper();
    c.AddPaths(paths, C.PolyType.ptSubject, true);
    c.Execute(C.ClipType.ctUnion, out, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
    let best = null, area = 0;
    for (const p of out) { const a = Math.abs(C.Clipper.Area(p)); if (a > area) { area = a; best = p; } }
    res = best ? fromPath(best) : null;
  }
  reachCache.set(source, { key, reach: res });
  return res;
}
