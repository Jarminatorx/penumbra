// Roofs: level surfaces that stop a far light over the floor. A surface is { key, z, rings }: z its elevation in px, rings
// flat polygons where every second one inwards is a hole. A building's walls end at its roof, so light that comes in
// through a hole meets walls no taller than the roof, and a closed room under one is not sealed off.

import { pointInPolygon } from "../polygon.js";

// How far (px, along the floor towards the light) a ray runs for each px it rises.
export const runPerRise = ({ dir, z, floor }) => dir[2] / Math.max(1e-6, z - floor);

const shifted = (ring, dx, dy) => ring.map((v, i) => v + (i % 2 ? dy : dx));

const ringsAround = (rings, x, y) => rings.reduce((n, ring) => n + (pointInPolygon(ring, x, y) ? 1 : 0), 0);

// Rings may touch at a corner, so the middles of a ring's sides decide whether it lies in another.
function liesIn(ring, outer) {
  let inside = 0;
  const n = ring.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (pointInPolygon(outer, (ring[2 * i] + ring[2 * j]) / 2, (ring[2 * i + 1] + ring[2 * j + 1]) / 2)) inside++;
  }
  return inside > n / 2;
}

// Rings as solid pieces: [{ outer, holes }]. An island in a hole is a piece of its own.
export function solidPieces(rings) {
  const around = rings.map((ring, i) => rings.filter((other, j) => j !== i && liesIn(ring, other)));
  return rings.flatMap((outer, i) => {
    if (around[i].length % 2) return [];
    return [{ outer, holes: rings.filter((ring, j) => around[j].length === around[i].length + 1 && around[j].includes(outer)) }];
  });
}

// What the surfaces do to the light that reaches (x, y) at elevation z (px; the floor when left out): `dark` under a
// solid part, else `cap`, the elevation of the highest roof the ray comes in through or the point stands on; -Infinity
// with none.
export function roofOver(surfaces, light, x, y, z = light.floor) {
  const run = runPerRise(light);
  let cap = -Infinity;
  for (const s of surfaces) {
    const t = Math.max(0, s.z - z) * run, n = ringsAround(s.rings, x + light.dir[0] * t, y + light.dir[1] * t);
    if (!n) continue;
    if (s.z <= z) { if (n % 2) cap = Math.max(cap, s.z); continue; }
    if (n % 2) return { dark: true, cap: -Infinity };
    cap = Math.max(cap, s.z);
  }
  return { dark: false, cap };
}

function boxOf(rings) {
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const ring of rings) for (let i = 0; i < ring.length; i += 2) {
    box.x0 = Math.min(box.x0, ring[i]); box.x1 = Math.max(box.x1, ring[i]);
    box.y0 = Math.min(box.y0, ring[i + 1]); box.y1 = Math.max(box.y1, ring[i + 1]);
  }
  return box;
}

const meets = (s, b) => Math.max(s.ax, s.bx) >= b.x0 && Math.min(s.ax, s.bx) <= b.x1 && Math.max(s.ay, s.by) >= b.y0 && Math.min(s.ay, s.by) <= b.y1;

// The walls that can shade what comes in through a roof at elevation `cap`, cut off at it. With both faces the same,
// each casts on either side.
function wallsUnder(segments, box, cap, floor) {
  return segments.filter(s => meets(s, box) && Math.max(s.topA, s.topB) > floor && Math.min(s.botA, s.botB) < cap)
    .map(s => ({ ...s, topA: Math.min(s.topA, cap), topB: Math.min(s.topB, cap), left: 0, right: 0 }));
}

// Where the surfaces fall on the light's floor: `solids`, pieces in shadow, and lowest first `openings`, each roof with
// holes as { cap, patches (the holes on the floor), walls }.
export function castRoofs(surfaces, light, segments) {
  const run = runPerRise(light), solids = [], openings = [];
  for (const s of [...surfaces].sort((a, b) => a.z - b.z)) {
    const back = (s.z - light.floor) * run, dx = -light.dir[0] * back, dy = -light.dir[1] * back;
    const pieces = solidPieces(s.rings), holes = pieces.flatMap(p => p.holes);
    for (const { outer, holes } of pieces) solids.push({ outer: shifted(outer, dx, dy), holes: holes.map(h => shifted(h, dx, dy)) });
    if (!holes.length) continue;
    const patches = holes.map(h => shifted(h, dx, dy));
    openings.push({ cap: s.z, patches, walls: wallsUnder(segments, boxOf([...holes, ...patches]), s.z, light.floor) });
  }
  return { solids, openings };
}

// Pieces as one triangle list. triangulate: e.g. PIXI.utils.earcut.
export function piecesMesh(pieces, triangulate) {
  const flat = [], index = [];
  for (const { outer, holes } of pieces) {
    const at = flat.length / 2, points = [...outer], starts = [];
    for (const hole of holes) { starts.push(points.length / 2); points.push(...hole); }
    for (const i of triangulate(points, starts.length ? starts : null)) index.push(at + i);
    flat.push(...points);
  }
  return { aPos: new Float32Array(flat), index: new Uint32Array(index) };
}

// Everything of the surfaces that a light's shadows depend on.
export function surfaceKey(surfaces) {
  return surfaces.map(s => {
    let h = 0;
    for (const ring of s.rings) { h = (h * 31 + ring.length) | 0; for (const v of ring) h = (h * 31 + Math.round(v * 4)) | 0; }
    return `${s.key}@${s.z}#${s.rings.length}:${h}`;
  }).join(";");
}

const ROOF_VERT = `
precision highp float;
attribute vec2 aPos;
uniform mat3 projectionMatrix;
uniform vec4 uRect;   // the mask's rect in world px
uniform vec2 uSize;   // the mask's size in texels
varying vec2 vUv;
void main() {
  vUv = (aPos - uRect.xy) / uRect.zw;
  gl_Position = vec4((projectionMatrix * vec3(vUv * uSize, 1.0)).xy, 0.0, 1.0);
}`;

export const SOLID_ROOF = { vert: ROOF_VERT, frag: `
precision mediump float;
void main() { gl_FragColor = vec4(1.0, 0.0, 0.0, 0.0); }` };

// A patch of light under a hole takes the shadows of the walls below that roof alone, in place of what the mask held.
export const ROOF_PATCH = { vert: ROOF_VERT, frag: `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uWalls;
void main() { gl_FragColor = vec4(texture2D(uWalls, vUv).rg, 0.0, 0.0); }` };
