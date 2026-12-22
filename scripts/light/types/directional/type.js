import { normalAltitude } from "../../../core/flag-schema.js";
import { projMap } from "../../../core/frame-map.js";
import { gridSize, pxPerUnit } from "../../../host/scene/canvas.js";
import { sourceRadius } from "../../../host/scene/lights.js";
import { layerShaders } from "../../../host/render/shader-patch.js";
import { descriptorOf, typeState } from "../../descriptor.js";
import { setGoboUniforms } from "../../gobo/shader.js";
import { directionalGoboFrame, goboValues } from "../../gobo/values.js";
import { applyProjection, isAnimated, PATTERN_SQUARES } from "../../look/projection.js";
import { currentRotation, dirFlags, isDirectional, toLightAngle } from "./flags.js";
import { log } from "./setup.js";
import { levelBase, parallelShape, sceneRectPoints } from "./shape.js";

/** How far away the soft-shadow bulb sits, in scene diagonals (far enough that shadows don't visibly fan). */
const BULB_DISTANCE = 100;

/**
 * Where the light source sits for a direction (`angleDeg` = towards the light): on a ray from the scene centre,
 * as far out as the canvas (scene + padding) allows, scaled by `distance`.
 * The source must stay inside the canvas rectangle, because the shadow sweep
 * treats the canvas edge as a boundary.
 */
function lightPosition(angleDeg, distance) {
  const d = canvas.dimensions;
  const scene = d.sceneRect;
  const outer = d.rect;
  const cx = scene.x + scene.width / 2;
  const cy = scene.y + scene.height / 2;
  const rad = Math.toRadians(angleDeg);
  const dx = Math.cos(rad), dy = Math.sin(rad);

  // Distance from centre to the canvas edge along this ray.
  const margin = d.size * 0.5;
  const tx = dx > 0 ? (outer.right - margin - cx) / dx : dx < 0 ? (outer.x + margin - cx) / dx : Infinity;
  const ty = dy > 0 ? (outer.bottom - margin - cy) / dy : dy < 0 ? (outer.y + margin - cy) / dy : Infinity;
  const maxT = Math.max(0, Math.min(tx, ty));

  // Never put the light inside the scene itself unless distance is ~0:
  // interpolate between the scene edge and the canvas edge.
  const sx = dx > 0 ? (scene.right - cx) / dx : dx < 0 ? (scene.x - cx) / dx : Infinity;
  const sy = dy > 0 ? (scene.bottom - cy) / dy : dy < 0 ? (scene.y - cy) / dy : Infinity;
  const sceneT = Math.min(Math.max(0, Math.min(sx, sy)), maxT);

  const t = sceneT + (maxT - sceneT) * Math.clamp(distance, 0, 1);
  return { x: cx + dx * t, y: cy + dy * t };
}

/** Radius that reaches the furthest scene corner from (x, y). */
function coverRadius(x, y) {
  const r = canvas.dimensions.sceneRect;
  const corners = [[r.x, r.y], [r.right, r.y], [r.x, r.bottom], [r.right, r.bottom]];
  const far = Math.max(...corners.map(([px, py]) => Math.hypot(px - x, py - y)));
  return far + gridSize();
}

/** What a directional light's shaders carry: its animation projected round the arrow, and a gobo slot. */
const DIRECTIONAL_PATCHES = ["projection", "gobo"];

/**
 * An animation is drawn on a disc of PATTERN_SQUARES grid squares round the
 * light's arrow, turned with its direction (projection.js), instead of being
 * stretched over the whole scene.
 */
function projectionValues(source) {
  const dir = typeState(source.object, "directional"), doc = source.object?.document;
  if (!dir || !doc) return { pnProjOn: 0, pnGoboOn: 0 };
  const R = sourceRadius(source) || 1;
  const square = { x: source.data.x, y: source.data.y, r: R };
  // A gobo repeats over the scene (a window's pattern on every patch of light), stretched along the light's direction.
  descriptorOf(source).goboBase = { L: square, dir };   // for the Gobo tab's preview card (ui/light-sheet/gobo-preview.js)
  const gobo = goboValues(doc, square, directionalGoboFrame(doc, dir), { tile: true, source });
  if (!isAnimated(source)) return { pnProjOn: 0, ...gobo };
  const t = dir.toLight * Math.PI / 180, size = PATTERN_SQUARES * gridSize();
  return { pnProjOn: 1, ...projMap(square, { cx: doc.x, cy: doc.y, ux: -Math.cos(t), uy: -Math.sin(t), a: size, b: size }), ...gobo };
}

function writeDirectionalUniforms(source, shaders = layerShaders(source)) {
  const values = projectionValues(source);
  applyProjection(source, values, shaders);
  for (const shader of shaders) setGoboUniforms(shader?.uniforms, values);
}

function directionalSourceData(light, data) {
  const f = dirFlags(light.document);
  const rotation = currentRotation(light.document, f);
  const toLight = toLightAngle(rotation);
  const { x, y } = lightPosition(toLight, 1);
  const radius = coverRadius(x, y);
  return {
    state: { rotation, toLight, altitude: normalAltitude(f.altitude) },
    // Bright to the full radius with no falloff: uniform light over the scene.
    data: { ...data, x, y, bright: radius, dim: radius, attenuation: 0, angle: 360, rotation: 0, walls: true }
  };
}

export const DIRECTIONAL_TYPE = {
  id: "directional",
  isType: doc => isDirectional(doc),
  patches: DIRECTIONAL_PATCHES,
  log: (...args) => log(...args),
  sizeUnit: "deg",
  sourceData: directionalSourceData,
  shape: parallelShape,
  // parallelShape counts door panels itself when the light is drawn without a mask (heightEdges).
  stopsAtLightEdges: true,
  writeUniforms: writeDirectionalUniforms,
  direction: ({ rotation, toLight, altitude }) => ({ rotation, toLight, altitude }),
  /**
   * Soft Shadows: a bulb far upstream (BULB_DISTANCE scene diagonals), its
   * radius from the angular size, its height from the altitude; the mask
   * covers the scene; the light lights the whole scene.
   */
  softSpec(source, base, cfg) {
    const dir = typeState(source.object, "directional");
    if (!dir) return {};
    const r = canvas.dimensions.sceneRect;
    const diag = Math.hypot(r.width, r.height);
    const D = BULB_DISTANCE * diag;
    const t = dir.toLight * Math.PI / 180;
    const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
    const alt = dir.altitude;
    const floor = levelBase(source);
    const size = Math.min(20, Math.max(0, Number(cfg.size) || 0));
    return {
      x: cx + D * Math.cos(t), y: cy + D * Math.sin(t),
      // Parallel rays, as the hard shape: the same direction and distance from every point.
      farDir: [Math.cos(t), Math.sin(t), D],
      bulb: D * Math.tan(size * Math.PI / 180),
      range: D + 2 * diag,
      heights: { z: floor + D * Math.tan(alt * Math.PI / 180) / pxPerUnit(), floor, elev: floor, on: true, isToken: false, tokenHeight: null, levelBase: floor },
      rect: [r.x, r.y, r.width, r.height],
      lit: sceneRectPoints(), detect: "hard", hull: true, skipBounds: true,
      // The mask follows the view: a scene-wide one is blurry ("ropy") on big scenes.
      followView: true
    };
  }
};
