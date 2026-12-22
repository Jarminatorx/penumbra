import { FALLOFF, LIGHT_TYPE, beamNorm, beamWalls, falloffDistance, fanApex, intersectRect, motesWide, tintRGB, volumeFrame } from "../../core/volume-geometry.js";
import { errorOnce } from "../../core/report.js";
import { filterLevel, luminosityOf } from "../../host/render/brightness.js";
import { gridSize, pxPerUnit } from "../../host/scene/canvas.js";
import { emits, softEdge, sourceRadius } from "../../host/scene/lights.js";
import { occluders } from "../../host/walls/occluders.js";
import { aimOf, describeLight } from "../../light/descriptor.js";
import { maskService } from "../../light/shape/mask-service.js";
import { colorOf } from "./config.js";
import { setUniforms } from "./entries.js";
import { idOf } from "./lights.js";
import { MAX_WALLS } from "./shader.js";
import { unsavedCore } from "./sheets.js";
import { log } from "./setup.js";

const rebuilds = new Map();
/** How often a light's air was rebuilt (watch()). */
export const rebuildsOf = id => rebuilds.get(id) ?? 0;

/** A light id → a number 0–1 (so neighbouring lights don't look identical). */
function seedOf(id) {
  let h = 2166136261;
  for (const ch of String(id ?? "")) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return ((h >>> 0) % 1000) / 1000;
}

/** The scene rect (masks and quads never need to go past it). */
function visibleRect() {
  const r = canvas.dimensions?.sceneRect;
  return r ? [r.x, r.y, r.width, r.height] : null;
}

/**
 * Whether a light's shadow mask shades its air. A spotlight's air is a beam above the floor, cut by its own walls
 * (spotWalls); a dragged preview's mask sits where the saved light is.
 */
export const shadedByMask = (light, lightType) => lightType !== "spot" && !light._pvProxy && !!light.lightSource && maskService().maskOf(light.lightSource) !== null;

/** The polygon the air is clipped to: the hard shape, or where the mask shades the air, all the light can reach. */
function airClip(light, lightType) {
  const src = light.lightSource;
  if (!shadedByMask(light, lightType)) return describeLight(src).hardShape?.points;
  if (lightType !== "directional") return src.shape?.points;
  const [x, y, w, h] = visibleRect();
  return [x, y, x + w, y, x + w, y + h, x, y + h];
}

/** The width of the fade Foundry gives the edge this air is clipped to (px); 0 where something else shapes the air's edge. */
export const airEdge = (light, lightType, shaded) => (shaded || lightType === "spot" || light._pvProxy || !light.lightSource ? 0 : softEdge(light.lightSource));

/** What the air is drawn on: its rect, or its polygon with a fade `edge` px wide inside it. */
function shapeGeometry(geometry, [x, y, w, h], polygon, edge) {
  if (edge > 0) {
    new foundry.canvas.geometry.PolygonMesher(polygon, { offset: -edge }).triangulate(geometry);
    return;
  }
  geometry.getBuffer("aVertexPosition").update(new Float32Array([x, y, x + w, y, x, y + h, x + w, y + h]));
  geometry.getBuffer("aDepthValue").update(new Float32Array([1, 1, 1, 1]));
  geometry.getIndex().update(new Uint16Array([0, 1, 2, 2, 1, 3]));
}

function directionalData(light, shape) {
  // Penumbra keeps the direction it last built the shape for (orbiting lights included).
  const direction = aimOf(light).direction;
  if (!direction) return null;
  const doc = light.document, sr = canvas.dimensions.sceneRect;
  return { rotation: direction.rotation, sceneRect: [sr.x, sr.y, sr.width, sr.height], shape, icon: [Number(doc.x) || 0, Number(doc.y) || 0] };
}

/**
 * The cone from the light's current position to its target (so it follows a drag even
 * before the spotlight re-aims); height and angles from the spot geometry. The pool
 * (shape) stays where the target is.
 */
function spotData(light, shape) {
  const aim = aimOf(light).beam;
  const t = aim?.target;
  if (!t) return null;
  const doc = light.document;
  // The lamp where a pendulum motion has it (spot.lamp), else the document.
  const lx = aim.lamp?.x ?? doc.x, ly = aim.lamp?.y ?? doc.y;
  let beam = null;
  if (aim.frameHeight > 0) {
    const h = aim.frameHeight, dx = t.x - lx, dy = t.y - ly, len = Math.hypot(dx, dy, h);
    beam = { h, axis: [dx / len, dy / len, -h / len], inner: aim.inner, outer: aim.outer, dropoff: Number(aim.dropoff) || 0, dist: len };
  }
  return { x: lx, y: ly, target: { x: t.x, y: t.y }, shape, beam };
}

