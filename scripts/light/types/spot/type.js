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

// A new radius rebuilds the light's geometry, so the radius holds while it covers the pool at up to twice the need.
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
  // A pool entirely in shadow keeps a sub-pixel sliver so the mesh stays valid.
  return out.length >= 3 ? out.flat() : [source.x, source.y, source.x + 0.5, source.y, source.x, source.y + 0.5];
}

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

// A light round the pool, on the target's floor.
function spotSourceData(light, data) {
  const spot = computeSpot(light.document);
  if (!spot.geom) return { state: spot, data: { ...data, disabled: true } };
  // Foundry caps a light's sweep at the canvas diagonal; a longer radius puts the mesh and Penumbra's maths on two scales.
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
      // The pool lies on the target's floor; this keeps the light on that level.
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
  // A spotlight with no pool (no target, or aimed from below) has no geometry, so its lengths are undefined.
  beam: ({ target, lamp, geom, cfg }) => ({ target, lamp, frameHeight: geom?.frame.h, inner: geom?.inner, outer: geom?.outer, dropoff: cfg.dropoff }),

  // The pool lies on the target's floor.
  floor(source) {
    const target = typeState(source.object, "spot")?.target;
    return source.object?.document && target ? Number(target.elevation) || 0 : null;
  },

  // Soft Shadows: lit area and detection stop at the pool too.
  clipShape(source, flat) {
    const g = typeState(source.object, "spot")?.geom;
    return g ? clippedToPool(source, flat, g) : flat;
  },

  // Soft Shadows: the bulb is at the light's height and its shadows fall on the target's floor.
  // The mask covers only the pool, off to one side of the light's much bigger square, so its texels go where the light is.
  softSpec(source, base) {
    const doc = source.object?.document, spot = typeState(source.object, "spot");
    const own = SPOT_TYPE.floor(source);
    if (own === null) return {};
    // Lamp and target both stand on the ground under the lamp, as the pool's shape has it.
    const { raised } = base.heights, floor = own + raised, z = (Number(doc.elevation) || 0) + raised;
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

  // The beam's pool as a function (x, y) → 0–1; null when the beam has no aim.
  pool(source) {
    const v = spotUniformValues(source);
    if (!v.spotEnabled) return null;
    const r = sourceRadius(source) || 1, cx = source.data.x, cy = source.data.y;
    return (x, y) => spotPool(v, (x - cx) / r, (y - cy) / r);
  }
};
