import { discSlices, shadowArea } from "../../core/terrain/plan.js";
import { DOUBLE, FIRST, GATHER, GROUND, SHADE, SMOOTH } from "../../core/terrain/shaders.js";
import { later } from "../../host/frame/schedule.js";
import { dropTarget, halfFloatTargets, sizedTarget } from "../../host/render/gpu.js";
import { gridSize, pxPerUnit } from "../../host/scene/canvas.js";
import { lightSources } from "../../host/scene/lights.js";
import { terrainOf } from "../../host/scene/terrain.js";
import { quality } from "../../host/settings/quality.js";
import { makeMesh } from "./walls.js";

// The shade that hills and cliffs cast under a far light. It is worked out once for the scene when the light or the ground
// changes, and a mask that follows the view only looks it up.

const MAX_SIDE = 4096;
const IDLE_MS = 2000;
// The share of the picture's tolerance that a point falls into shadow over. Light that skims a slope would otherwise turn
// what is left of the staircase of greys into specks.
const GIVE = 0.5;
// How far apart neighbours lie, in squares, in the last smoothing pass, and how far each way a slope is measured.
const SMOOTH_SQUARES = 0.125, SLOPE_SQUARES = 0.125;
// How far off a slope a point may lie and still be smoothed, in the picture's tolerance: a cliff a few times as high stays sharp.
const SMOOTH_STEP = 1.5;

// Field → { id, low }: a name for the mask's key, and its lowest ground.
const known = new WeakMap();
let fields = 0;
function knownOf(field) {
  if (!known.has(field)) known.set(field, { id: ++fields, low: field.h.reduce((low, h) => Math.min(low, h), field.floor) });
  return known.get(field);
}

// What a mask job needs of the ground, or null. bulb.dir is a far light's rays; other lights take no shade from it yet.
export function terrainFor(source, spec, bulb) {
  if (!bulb.dir) return null;
  const { terrainCells: cells, terrainSlices: slices } = quality(), field = terrainOf(source.level ?? canvas.level, cells);
  if (!field) return null;
  const [x, y, distance] = bulb.dir, altitude = Math.atan2(bulb.z - bulb.floor, distance) * 180 / Math.PI, size = Math.atan2(bulb.r, distance) * 180 / Math.PI;
  const scene = spec.fullRect ?? spec.rect;
  const key = [knownOf(field).id, x.toFixed(5), y.toFixed(5), altitude.toFixed(3), size.toFixed(3), cells, slices, scene.join(",")].join("|");
  return { key, field, toLight: [x, y], altitude, size, cells, slices, scene };
}

// Source → { key, shade, area }: a light's shade, kept for its rebuilt copy by source id.
const kept = new Map();
const keepId = source => `${source.isPreview ? "preview:" : ""}${source.sourceId}`;

// Shared by every light, and freed when none has been worked out for a while: the field, the ground, and S twice over.
let bench = null, idle = null;
const meshes = {};

function freeBench() {
  idle?.cancel();
  idle = null;
  if (!bench) return;
  bench.field?.destroy(true);
  for (const rt of [bench.ground, bench.near, bench.far]) dropTarget(rt);
  bench = null;
}

export function dropTerrain() {
  freeBench();
  for (const { shade } of kept.values()) dropTarget(shade);
  kept.clear();
}

function dropGone() {
  const here = new Set([...lightSources()].map(keepId));
  for (const [id, { shade }] of kept) if (!here.has(id) && !id.startsWith("preview:")) { dropTarget(shade); kept.delete(id); }
}

function meshOf(name, { vert, frag }, uniforms, blend = null) {
  if (meshes[name]) return meshes[name];
  const quad = new PIXI.Geometry().addAttribute("aPos", new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2).addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
  const mesh = makeMesh(quad, PIXI.Shader.from(vert, frag, { uSize: new Float32Array(2), ...uniforms }), blend ?? PIXI.BLEND_MODES.NORMAL);
  mesh.state.blend = blend !== null;
  return meshes[name] = mesh;
}