function pointData(light, shape) {
  const src = light.lightSource, doc = light.document;
  const shift = light._pvShift;   // a proxy: the saved light's shape, moved to where the preview is
  if (!shift) return { x: src.x, y: src.y, radius: sourceRadius(src), shape };
  return { x: doc.x, y: doc.y, radius: sourceRadius(src), shape: shape.map((v, i) => v + (i % 2 ? shift.dy : shift.dx)) };
}

/** A proxy may borrow a source core has switched off during the drag: its last shape is still good. */
function drawsAir(light) {
  const src = light.lightSource, doc = light.document;
  if (!src || doc.hidden || doc.config?.negative) return false;
  return !!light._pvProxy || emits(src);
}

/** The data volumeFrame needs for one light placeable (or proxy), or null (nothing to draw). */
function lightData(light, lightType) {
  if (!drawsAir(light)) return null;
  const shape = airClip(light, lightType);
  if (!shape || shape.length < 6) return null;
  if (lightType === "directional") return directionalData(light, shape);
  if (lightType === "spot") return spotData(light, shape);
  return pointData(light, shape);
}

/**
 * The walls that stop a spotlight's beam in the air (shader.js uWallSeg / uWallZ): those that stop
 * light (not an open door's own edge, not Distance walls, not one-way walls the lamp shines through), with their
 * heights from host/walls/heights.js. A light-only edge in an open doorway (a moving door's panel) still stops it.
 * None for a light that isn't stopped by walls.
 */
function spotWalls(light, frame) {
  const none = { seg: new Float32Array(4 * MAX_WALLS), z: new Float32Array(2 * MAX_WALLS), count: 0 };
  const doc = light.document;
  if (!frame?.beam || doc?.walls === false) return none;
  const ppu = pxPerUnit() || 1;
  const H = frame.beam.h / ppu;
  const z = Number(doc.elevation) || 0;
  const lamp = { x: frame.origin[0], y: frame.origin[1], z };
  const level = light.lightSource?.level;
  const walls = occluders((level?.edges ?? canvas.edges)?.values?.() ?? [], {
    level, oneWay: { from: lamp },
    onHeightError: err => errorOnce("volumes.wallBounds", "volumes | a wall's heights failed; the beam's air treats it as full height", err)
  });
  return beamWalls(walls, lamp, H, frame.rect, MAX_WALLS, frame.mask);
}

/**
 * How bright a light's air draws. Color Intensity tints, it doesn't brighten (airColor); a whole-scene directional
 * light is dialled down. A light dimmed below Brightness 0.5 dims its air as it dims its gobo (filterLevel); from 0.5
 * up the air keeps its own Brightness alone.
 */
function airStrength(vol, source, frameType) {
  return vol.brightness * filterLevel(luminosityOf(source)) * (frameType === LIGHT_TYPE.directional ? 0.6 : 1);
}

/** Everything that changes a light's volume, as one string (compared each frame). */
export function changeKey(light, lightType, vol) {
  const doc = light.document, src = light.lightSource;
  const aim = aimOf(light);
  const beam = lightType === "spot" ? aim.beam : null;
  const t = beam?.target ?? null;
  return [
    lightType, doc.x, doc.y, doc.rotation, doc.hidden, doc.config?.color, doc.config?.alpha, doc.config?.negative,
    src?.radius, src?.x, src?.y, src?.active, src?.data?.disabled, luminosityOf(src),
    t ? `${t.x},${t.y}` : "", aim.direction?.rotation ?? "",
    beam ? `${beam.inner},${beam.outer},${beam.frameHeight},${beam.dropoff}` : "",
    gridSize(), JSON.stringify(vol), JSON.stringify(unsavedCore(doc.id))
  ].join("|");
}

/** A tint as a shader vec4: rgb, w = 1 when set. */
const tintVec = hex => new Float32Array(hex ? [...tintRGB(hex), 1] : [1, 1, 1, 0]);

/** Directional fan (see fanApex). */
function fanUniforms(frame, vol) {
  const { dist, apex } = fanApex(frame, vol.fan);
  return { uFanDist: dist, uFanApex: new Float32Array(apex) };
}

/**
 * An element whose brightness × the light's overall brightness is below this
 * can't be seen (a fraction of one colour step): it's sent as 0, and the
 * shader skips its noise entirely.
 */
const INVISIBLE = 0.01;

function frameOf(light, lightType) {
  try {
    const data = lightData(light, lightType);
    return data ? volumeFrame(lightType, data) : null;
  } catch (err) {
    errorOnce(`volumes.build-${light.document.id}`, `light ${light.document.id}: its volume couldn't be built; it draws none`, err);
    return null;
  }
}

