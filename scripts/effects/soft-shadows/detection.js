import { MODULE_ID } from "../../core/ids.js";
import { circle, fromPath, polygonArea, positive, toPath } from "../../core/polygon.js";
import { errorOnce } from "../../core/report.js";
import { litShare } from "../../core/soft-shadows/geometry.js";
import { pxPerUnit, gridSize } from "../../host/scene/canvas.js";
import { sourceRadius, lightSources } from "../../host/scene/lights.js";
import { tokenHeight as tokenHeightOf } from "../../host/walls/heights.js";
import { describeLight, descriptorOf } from "../../light/descriptor.js";
import { shapeLike } from "../../light/shape/polygon.js";
import { softSpec } from "./spec.js";
import { KEY, lightState, perf, recordShape } from "./state.js";
import { later } from "../../host/frame/schedule.js";

/*
 * A directional light's low-wall shadows and tokens' eyes (0.52.7). Foundry asks "is this point lit?" for points on
 * a token, with an elevation; the token whose footprint holds the point at that elevation gives its eye (Wall
 * Profile's eye, else its height, as Follow reads it): hidden only while its eyes are under the shadow's top.
 * No such token: the elevation as given. api.softShadows.lowWallLog(true) logs each test that lands in one.
 */
let logging = false;
export function logLowWallTests(on) { logging = on !== false; return logging; }

// Foundry calls a shape's contains(x, y) with no elevation: the wrap of testInsideLight holds the one it was asked
// about here for the length of that call, and puts back what was there.
let askedElevation = null;
/**
 * The eye of the token Foundry is testing a point of (Foundry v14 tests a token at its elevation + half its
 * own height, e.g. 2.5 ft for a 1x1 token on a 5 ft grid, never at its feet): the token whose footprint holds the point
 * and whose height span holds the elevation; its eye is its elevation + its height (Wall Profile's, else its size).
 * None: the elevation as given.
 */
export function eyeAt(x, y, elevation) {
  if (!Number.isFinite(elevation)) return undefined;
  const dist = Number(canvas?.dimensions?.distance) || 5;
  for (const t of canvas?.tokens?.placeables ?? []) {
    const d = t?.document;
    if (!d) continue;
    const w = t.w ?? (Number(d.width) || 1) * gridSize(), h = t.h ?? (Number(d.height) || 1) * gridSize();
    if (x < d.x - 0.5 || y < d.y - 0.5 || x > d.x + w + 0.5 || y > d.y + h + 0.5) continue;
    const base = Number(d.elevation) || 0;
    const tall = tokenHeightOf(d);
    const span = Math.max(tall, Math.max(Number(d.width) || 1, Number(d.height) || 1) * dist);
    if (elevation < base - 1e-6 || elevation > base + span + 1e-6) continue;
    return base + tall;
  }
  return elevation;
}
export function lowWallHides(test, x, y, passed) {
  if (!test || !test(x, y)) return false;
  const eye = eyeAt(x, y, passed);
  const hidden = test(x, y, eye);
  if (logging) console.log(`${MODULE_ID} | soft-shadows | low-wall shadow test at ${Math.round(x)},${Math.round(y)}: elevation passed ${passed}, eye ${eye}, ${hidden ? "hidden" : "lit (eyes above the shadow)"}`);
  return hidden;
}

/** Under this share of its bulb a point is in a light's shadow for the rules. */
const SHADOW_SHARE = 0.02;

/**
 * How lit a point is for a light: `(x, y[, z]) → 0 to 1`, the share of its bulb the point sees, from the parts its
 * mask is drawn from (core/soft-shadows/geometry.js litShare). z is an elevation; without it the point is on the light's
 * floor. Null for a light with no mask.
 */
export function litTest(src) {
  const st = src?.[KEY];
  if (!st?.on || !st.maskParts) return null;
  const parts = st.maskParts, k = pxPerUnit();
  return (x, y, z) => litShare(parts, x, y, Number.isFinite(z) ? z * k : undefined);
}

/**
 * A light's short-wall shadow test (x, y[, z]) → in shadow, or null while its mask has no wall with a top or a raised
 * bottom. Without z: on the floor.
 */
export function lowShadowTest(src) {
  const lit = src?.[KEY]?.heights?.finite > 0 ? litTest(src) : null;
  return lit ? (x, y, z) => !(lit(x, y, z) > SHADOW_SHARE) : null;
}

/**
 * Detection ("is this point lit?") uses the bulb's reach, not the full
 * circle: a token in a penumbra is revealed, a token in an umbra is not.
 */
export function patchDetection(host) {
  const withDetectShapes = function (wrapped, ...args) {
    // The elevation Foundry tests at (a point's own, or the next argument: a number or { elevation }).
    const p = args[0], o = args[1];
    const outer = askedElevation;
    askedElevation = Number.isFinite(p?.elevation) ? p.elevation : Number.isFinite(o) ? o : Number.isFinite(o?.elevation) ? o.elevation : null;
    const swapped = [];
    for (const src of lightSources()) {
      const detect = src?.[KEY]?.detectShape;
      if (!detect || src.shape === detect) continue;
      swapped.push([src, src.shape]);
      src.shape = detect;
    }
    try { return wrapped(...args); }
    finally {
      for (const [src, wide] of swapped) src.shape = wide;
      askedElevation = outer;
    }
  };
  host.wrap("foundry.canvas.groups.EffectsCanvasGroup.prototype.testInsideLight", withDetectShapes, "tokens anywhere in a soft light's radius count as lit");
}

