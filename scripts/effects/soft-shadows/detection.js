import { MODULE_ID } from "../../core/ids.js";
import { circle, fromPath, polygonArea, positive, toPath } from "../../core/polygon.js";
import { errorOnce } from "../../core/report.js";
import { litShare } from "../../core/soft-shadows/geometry.js";
import { roofOver } from "../../core/soft-shadows/roofs.js";
import { heightOnGround } from "../../core/terrain/wall-spans.js";
import { pxPerUnit, gridSize } from "../../host/scene/canvas.js";
import { groundAt, groundOf } from "../../host/scene/terrain.js";
import { sourceRadius, lightSources } from "../../host/scene/lights.js";
import { describeLight, descriptorOf } from "../../light/descriptor.js";
import { shapeLike } from "../../light/shape/polygon.js";
import { softSpec } from "./spec.js";
import { KEY, lightState, perf, recordShape } from "./state.js";
import { eyeOf, shadeHides, tokenAt } from "./token-light.js";
import { later } from "../../host/frame/schedule.js";

// api.softShadows.lowWallLog(true) logs each lit test that lands in a low-wall shadow.
let logging = false;
export function logLowWallTests(on) { logging = on !== false; return logging; }

// Foundry calls a shape's contains(x, y) with no elevation; the testInsideLight wrap holds the asked one here for that call.
let askedElevation = null;
// The eye of the token whose footprint and height span hold the tested point; with no such token, the elevation as given.
// Foundry tests a token at its elevation plus half its height; the eye is the token's elevation plus its full height.
export function eyeAt(x, y, elevation) {
  if (!Number.isFinite(elevation)) return undefined;
  const token = tokenAt(x, y, elevation);
  return token ? eyeOf(token) : elevation;
}
export function lowWallHides(test, x, y, passed) {
  if (!test || !test(x, y)) return false;
  const eye = eyeAt(x, y, passed);
  const hidden = test(x, y, eye);
  if (logging) console.log(`${MODULE_ID} | soft-shadows | low-wall shadow test at ${Math.round(x)},${Math.round(y)}: elevation passed ${passed}, eye ${eye}, ${hidden ? "hidden" : "lit (eyes above the shadow)"}`);
  return hidden;
}

// Below this share of its bulb in view, a point counts as shadowed for the rules.
const SHADOW_SHARE = 0.02;

// A bulb with no height is said to hang this high or higher.
const SKY = 1e29;

// The share of its bulb a point sees, 0 to 1, from the parts the mask is drawn from; null for a light with no mask.
// z is an elevation in scene units; without it the point sits on the light's floor.
export function litTest(src) {
  const st = src?.[KEY];
  if (!st?.on || !st.maskParts) return null;
  const parts = st.maskParts, k = pxPerUnit(), ground = groundOf(src.level);
  const { z: bulb, floor } = parts.light, over = ground && bulb < SKY;
  // The walls' shadows are worked out as over the light's own floor (core/terrain/wall-spans.js), and so are eyes.
  const eye = (x, y, z) => (over ? heightOnGround(z * k, groundAt(ground, x, y) * k, { z: bulb, floor }) : z * k);
  const test = (x, y, z) => litShare(parts, x, y, Number.isFinite(z) ? eye(x, y, z) : undefined);
  // The floor its light reaches through roofs' holes, past the walls that bound its hard shape.
  test.patches = parts.roofs?.patches ?? [];
  test.reaches = (x, y) => !!st.wideShape?.contains(x, y);
  return test;
}

// Whether the mask draws a shadow that Foundry's sweeps leave out: a wall with a top or a raised bottom, an edge that
// blocks light alone or moves (a door's leaf, whatever the light's height), a roof.
const shadowsPastSweeps = st => st?.heights?.finite > 0 || st?.heights?.low > 0 || st?.heights?.dynamic > 0 || !!st?.roofs;

// Null while Foundry's sweeps find every shadow the mask draws; without z the point is on the floor.
export function lowShadowTest(src) {
  const st = src?.[KEY], lit = shadowsPastSweeps(st) ? litTest(src) : null;
  return lit ? (x, y, z) => !(lit(x, y, z) > SHADOW_SHARE) : null;
}

// Runs `ask` with each softened light's shape swapped for shapeFor(its state).
function withShapes(shapeFor, ask) {
  const swapped = [];
  for (const src of lightSources()) {
    const shape = src?.[KEY]?.detectShape && shapeFor(src[KEY]);
    if (!shape || src.shape === shape) continue;
    swapped.push([src, src.shape]);
    src.shape = shape;
  }
  try { return ask(); }
  finally { for (const [src, wide] of swapped) src.shape = wide; }
}

