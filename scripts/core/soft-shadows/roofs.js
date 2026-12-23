// Roofs: level surfaces that stop a light over the floor. A surface is { key, z, rings }: z its elevation in px, rings
// flat polygons where every second one inwards is a hole. A building's walls end at its roof, so light that comes in
// through a hole meets walls no taller than the roof, and a closed room under one is not sealed off.

import { pointInPolygon } from "../polygon.js";
import { edgeReach, heightOver, holeReach, onFloor, onRoof, ROOF_EDGE_FRAG, roofCover, roofView } from "./roof-edge.js";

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

const signedArea = ring => {
  let sum = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) sum += ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
  return sum;
};

const edgesKept = new WeakMap();
// A surface's outlines as [ax, ay, bx, by], its solid part on the side where cross(b - a, p - a) > 0.
function edgesOf(surface) {
  let edges = edgesKept.get(surface);
  if (edges) return edges;
  edges = [];
  const add = (ring, solidInside) => {
    const forward = signedArea(ring) > 0 === solidInside;
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) edges.push(forward ? [ring[j], ring[j + 1], ring[i], ring[i + 1]] : [ring[i], ring[i + 1], ring[j], ring[j + 1]]);
  };
  for (const { outer, holes } of solidPieces(surface.rings)) { add(outer, true); for (const hole of holes) add(hole, false); }
  edgesKept.set(surface, edges);
  return edges;
}

// What the surfaces do to the light that reaches (x, y) at elevation z (px; the floor when left out): `cover`, the
// share of the bulb they hide, and `cap`, the elevation of the highest roof the light comes in through or the point
// stands on; -Infinity with none, or with the whole bulb hidden.
export function roofOver(surfaces, light, x, y, z = light.floor) {
  let cover = 0, cap = -Infinity;
  for (const s of surfaces) {
    if (s.z <= z) { if (ringsAround(s.rings, x, y) % 2) cap = Math.max(cap, s.z); continue; }
    const view = roofView(light, s.z, z), [px, py] = onRoof(x, y, view), n = ringsAround(s.rings, px, py);
    cover += roofCover(edgesOf(s), view.rho, px, py, n % 2 === 1);
    if (cover >= 1 - 1e-9) return { cover: 1, cap: -Infinity };
    if ((n && n % 2 === 0) || s.reach?.some(hole => pointInPolygon(hole, px, py))) cap = Math.max(cap, s.z);
  }
  return { cover, cap };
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

// The walls that can shade what comes in through a roof at elevation `cap`: those below, cut off at it, and those that
// start at it or above, such as an upper floor's. With both faces the same, each casts on either side.
function wallsBy(segments, box, cap, floor) {
  const out = [];
  for (const s of segments) {
    if (Math.min(s.botA, s.botB) >= cap) out.push({ ...s, left: 0, right: 0 });
    else if (meets(s, box) && Math.max(s.topA, s.topB) > floor) out.push({ ...s, topA: Math.min(s.topA, cap), topB: Math.min(s.topB, cap), left: 0, right: 0 });
  }
  return out;
}

// Where the surfaces fall on the light's floor: `solids`, each roof's shadow as { pieces, edges, view }, and lowest first
// `openings`, each roof with holes as { cap, patches (its holes on the floor, out to where their light ends), walls,
// lightZ (the height the light counts as having there) }.
// `surfaces` are those given with each hole's `reach`, for roofOver. Clipper: ClipperLib; without it the light ends at the hole's rim.
export function castRoofs(surfaces, light, segments, Clipper) {
  const solids = [], openings = [], reaching = [];
  for (const s of [...surfaces].sort((a, b) => a.z - b.z)) {
    const view = roofView(light, s.z), fall = ring => onFloor(ring, view);
    const pieces = solidPieces(s.rings), holes = pieces.flatMap(p => p.holes);
    const reach = pieces.flatMap(p => p.holes.flatMap(h => holeReach(h, p.outer, view.rho, Clipper)));
    reaching.push({ ...s, reach });
    solids.push({ pieces: pieces.map(({ outer, holes }) => ({ outer: fall(outer), holes: holes.map(fall) })), edges: edgesOf(s), view });
    if (!holes.length) continue;
    const patches = reach.map(fall);
    openings.push({ cap: s.z, lightZ: heightOver(light, s.z), patches, walls: wallsBy(segments, boxOf([...holes, ...patches]), s.z, light.floor) });
  }
  return { surfaces: reaching, solids, openings };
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

// The floor each edge's soft shadow reaches, as one triangle list that carries its edge at every corner.
export function edgesMesh(edges, view) {
  const flat = [], own = [], index = [];
  for (const edge of edges) {
    const at = flat.length / 2, hull = edgeReach(edge, view);
    for (const p of hull) { flat.push(...p); own.push(...edge); }
    for (let i = 2; i < hull.length; i++) index.push(at, at + i - 1, at + i);
  }
  return { aPos: new Float32Array(flat), aEdge: new Float32Array(own), index: new Uint32Array(index) };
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

// A roof's hard shadow, which its edges soften.
export const ROOF_FILL = { vert: ROOF_VERT, frag: `
precision mediump float;
void main() { gl_FragColor = vec4(1.0, 0.0, 0.0, 0.0); }` };

export const ROOF_EDGE = {
  vert: ROOF_VERT.replace("attribute vec2 aPos;", "attribute vec2 aPos;\nattribute vec4 aEdge;\nvarying vec2 vPos;\nvarying vec4 vEdge;").replace("void main() {", "void main() {\n  vPos = aPos;\n  vEdge = aEdge;"),
  frag: ROOF_EDGE_FRAG
};

// Hard shadow and edges together, as full occlusion.
export const ROOF_SUM = { vert: ROOF_VERT, frag: `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uFill;
uniform sampler2D uEdges;
void main() {
  vec4 e = texture2D(uEdges, vUv);
  gl_FragColor = vec4(clamp(texture2D(uFill, vUv).r + e.g - e.b, 0.0, 1.0), 0.0, 0.0, 0.0);
}` };

// A patch of light under a hole takes the shadows of the walls below that roof alone, in place of what the mask held.
export const ROOF_PATCH = { vert: ROOF_VERT, frag: `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uWalls;
void main() { gl_FragColor = vec4(texture2D(uWalls, vUv).rg, 0.0, 0.0); }` };