/**
 * A copy of a detection shape that leaves out the light's short-wall shadows (0.52.4, 0.53.3: a token in one stays
 * hidden; tokens whose eyes clear it are lit). The test is read at each call, so a mask redrawn later is followed.
 * Its contains takes the elevation tested as a third argument; Foundry's own calls give none and read the wrap's.
 * A copy, because detectShapeFor keeps its shape between builds and a wrap on that one would stack.
 */
function ruledShape(source, hard, shape) {
  const ruled = shapeLike(hard, shape.points);
  const base = ruled.contains.bind(ruled);
  ruled.contains = (x, y, elevation = askedElevation) => base(x, y) && !lowWallHides(lowShadowTest(source), x, y, elevation);
  return ruled;
}

/**
 * After the light's hard shape exists (Foundry's sweep, and for Spot /
 * Directional their own pool clip or parallel shape): keep it for its walls,
 * give the light its wide "lit" shape (drawn and seen everywhere in range; the
 * mask does the shadowing) and its detection shape.
 */
export function finishShapes(source, soft) {
  const st = lightState(source);
  st.hardShape = null;
  st.detectShape = null;
  st.emptyShape = null;
  st.shapeInfo = "hard";
  st.sweeps = null;
  st.spec = null;
  if (soft) {
    try {
      const t0 = performance.now();
      const hard = source.shape, light = describeLight(source);
      const spec = st.spec = softSpec(source);
      let detect = hard, mode = "hard";
      if (spec.detect !== "hard") ({ shape: detect, mode } = detectShapeFor(source, hard, spec));
      // A directional light's reach (0.50.38): its lit area from the edges of its disc too.
      else if (light.reach?.length >= 6) { detect = shapeLike(hard, light.reach); mode = "reach (parallel)"; }
      let lit = spec.lit;
      if (!lit) {
        lit = [];
        for (let i = 0; i < 96; i++) {
          const t = 2 * Math.PI * i / 96;
          lit.push(source.data.x + spec.radius * Math.cos(t), source.data.y + spec.radius * Math.sin(t));
        }
      }
      // A spotlight's lit area and detection stop at its pool.
      if (light.clipShape) {
        lit = light.clipShape(lit);
        if (detect !== hard) detect = shapeLike(hard, light.clipShape(detect.points));
      }
      st.hardShape = hard;
      descriptorOf(source).hardShape = hard;
      st.detectShape = ruledShape(source, hard, detect);
      source.shape = shapeLike(hard, lit);
      const ms = performance.now() - t0;
      st.shapeInfo = `${spec.lit ? "rect" : "circle"}, detect ${mode} ${ms.toFixed(1)}ms`;
      perf.shapes++; perf.shapeMs += ms;
      recordShape(st, ms);
    } catch (err) {
      st.shapeInfo = `error: ${err.message}`;
      errorOnce("soft.widen", `soft-shadows | failed to widen the light's shape; kept the hard one`, err);
    }
  } else {
    const cut = describeLight(source).cutBy;
    if (cut) st.shapeInfo = `hard, cut by ${cut} door panel(s)`;
  }
}

const SHAPE_SAMPLES = 8;

/*
 * The detection shape costs SHAPE_SAMPLES + 1 of Foundry's sweeps (a
 * spotlight's re-aim or a moving door re-initializes its light every frame).
 * So: the same hard shape and bulb as last time, the same detection shape;
 * a new one at most every DETECT_MIN_MS, the last state always computed
 * shortly after (trailing), so tokens' visibility catches up.
 */
const DETECT_MIN_MS = 100;
function hardKey(hard, spec) {
  const P = hard.points ?? [];
  let h = 0;
  for (let i = 0; i < P.length; i++) h = (h * 31 + Math.round(P[i] * 4)) | 0;
  return `${P.length}|${h}|${Math.round(spec.x)},${Math.round(spec.y)},${Math.round(spec.bulb)},${Math.round(spec.radius)}`;
}
function detectShapeFor(source, hard, spec) {
  const st = source[KEY];
  const key = hardKey(hard, spec);
  const dc = st.detectCache;
  if (dc?.key === key) { perf.sweepsSkipped++; return { shape: dc.shape, mode: `${dc.mode} (kept)` }; }
  const now = performance.now();
  if (dc && now - dc.at < DETECT_MIN_MS) {
    perf.sweepsSkipped++;
    st.detectTimer?.cancel();
    st.detectTimer = later("softShadows.detectShape", DETECT_MIN_MS, () => {
      if (source.destroyed || st.hardShape !== hard || !st.spec) return;
      try {
        const out = litShape(source, hard, st.spec);
        let detect = out.shape;
        const clip = describeLight(source).clipShape;
        if (clip && detect !== hard) detect = shapeLike(hard, clip(detect.points));
        st.detectCache = { key, shape: detect, mode: out.mode, at: performance.now() };
        st.detectShape = ruledShape(source, hard, detect);
      } catch (err) { errorOnce("soft.detectShape", `soft-shadows | detection shape failed`, err); }
    });
    return { shape: dc.shape, mode: `${dc.mode} (throttled)` };
  }
  const out = litShape(source, hard, spec);
  st.detectCache = { key, shape: out.shape, mode: out.mode, at: now };
  return out;
}

