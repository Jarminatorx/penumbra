import { discSlices, shadowArea } from "../../core/terrain/plan.js";
import { FIRST, GATHER, GROUND, LAMP, MOST_TILES, REACH, ROUND, SHADE, SMOOTH } from "../../core/terrain/shaders.js";
import { later } from "../../host/frame/schedule.js";
import { dropTarget, halfFloatTargets, sizedTarget } from "../../host/render/gpu.js";
import { gridSize, pxPerUnit } from "../../host/scene/canvas.js";
import { lightSources } from "../../host/scene/lights.js";
import { fieldId, groundAt, terrainOf } from "../../host/scene/terrain.js";
import { quality } from "../../host/settings/quality.js";
import { KEY } from "./state.js";
import { makeMesh } from "./walls.js";

// The shade that hills and cliffs cast. A light's is worked out once, for the scene or for a lamp's reach, when the light or
// the ground changes, and its mask only looks it up.

const MAX_SIDE = 4096;
const IDLE_MS = 2000;
// The share of the picture's tolerance that a point falls into shadow over. Light that skims a slope would otherwise turn
// what is left of the staircase of greys into specks.
const GIVE = 0.5;
// How far apart neighbours lie, in cells, in the last smoothing pass, and how far each way a slope is measured. Not in
// squares: the same picture over a larger scene has wider steps, and wider cells.
const SMOOTH_CELLS = 8, SLOPE_CELLS = 8;
// How far off a slope a point may lie and still be smoothed, in the picture's tolerance: a cliff a few times as high stays sharp.
const SMOOTH_STEP = 1.5;

// Field → its lowest ground.
const lows = new WeakMap();
function lowOf(field) {
  if (!lows.has(field)) lows.set(field, field.h.reduce((low, h) => Math.min(low, h), field.floor));
  return lows.get(field);
}

// What a mask job needs of the ground, or null. bulb.dir is a far light's rays.
export function terrainFor(source, spec, bulb) {
  const { terrainCells: cells, terrainSlices: slices } = quality(), field = terrainOf(source.level ?? canvas.level, cells);
  if (!field) return null;
  return bulb.dir ? farJob(field, spec, bulb, cells, slices) : lampJob(field, spec, bulb, cells, slices);
}

function farJob(field, spec, bulb, cells, slices) {
  const [x, y, distance] = bulb.dir, altitude = Math.atan2(bulb.z - bulb.floor, distance) * 180 / Math.PI, size = Math.atan2(bulb.r, distance) * 180 / Math.PI;
  const scene = spec.fullRect ?? spec.rect;
  const key = [fieldId(field), x.toFixed(5), y.toFixed(5), altitude.toFixed(3), size.toFixed(3), cells, slices, scene.join(",")].join("|");
  return { key, field, toLight: [x, y], altitude, size, cells, slices, scene };
}

// heights (host/walls/heights.js) already has a lamp standing on the ground.
// Neither shines from lower than a square over the ground, for from the ground itself every bump would throw a long shadow.
// Null for a light under the ground, as in a cave.
function lampJob(field, { heights, rect }, bulb, cells, slices) {
  const [x, y, w, h] = rect, k = pxPerUnit(), ground = groundAt(field, bulb.x, bulb.y);
  if (x > field.x0 + field.cols * field.cell || y > field.y0 + field.rows * field.cell || x + w < field.x0 || y + h < field.y0) return null;
  const { isToken, floor, elev, levelBase, raised } = heights;
  if (isToken ? heights.z < ground - field.tolerance : elev - raised < levelBase) return null;
  const z = Math.max(ground * k + gridSize(), (isToken ? heights.z ?? floor : elev) * k);
  const lamp = [bulb.x, bulb.y, z, bulb.r];
  return { key: ["lamp", fieldId(field), lamp.map(v => v.toFixed(1)), rect.map(v => v.toFixed(1)), cells, slices].join("|"), field, lamp, rect, cells, slices };
}

// Source → { key, shade, area }: a light's shade, kept for its rebuilt copy by source id.
const kept = new Map();
export const keepId = source => `${source.isPreview ? "preview:" : ""}${source.sourceId}`;

