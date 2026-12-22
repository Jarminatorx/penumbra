import { clipConvex } from "../../../core/spot-geometry.js";
import { errorOnce } from "../../../core/report.js";
import { gridSize, pxPerUnit } from "../../../host/scene/canvas.js";
import { sourceRadius } from "../../../host/scene/lights.js";
import { typeState } from "../../descriptor.js";
import { replaceShapePoints } from "../../shape/polygon.js";
import { computeSpot } from "./aim.js";
import { isDim, isSource } from "./flags.js";
import { debugging, log } from "./setup.js";
import { scheduleOverlay } from "./overlay.js";
import { SPOT_PATCHES, SPOT_POTENTIAL, applySpotUniforms, shaderState, spotPool, spotUniformValues } from "./shader.js";

/**
 * The light's radius only has to cover the pool, but a new radius rebuilds
 * the light's geometry, so while a target is dragged it changed every frame.
 * Keep the last radius while it still covers the pool and isn't over twice
 * what's needed; otherwise take what's needed plus a quarter, rounded up to
 * half a grid square. The beam's shader works in units of the radius and the
 * light is clipped to the pool, so a larger radius looks the same.
 */
const steadyRadii = new WeakMap();

function steadyRadius(light, needed) {
  const prev = steadyRadii.get(light);
  if (prev && needed <= prev && needed >= prev / 2) return prev;
  const step = gridSize() / 2;
  const r = Math.ceil((needed * 1.25) / step) * step;
  steadyRadii.set(light, r);
  return r;
}

function clippedToPool(source, flat, geom) {
  const pts = [];
  for (let i = 0; i < flat.length; i += 2) pts.push([flat[i], flat[i + 1]]);
  const out = clipConvex(pts, geom.outerPts);
  // Pool entirely in shadow: keep a sub-pixel sliver so the mesh stays valid.
  return out.length >= 3 ? out.flat() : [source.x, source.y, source.x + 0.5, source.y, source.x, source.y + 0.5];
}

/** Clip the swept shape to the pool. */
function clipToPool(source) {
  const spot = typeState(source.object, "spot");
  if (!source.shape || !spot?.geom) return;
  try {
    const t0 = performance.now();
    const flat = source.shape.points;
    const clipped = clippedToPool(source, flat, spot.geom);
    replaceShapePoints(source.shape, clipped);
    if (debugging()) {
      const k = pxPerUnit(), g = spot.geom;
      log(`reshape light=${source.object?.id}${source.object?.isPreview ? "(preview)" : ""}`
        + ` height=${(g.frame.h / k).toFixed(1)} tilt=${(g.frame.tilt * 180 / Math.PI).toFixed(1)}`
        + ` pool=${(g.length / k).toFixed(1)}x${(g.width / k).toFixed(1)} swept=${flat.length / 2} points=${clipped.length / 2}`
        + ` shader=${shaderState(source)} ms=${(performance.now() - t0).toFixed(1)}`);
    }
  } catch (err) {
    errorOnce("spot.clip", `spot | failed to clip the spotlight to its pool`, err);
  }
}

/** The data Foundry gets for a spotlight: a light round the pool, on the target's floor. */
function spotSourceData(light, data) {
  const spot = computeSpot(light.document);
  if (!spot.geom) return { state: spot, data: { ...data, disabled: true } };
  // Never past the canvas's diagonal (maxR): Foundry caps a light's sweep there, so a longer radius left the
  // light's mesh and Penumbra's maths on two different scales (shadows drawn shrunk toward the lamp, seen with
  // long pools at steep tilts). Nothing is lost: from a lamp on the canvas, maxR reaches all of it.
  const maxR = canvas.dimensions?.maxR || Infinity;
  const radius = Math.min(steadyRadius(light, spot.geom.radius + gridSize() / 2), maxR);
  return {
    state: spot,
    data: {
      ...data,
      ...(spot.lamp ? { x: spot.lamp.x, y: spot.lamp.y } : {}),
      bright: isDim(spot.cfg) ? 0 : radius,
      dim: radius,
      attenuation: 0,
      angle: 360,
      rotation: 0,
      // The pool lies on the target's floor; keeps the light on that level.
      elevation: spot.target.elevation
    }
  };
}

export const SPOT_TYPE = {
  id: "spot",
  isType: doc => isSource(doc),
  patches: SPOT_PATCHES,
  log: (...args) => log(...args),
  sizeUnit: "px",
  sourceData: spotSourceData,
  shape: clipToPool,
  writeUniforms: applySpotUniforms,
  afterInitialize(light, source) {
    if (source) applySpotUniforms(source);
    scheduleOverlay();
  },
  potential: SPOT_POTENTIAL,
  potentialUniforms: source => spotUniformValues(source),
  // A spotlight with no pool (no target, or aimed from below) has no geometry: its lengths are undefined.
  beam: ({ target, lamp, geom, cfg }) => ({ target, lamp, frameHeight: geom?.frame.h, inner: geom?.inner, outer: geom?.outer, dropoff: cfg.dropoff }),

  /** The pool lies on the target's floor. */
  floor(source) {
    const target = typeState(source.object, "spot")?.target;
    return source.object?.document && target ? Number(target.elevation) || 0 : null;
  },

  /** Soft Shadows: lit area and detection stop at the pool too. */
  clipShape(source, flat) {
    const g = typeState(source.object, "spot")?.geom;
    return g ? clippedToPool(source, flat, g) : flat;
  },

  /**
   * Soft Shadows: the bulb is at the light's height, its shadows fall on the
   * target's floor, and the mask covers only the pool (the light's square is
   * much bigger: it's centred below the light, the pool off to one side), so
   * its texels go where the light is.
   */
  softSpec(source, base) {
    const doc = source.object?.document, spot = typeState(source.object, "spot");
    const floor = SPOT_TYPE.floor(source);
    if (floor === null) return {};
    const z = Number(doc.elevation) || 0;
    const out = { heights: { ...base.heights, z: z > floor ? z : null, floor, elev: z, on: z > floor } };
    const pts = spot.geom?.outerPts;
    if (pts?.length >= 3) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      const pad = 2;
      out.rect = [x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad];
    }
    return out;
  },

  /** The beam's pool as a function (x, y) → 0–1, or null when the beam isn't aimed (Shadow Tint, 0.52.2). */
  pool(source) {
    const v = spotUniformValues(source);
    if (!v.spotEnabled) return null;
    const r = sourceRadius(source) || 1, cx = source.data.x, cy = source.data.y;
    return (x, y) => spotPool(v, (x - cx) / r, (y - cy) / r);
  }
};