// Detection uses the bulb's reach: a token in a penumbra is revealed, one in an umbra, or that sees too little of any bulb, stays hidden.
export function patchDetection(host) {
  const withDetectShapes = function (wrapped, ...args) {
    // The elevation arrives on the point, or as the next argument: a number or { elevation }.
    const p = args[0], o = args[1];
    const outer = askedElevation;
    askedElevation = Number.isFinite(p?.elevation) ? p.elevation : Number.isFinite(o) ? o : Number.isFinite(o?.elevation) ? o.elevation : null;
    try {
      const lit = withShapes(st => st.detectShape, () => wrapped(...args));
      // With a condition Foundry asks about chosen sources, not whether a token shows.
      const token = lit && !o?.condition ? tokenAt(p.x, p.y, askedElevation ?? 0) : null;
      if (!token || !shadeHides(token, litTest)) return lit;
      // The softened lights leave it dark; any other light, or the scene's own, may still show it.
      return withShapes(st => (st.noShape ??= shapeLike(st.hardShape, [])), () => wrapped(...args));
    } finally { askedElevation = outer; }
  };
  host.wrap("foundry.canvas.groups.EffectsCanvasGroup.prototype.testInsideLight", withDetectShapes, "tokens anywhere in a soft light's radius count as lit");
  // Foundry looks along a line from a light's icon to the point, and a roof across it leaves the point unlit. The rays of
  // a directional light or a spotlight don't start there, and a soft light's bulb may show past a roof's edge. Where a
  // mask holds the roofs, a point below the bulb is asked for at the light's own elevation, a line no roof crosses, and
  // the shape above answers for them.
  host.wrap("foundry.canvas.sources.PointLightSource.prototype.testPoint", function (wrapped, point, ...args) {
    const st = this[KEY], level = Number(this.data?.elevation);
    const below = st?.on && st.maskParts?.roofs && !((Number(point?.elevation) || 0) * pxPerUnit() >= st.maskParts.light.z);
    return below && Number.isFinite(level) ? wrapped({ ...point, elevation: level }, ...args) : wrapped(point, ...args);
  }, "a token on or under a roof may count as unlit by a light that reaches it");
}

// Whether a light comes in through a roof's hole to a point its walls would keep it from, or the point stands on the roof.
function litPastRoof(source, x, y, elevation) {
  const st = source[KEY], roofs = st?.maskParts?.roofs, lit = roofs ? litTest(source) : null;
  if (!lit || !st.wideShape?.contains(x, y)) return false;
  const k = pxPerUnit(), eye = eyeAt(x, y, elevation);
  return [undefined, eye].some(z => {
    const { cap } = roofOver(roofs.surfaces, st.maskParts.light, x, y, Number.isFinite(z) ? z * k : undefined);
    return cap > -Infinity && lit(x, y, z) > SHADOW_SHARE;
  });
}

// A detection shape that leaves out the light's low-wall and roof shadows; contains takes the tested elevation as a third argument.
// A copy: detectShapeFor keeps its shape between builds, and a wrap on that one would stack.
function ruledShape(source, hard, shape) {
  const ruled = shapeLike(hard, shape.points);
  const base = ruled.contains.bind(ruled);
  ruled.contains = (x, y, elevation = askedElevation) => (base(x, y) ? !lowWallHides(lowShadowTest(source), x, y, elevation) : litPastRoof(source, x, y, elevation));
  return ruled;
}

// The hard shape is kept for its walls; source.shape becomes the wide lit shape and the mask does the shadowing.
export function finishShapes(source, soft) {
  const st = lightState(source);
  st.hardShape = null;
  st.detectShape = null;
  st.emptyShape = null;
  st.wideShape = null;
  st.noShape = null;
  st.shapeInfo = "hard";
  st.sweeps = [];
  st.spec = null;
  if (soft) {
    try {
      const t0 = performance.now();
      const hard = source.shape, light = describeLight(source);
      const spec = st.spec = softSpec(source);
      let detect = hard, mode = "hard";
      if (spec.detect !== "hard") ({ shape: detect, mode } = detectShapeFor(source, hard, spec));
      // A directional light's reach covers its lit area from the edges of its disc too.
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
      source.shape = st.wideShape = shapeLike(hard, lit);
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

// A detection shape costs SHAPE_SAMPLES + 1 Foundry sweeps, so one is built at most every DETECT_MIN_MS, the last one trailing.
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

// The area where some part of the bulb shows: Foundry's sweeps from the centre and SHAPE_SAMPLES rim points, united.
// Sampling the rim misses only slivers at a penumbra's outer edge, where the light is near zero.
function litShape(source, hard, spec) {
  const x = source.data.x, y = source.data.y, r = sourceRadius(source);
  const bulb = spec.bulb;
  const Clipper = globalThis.ClipperLib;
  const Backend = hard.constructor;
  if (!Clipper) return { shape: hard, mode: "hard (no ClipperLib)" };
  if (typeof Backend?.create !== "function" || typeof source._getPolygonConfiguration !== "function") {
    return { shape: hard, mode: "hard (no polygon backend)" };
  }
  // Each rim point sits at 0.9 of the distance to the hard polygon's edge along its own ray, so none lies behind a wall.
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
    // What Foundry swept from, for diagnose.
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
  // Sweeps from rim points reach past the light's circle.
  const clipped = new Clipper.Paths();
  const c2 = new Clipper.Clipper();
  c2.AddPaths(union, Clipper.PolyType.ptSubject, true);
  c2.AddPath(path(circle(x, y, r)), Clipper.PolyType.ptClip, true);
  c2.Execute(Clipper.ClipType.ctIntersection, clipped, NZ, NZ);
  // Holes are umbra, which the mask keeps dark, so only the largest ring is kept. A token in one is hidden by shadeHides.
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