// Shared by every light, and freed when none has been worked out for a while: the field, the ground, and S twice over.
let bench = null, idle = null;
const meshes = {};

function freeBench() {
  idle?.cancel();
  idle = null;
  if (!bench) return;
  bench.field?.destroy(true);
  for (const rt of [bench.near, bench.far, ...bench.grounds.values()]) dropTarget(rt);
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

// Corners for every tile; a mesh draws as many as it is asked to.
function tileQuads() {
  const pos = [], tile = [], index = [];
  for (let i = 0; i < MOST_TILES; i++) {
    pos.push(0, 0, 1, 0, 1, 1, 0, 1);
    tile.push(i, i, i, i);
    index.push(...[0, 1, 2, 0, 2, 3].map(n => 4 * i + n));
  }
  return new PIXI.Geometry().addAttribute("aPos", new Float32Array(pos), 2).addAttribute("aTile", new Float32Array(tile), 1).addIndex(new Uint16Array(index));
}

const quadOf = () => new PIXI.Geometry().addAttribute("aPos", new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2).addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));

function meshOf(name, { vert, frag }, uniforms, blend = null, geometry = quadOf) {
  if (meshes[name]) return meshes[name];
  const mesh = makeMesh(geometry(), PIXI.Shader.from(vert, frag, { uSize: new Float32Array(2), ...uniforms }), blend ?? PIXI.BLEND_MODES.NORMAL);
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

const floatTarget = (renderer, rt, { cols, rows }, type = floatType(renderer)) => sizedTarget(rt, cols, rows, { type, scaleMode: PIXI.SCALE_MODES.LINEAR });

// How a light's slices are laid out: { cell, cols, rows (of a tile), passes, across, down, tiles, type }. A narrow disc's
// few slices are worked out a pair at a time, as finely as the ground. A wide one has many, and its shadows are blurred: all
// at once, on cells twice as wide or more, in half floats. Each point still compares its own fine height with S, so cliffs
// stay sharp.
const FINE_SLICES = 8, SHEET_TEXELS = 3.2e6;
function layoutOf(renderer, area, slices) {
  const passes = Math.ceil(area.passes / 2);
  if (slices.length <= FINE_SLICES) return { ...area, passes, across: 1, down: 1, tiles: 1, type: floatType(renderer) };
  const tiles = slices.length / 2, across = Math.ceil(Math.sqrt(tiles)), down = Math.ceil(tiles / across);
  const wider = Math.max(2, Math.sqrt(area.cols * area.rows * tiles / SHEET_TEXELS));
  return {
    cell: area.cell * wider, cols: Math.ceil(area.cols / wider), rows: Math.ceil(area.rows / wider),
    passes: Math.max(1, Math.ceil((area.passes - Math.log2(wider)) / 2)), across, down, tiles, type: PIXI.TYPES.HALF_FLOAT
  };
}

function benchFor(renderer, area, layout) {
  const sheet = { cols: layout.cols * layout.across, rows: layout.rows * layout.down };
  for (const name of ["near", "far"]) bench[name] = floatTarget(renderer, bench[name], sheet, layout.type);
}

function fieldTexture(field) {
  if (bench.of === field) return bench.field;
  bench.field?.destroy(true);
  bench.of = field;
  return bench.field = PIXI.Texture.fromBuffer(field.h, field.cols, field.rows, {
    format: PIXI.FORMATS.RED, type: PIXI.TYPES.FLOAT, scaleMode: PIXI.SCALE_MODES.NEAREST, mipmap: PIXI.MIPMAP_MODES.OFF, alphaMode: PIXI.ALPHA_MODES.NPM
  });
}

// Kept while lights turn and move over the same ground: one for far lights, one for lamps.
const MOST_GROUNDS = 2;
function groundFor(renderer, field, area, k) {
  const key = [fieldId(field), area.x0, area.y0, area.cell, area.cols, area.rows, k].join("|");
  bench ??= { grounds: new Map() };
  if (bench.grounds.has(key)) return bench.grounds.get(key);
  if (bench.grounds.size >= MOST_GROUNDS) {
    const [oldest, rt] = bench.grounds.entries().next().value;
    dropTarget(rt);
    bench.grounds.delete(oldest);
  }
  let ground = floatTarget(renderer, null, area);
  const mesh = meshOf("ground", GROUND, { uField: texture(), uFieldAt: vec(0, 0, 1), uFieldSize: vec(1, 1), uFloor: 0, uScale: 1 });
  pass(renderer, mesh, ground, {
    uField: fieldTexture(field), uFieldAt: vec((field.x0 - area.x0) / field.cell, (field.y0 - area.y0) / field.cell, area.cell / field.cell),
    uFieldSize: vec(field.cols, field.rows), uFloor: field.floor, uScale: k
  });
  const smooth = meshOf("smooth", SMOOTH, { uGround: texture(), uApart: 1, uStep: 1 });
  let spare = floatTarget(renderer, null, area);
  for (let apart = 1; apart <= SMOOTH_CELLS; apart *= 2) {
    pass(renderer, smooth, spare, { uGround: ground, uApart: apart, uStep: SMOOTH_STEP * field.tolerance * k });
    [ground, spare] = [spare, ground];
  }
  const round = meshOf("round", ROUND, { uGround: texture() });
  pass(renderer, round, spare, { uGround: ground });
  [ground, spare] = [spare, ground];
  dropTarget(spare);
  bench.grounds.set(key, ground);
  return ground;
}

const many = size => new Float32Array(MOST_TILES * size);
const tiled = (...uniforms) => Object.assign({ uTiles: vec(1, 1), uStepUv: many(4), uDrop: many(4) }, ...uniforms);

// S for some of the slices, two to a tile, in bench.near.
function spread(renderer, ground, toLight, area, layout, slices) {
  const { cell, passes } = layout, angle = Math.atan2(toLight[1], toLight[0]), across = cell / (area.cols * area.cell), down = cell / (area.rows * area.cell);
  const uStepUv = many(4), uDrop = many(4);
  slices.forEach(({ turn, low, high }, i) => {
    uStepUv.set([Math.cos(angle + turn) * across, Math.sin(angle + turn) * down], 2 * i);
    uDrop.set([low * cell, high * cell], 2 * i);
  });
  const each = { uTiles: vec(layout.across, layout.down), uStepUv, uDrop };
  const first = meshOf("first", FIRST, tiled({ uGround: texture() }), null, tileQuads);
  const reach = meshOf("reach", REACH, tiled({ uS: texture(), uInset: vec(0, 0), uReach: 1 }), null, tileQuads);
  first.size = reach.size = 6 * layout.tiles;
  pass(renderer, first, bench.near, { uGround: ground, ...each });
  for (let i = 0; i < passes; i++) {
    pass(renderer, reach, bench.far, { uS: bench.near, uReach: 4 ** i, uInset: insetOf(layout), ...each });
    [bench.near, bench.far] = [bench.far, bench.near];
  }
}

const insetOf = ({ cols, rows }) => vec(0.5 / cols, 0.5 / rows);

function farShade(renderer, terrain, old) {
  const { field, toLight, altitude, size } = terrain, k = pxPerUnit();
  const slices = discSlices(altitude, size, terrain.slices);
  const area = shadowArea(field, (field.max - lowOf(field)) * k, toLight, slices, terrain.scene, terrain.cells, MAX_SIDE);
  const layout = layoutOf(renderer, area, slices), rise = Math.tan(altitude * Math.PI / 180) * area.cell;
  const ground = groundFor(renderer, field, area, k);
  benchFor(renderer, area, layout);
  const shade = sizedTarget(old, area.cols, area.rows, { type: PIXI.TYPES.HALF_FLOAT, scaleMode: PIXI.SCALE_MODES.LINEAR });
  shade.baseTexture.clearColor = [0, 0, 0, 0];
  const gather = meshOf("gather", GATHER, {
    uGround: texture(), uS: texture(), uTiles: vec(1, 1), uInset: vec(0, 0), uCount: 1, uWeight: many(2),
    uGive: 0, uSlope: 0, uCellUv: vec(0, 0), uLight: vec(0, 0, 1), uSpan: 1
  }, PIXI.BLEND_MODES.ADD);
  for (let i = 0; i < slices.length; i += 2 * layout.tiles) {
    const some = slices.slice(i, i + 2 * layout.tiles), uWeight = many(2);
    uWeight.set(some.map(({ weight }) => weight));
    spread(renderer, ground, toLight, area, layout, some);
    pass(renderer, gather, shade, {
      uGround: ground, uS: bench.near, uTiles: vec(layout.across, layout.down), uInset: insetOf(layout), uCount: layout.tiles, uWeight,
      uGive: GIVE * field.tolerance * k, uSlope: i ? 0 : 1, uCellUv: vec(1 / area.cols, 1 / area.rows), uLight: vec(...toLight, rise),
      uSpan: SLOPE_CELLS
    }, i === 0);
  }
  return { key: terrain.key, shade, area: vec(area.x0, area.y0, area.cols * area.cell, area.rows * area.cell) };
}

// Cells of floor round the ground, which stand for all that lies past it.
const RIM = 10;
function lampShade(renderer, { key, field, lamp, rect, cells, slices }, old) {
  const k = pxPerUnit(), { cell } = field, [x, y, w, h] = rect;
  const area = { x0: field.x0 - RIM * cell, y0: field.y0 - RIM * cell, cell, cols: field.cols + 2 * RIM, rows: field.rows + 2 * RIM };
  const ground = groundFor(renderer, field, area, k), texel = Math.max(cell, Math.max(w, h) / (0.75 * Math.sqrt(cells)));
  const shade = sizedTarget(old, Math.max(1, Math.ceil(w / texel)), Math.max(1, Math.ceil(h / texel)), { scaleMode: PIXI.SCALE_MODES.LINEAR });
  const mesh = meshOf("lamp", LAMP, {
    uGround: texture(), uRect: vec(0, 0, 1, 1), uGroundRect: vec(0, 0, 1, 1), uLamp: vec(0, 0, 0, 0), uCell: 1, uCellUv: vec(0, 0), uGive: 0, uSpan: 1, uSpots: 1, uMost: 1
  });
  pass(renderer, mesh, shade, {
    uGround: ground, uRect: vec(...rect), uGroundRect: vec(area.x0, area.y0, area.cols * cell, area.rows * cell), uLamp: vec(...lamp),
    uCell: cell, uCellUv: vec(1 / area.cols, 1 / area.rows), uGive: GIVE * field.tolerance * k, uSpan: SLOPE_CELLS,
    uSpots: Math.max(2, Math.round(slices / 8)), uMost: 4 * slices
  }, true);
  return { key, shade, area: vec(x, y, w, h) };
}

function shadeFor(renderer, source, terrain) {
  const id = keepId(source), was = kept.get(id);
  if (was?.key === terrain.key && !was.shade.destroyed) return was;
  dropGone();
  const made = (terrain.lamp ? lampShade : farShade)(renderer, terrain, was?.shade);
  kept.set(id, made);
  idle?.cancel();
  idle = later("softShadows.terrainIdle", IDLE_MS, freeBench);
  return made;
}

// Over a finished mask.
export function drawTerrain(renderer, target, { terrain, rect }, source) {
  if (!halfFloatTargets(renderer)) return;
  const made = shadeFor(renderer, source, terrain);
  // Only red: a limited wall's share, in green, is counted on its own.
  const { gl } = renderer;
  gl.colorMask(true, false, false, false);
  try { paintShade(renderer, target, made, rect); }
  finally { gl.colorMask(true, true, true, true); }
}

// A light's shade as its mask last drew it: { key, shade, area }, or null.
export function shadeOn(source) {
  const st = source?.[KEY], made = st?.on && st.terrainKey ? kept.get(keepId(source)) : null;
  return made?.key === st?.terrainKey && !made?.shade.destroyed ? made ?? null : null;
}

// Its red into a target that shows `rect` of the scene.
export function paintShade(renderer, target, { shade, area }, rect, clear = false) {
  const mesh = meshOf("shade", SHADE, { uShade: texture(), uRect: vec(0, 0, 1, 1), uArea: vec(0, 0, 1, 1), uCellUv: vec(0, 0) }, PIXI.BLEND_MODES.NORMAL);
  pass(renderer, mesh, target, { uShade: shade, uRect: rect, uArea: area, uCellUv: vec(1 / shade.width, 1 / shade.height) }, clear);
}