const texture = () => PIXI.Texture.EMPTY;
const vec = (...values) => new Float32Array(values);

function pass(renderer, mesh, target, uniforms, clear = false) {
  Object.assign(mesh.shader.uniforms, { uSize: vec(target.width, target.height), ...uniforms });
  renderer.render(mesh, { renderTexture: target, clear });
}

// 32-bit floats where the card can blend between them; half floats show steps in a tall map's soft edges.
function floatType(renderer) {
  return renderer.gl.getExtension("OES_texture_float_linear") ? PIXI.TYPES.FLOAT : PIXI.TYPES.HALF_FLOAT;
}

const floatTarget = (renderer, rt, { cols, rows }) => sizedTarget(rt, cols, rows, { type: floatType(renderer), scaleMode: PIXI.SCALE_MODES.LINEAR });

function benchFor(renderer, area, rough) {
  bench ??= {};
  bench.ground = floatTarget(renderer, bench.ground, area);
  for (const name of ["near", "far"]) bench[name] = floatTarget(renderer, bench[name], rough);
}

// A wide disc is cut into many slices, and S for them is worked out on cells twice as wide: its shadows are blurred, and
// each point still compares its own fine height with S, so cliffs stay sharp.
const FINE_SLICES = 8;
function roughen(area, slices) {
  if (slices.length <= FINE_SLICES) return area;
  return { ...area, cell: area.cell * 2, cols: Math.ceil(area.cols / 2), rows: Math.ceil(area.rows / 2), passes: Math.max(1, area.passes - 1) };
}

function fieldTexture(field) {
  if (bench.of === field) return bench.field;
  bench.field?.destroy(true);
  bench.of = field;
  return bench.field = PIXI.Texture.fromBuffer(field.h, field.cols, field.rows, {
    format: PIXI.FORMATS.RED, type: PIXI.TYPES.FLOAT, scaleMode: PIXI.SCALE_MODES.NEAREST, mipmap: PIXI.MIPMAP_MODES.OFF, alphaMode: PIXI.ALPHA_MODES.NPM
  });
}

// Kept while a light turns over the same ground.
function drawGround(renderer, field, area, k) {
  const key = [knownOf(field).id, area.x0, area.y0, area.cell, area.cols, area.rows, k].join("|");
  if (bench.groundKey === key) return;
  bench.groundKey = key;
  const mesh = meshOf("ground", GROUND, { uField: texture(), uFieldAt: vec(0, 0, 1), uFieldSize: vec(1, 1), uFloor: 0, uScale: 1 });
  pass(renderer, mesh, bench.ground, {
    uField: fieldTexture(field), uFieldAt: vec((field.x0 - area.x0) / field.cell, (field.y0 - area.y0) / field.cell, area.cell / field.cell),
    uFieldSize: vec(field.cols, field.rows), uFloor: field.floor, uScale: k
  });
  const smooth = meshOf("smooth", SMOOTH, { uGround: texture(), uApart: 1, uStep: 1 }), widest = gridSize() * SMOOTH_SQUARES / area.cell;
  let spare = floatTarget(renderer, null, area);
  for (let apart = 1; apart === 1 || apart <= widest; apart *= 2) {
    pass(renderer, smooth, spare, { uGround: bench.ground, uApart: apart, uStep: SMOOTH_STEP * field.tolerance * k });
    [bench.ground, spare] = [spare, bench.ground];
  }
  dropTarget(spare);
}