function frameUniforms(light, frame, vol, [x, y, w, h]) {
  const el = k => {
    const b = vol[k].brightness * vol.brightness < INVISIBLE ? 0 : vol[k].brightness;
    return new Float32Array([b, vol[k].density, vol[k].scale, vol[k].drift]);
  };
  const grid = gridSize();
  return {
    uClip: new Float32Array([x, y, x + w, y + h]),
    uMoteWide: motesWide(grid, vol.motes.density, vol.motes.scale) ? 1 : 0,
    uLightType: frame.lightType,
    uOrigin: new Float32Array(frame.origin),
    uAxis: new Float32Array(frame.axis),
    uLength: Math.max(1, frame.length),
    uSpread: frame.spread || 0.3,
    uBeamOn: frame.beam ? 1 : 0,
    uBeamAxis: new Float32Array(frame.beam?.axis ?? [0, 0, -1]),
    uBeamH: frame.beam?.h ?? 1,
    uBeamCos: new Float32Array(frame.beam ? [Math.cos(frame.beam.inner), Math.cos(frame.beam.outer)] : [0.95, 0.9]),
    uBeamDrop: frame.beam?.dropoff ?? 0,
    uBeamNorm: frame.beam ? beamNorm(frame.beam) : 1,
    // No source to blur or glow for a directional light.
    uBlur: frame.lightType === LIGHT_TYPE.directional ? 0 : vol.sourceBlur * grid,
    uGlow: frame.lightType === LIGHT_TYPE.directional || vol.sourceGlow * vol.brightness < INVISIBLE ? 0 : vol.sourceGlow,
    uTintR: tintVec(vol.rays.tint), uTintM: tintVec(vol.motes.tint), uTintF: tintVec(vol.mist.tint),
    ...fanUniforms(frame, vol),
    uFalloff: FALLOFF[vol.falloff],
    uDistance: Math.max(1, falloffDistance(vol, frame, pxPerUnit())),
    uColor: new Float32Array(colorOf(light.document)),
    uRays: el("rays"), uMotes: el("motes"), uMist: el("mist"),
    uGrid: grid,
    uSeed: seedOf(idOf(light))
  };
}

/** Walls in a spotlight's beam (0.50.13): the air the lamp can't reach behind them stays dark. */
function feedWalls(e, light, frame) {
  let walls = null;
  try { walls = frame.lightType === LIGHT_TYPE.spot ? spotWalls(light, frame) : null; }
  catch (err) { errorOnce(`volumes.walls-${idOf(light)}`, `light ${idOf(light)}: the walls in its beam couldn't be read; its volume ignores them`, err); }
  setUniforms(e, { uWallSeg: walls?.seg ?? new Float32Array(4 * MAX_WALLS), uWallZ: walls?.z ?? new Float32Array(2 * MAX_WALLS), uWallCount: walls?.count ?? 0 });
  e.walls = walls?.count ?? 0;
  // For diagnose(): the walls fed, nearest first, as [edge id, bottom, top] in the beam's height units (0 the lamp, -1 the floor).
  e.wallZ = walls ? Array.from({ length: walls.count }, (_, i) => [walls.ids?.[i] ?? i, +walls.z[2 * i].toFixed(3), +walls.z[2 * i + 1].toFixed(3)]) : [];
}

/** (Re)build one light's quad, mask and uniforms. Returns false if there's nothing to draw. */
export function build(e, light, lightType, vol, edge) {
  e.doc = light.document;
  const frame = frameOf(light, lightType);
  if (!frame) return false;

  // Quad: the frame's rect, trimmed to the scene (directional lights cover it all).
  const scene = visibleRect();
  const [x, y, w, h] = intersectRect(frame.rect, scene ?? frame.rect) ?? frame.rect;
  e.rect = [x, y, w, h];
  shapeGeometry(e.geometry, e.rect, frame.mask, edge);
  e.beam = frame.beam ?? null;
  e.origin = frame.origin;
  // The pool's floor (ft), for tokens' heights against the beam (tokenCut).
  const target = aimOf(light).beam?.target;
  e.floorZ = Number(target?.elevation ?? target?.document?.elevation ?? 0) || 0;

  e.mask.clear().beginFill(0xffffff, 1).drawPolygon(frame.mask).endFill();
  e.maskPts = frame.mask;

  setUniforms(e, frameUniforms(light, frame, vol, e.rect));
  feedWalls(e, light, frame);
  e.intensity = airStrength(vol, light.lightSource, frame.lightType);
  rebuilds.set(idOf(light), rebuildsOf(idOf(light)) + 1);
  log(`light=${idOf(light)}${light._pvProxy ? "(proxy)" : light.isPreview ? "(preview)" : ""} lightType=${lightType} rect=${[x, y, w, h].map(Math.round).join(",")} mask=${frame.mask.length / 2}`);
  return true;
}