/**
 * The area where some part of the bulb is visible: the union of Foundry's own
 * sweeps from the light's centre and from SHAPE_SAMPLES points on the bulb's
 * rim (pulled in so none is behind a wall), clipped to the light's circle.
 * Sampling only misses slivers at the outer edge of a penumbra, where the
 * light is close to zero anyway. Returns a polygon of the hard shape's class
 * (same origin, config and edges).
 */
function litShape(source, hard, spec) {
  const x = source.data.x, y = source.data.y, r = sourceRadius(source);
  const bulb = spec.bulb;
  const Clipper = globalThis.ClipperLib;
  const Backend = hard.constructor;
  if (!Clipper) return { shape: hard, mode: "hard (no ClipperLib)" };
  if (typeof Backend?.create !== "function" || typeof source._getPolygonConfiguration !== "function") {
    return { shape: hard, mode: "hard (no polygon backend)" };
  }
  // Each rim point sits on its own ray from the centre, pulled in to 0.9 of
  // the distance to the hard polygon's edge along that ray: never behind a
  // wall, but a wall close on one side doesn't shrink the rim on the others.
  // (The hard polygon is star-shaped around the centre.)
  const reach = theta => {
    const dx = Math.cos(theta), dy = Math.sin(theta), P = hard.points;
    let tMin = Infinity;
    for (let i = 0, j = P.length - 2; i < P.length; j = i, i += 2) {
      const ax = P[j] - x, ay = P[j + 1] - y, ex = P[i] - P[j], ey = P[i + 1] - P[j + 1];
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const t = (ax * ey - ay * ex) / den, u = (ax * dy - ay * dx) / den;
      if (t > 1e-6 && u >= -1e-9 && u <= 1 + 1e-9) tMin = Math.min(tMin, t);
    }
    return tMin;
  };
  const path = points => positive(toPath(points), Clipper);
  const paths = [path(hard.points)];
  const cfg = source._getPolygonConfiguration();
  const sweeps = [];
  for (let i = 0; i < SHAPE_SAMPLES; i++) {
    const t = 2 * Math.PI * (i + 0.5) / SHAPE_SAMPLES;
    const rim = Math.min(bulb, 0.9 * reach(t));
    if (!(rim > 0.5)) continue;
    const o = { x: x + rim * Math.cos(t), y: y + rim * Math.sin(t) };
    const poly = Backend.create(o, { ...cfg });
    // What Foundry actually swept from: its origin, size and wall count (diagnose).
    sweeps.push({
      asked: [Math.round(o.x), Math.round(o.y)], rim: Math.round(rim),
      origin: poly?.origin ? [Math.round(poly.origin.x), Math.round(poly.origin.y)] : null,
      points: (poly?.points?.length ?? 0) / 2,
      area: Math.round(polygonArea(poly?.points ?? [])),
      edges: poly?.edges?.size ?? poly?.edges?.length ?? null,
      flat: poly?.points ? [...poly.points] : []
    });
    if (poly?.points?.length >= 6) paths.push(path(poly.points));
  }
  if (source[KEY]) source[KEY].sweeps = sweeps;
  const NZ = Clipper.PolyFillType.pftNonZero;
  const union = new Clipper.Paths();
  const c = new Clipper.Clipper();
  c.AddPaths(paths, Clipper.PolyType.ptSubject, true);
  c.Execute(Clipper.ClipType.ctUnion, union, NZ, NZ);
  // Clip to the light's circle (sweeps from rim points reach past it).
  const clipped = new Clipper.Paths();
  const c2 = new Clipper.Clipper();
  c2.AddPaths(union, Clipper.PolyType.ptSubject, true);
  c2.AddPath(path(circle(x, y, r)), Clipper.PolyType.ptClip, true);
  c2.Execute(Clipper.ClipType.ctIntersection, clipped, NZ, NZ);
  // The outer ring (largest area). Holes, if any, are dropped: they're umbra,
  // which the mask keeps dark anyway.
  let best = null, bestArea = 0;
  for (const path of clipped) {
    const a = Math.abs(Clipper.Clipper.Area(path));
    if (a > bestArea) { best = path; bestArea = a; }
  }
  if (!best) return { shape: hard, mode: "hard (empty union)" };
  const points = fromPath(best);
  if (points.length < 6 || !points.every(Number.isFinite)) return { shape: hard, mode: "hard (bad union)" };
  return { shape: shapeLike(hard, points), mode: `union ${paths.length}` };
}