// S for a pair of slices, in bench.near.
function spread(renderer, toLight, area, rough, pair) {
  const { cell, passes } = rough, angle = Math.atan2(toLight[1], toLight[0]), across = cell / (area.cols * area.cell), down = cell / (area.rows * area.cell);
  const steps = pair.flatMap(({ turn }) => [Math.cos(angle + turn) * across, Math.sin(angle + turn) * down]);
  const each = { uStepUv: vec(...steps), uDrop: vec(...pair.flatMap(({ low, high }) => [low * cell, high * cell])) };
  pass(renderer, meshOf("first", FIRST, { uGround: texture(), uStepUv: vec(0, 0, 0, 0), uDrop: vec(0, 0, 0, 0) }), bench.near, { uGround: bench.ground, ...each });
  const double = meshOf("double", DOUBLE, { uS: texture(), uStepUv: vec(0, 0, 0, 0), uDrop: vec(0, 0, 0, 0), uReach: 1 });
  for (let i = 0; i < passes; i++) {
    pass(renderer, double, bench.far, { uS: bench.near, uReach: 2 ** i, ...each });
    [bench.near, bench.far] = [bench.far, bench.near];
  }
}

function workOut(renderer, terrain, old) {
  const { field, toLight, altitude, size } = terrain, k = pxPerUnit();
  const slices = discSlices(altitude, size, terrain.slices);
  const area = shadowArea(field, (field.max - knownOf(field).low) * k, toLight, slices, terrain.scene, terrain.cells, MAX_SIDE);
  const rough = roughen(area, slices);
  benchFor(renderer, area, rough);
  drawGround(renderer, field, area, k);
  const shade = sizedTarget(old, area.cols, area.rows, { type: PIXI.TYPES.HALF_FLOAT, scaleMode: PIXI.SCALE_MODES.LINEAR });
  shade.baseTexture.clearColor = [0, 0, 0, 0];
  const gather = meshOf("gather", GATHER, { uGround: texture(), uS: texture(), uWeight: vec(0, 0), uGive: 0, uSlope: 0, uCellUv: vec(0, 0), uLight: vec(0, 0, 1), uSpan: 1 }, PIXI.BLEND_MODES.ADD);
  const rise = Math.tan(altitude * Math.PI / 180) * area.cell;
  for (let i = 0; i < slices.length; i += 2) {
    const pair = slices.slice(i, i + 2);
    spread(renderer, toLight, area, rough, pair);
    pass(renderer, gather, shade, {
      uGround: bench.ground, uS: bench.near, uWeight: vec(pair[0].weight, pair[1].weight), uGive: GIVE * field.tolerance * k,
      uSlope: i ? 0 : 1, uCellUv: vec(1 / area.cols, 1 / area.rows), uLight: vec(...toLight, rise),
      uSpan: Math.max(1, gridSize() * SLOPE_SQUARES / area.cell)
    }, i === 0);
  }
  return { key: terrain.key, shade, area: vec(area.x0, area.y0, area.cols * area.cell, area.rows * area.cell) };
}

function shadeFor(renderer, source, terrain) {
  const id = keepId(source), was = kept.get(id);
  if (was?.key === terrain.key && !was.shade.destroyed) return was;
  dropGone();
  const made = workOut(renderer, terrain, was?.shade);
  kept.set(id, made);
  idle?.cancel();
  idle = later("softShadows.terrainIdle", IDLE_MS, freeBench);
  return made;
}

// Over a finished mask.
export function drawTerrain(renderer, target, { terrain, rect }, source) {
  if (!halfFloatTargets(renderer)) return;
  const { shade, area } = shadeFor(renderer, source, terrain);
  const mesh = meshOf("shade", SHADE, { uShade: texture(), uRect: vec(0, 0, 1, 1), uArea: vec(0, 0, 1, 1), uCellUv: vec(0, 0) }, PIXI.BLEND_MODES.NORMAL);
  // Only red: a limited wall's share, in green, is counted on its own.
  const { gl } = renderer;
  gl.colorMask(true, false, false, false);
  try { pass(renderer, mesh, target, { uShade: shade, uRect: rect, uArea: area, uCellUv: vec(1 / shade.width, 1 / shade.height) }); }
  finally { gl.colorMask(true, true, true, true); }
}
