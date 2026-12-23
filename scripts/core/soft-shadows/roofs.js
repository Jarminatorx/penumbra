// Roofs: level surfaces that stop a light over the floor. A surface is { key, z, rings }: z its elevation in px, rings
// flat polygons where every second one inwards is a hole. A building's walls end at its roof, so light that comes in
// through a hole meets walls no taller than the roof, and a closed room under one is not sealed off.

import { fromPath, pointInPolygon, polygonArea, segDistance, toPath } from "../polygon.js";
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
// share of the bulb they hide, `clear`, the share left when each hides its part of what the others leave, and
// `cap`, the elevation of the highest roof the light comes in through or the point stands on; -Infinity with none, or
// with the whole bulb hidden.
export function roofOver(surfaces, light, x, y, z = light.floor) {
  let cover = 0, clear = 1, cap = -Infinity;
  for (const s of surfaces) {
    if (s.z <= z) { if (ringsAround(s.rings, x, y) % 2) cap = Math.max(cap, s.z); continue; }
    const view = roofView(light, s.z, z), [px, py] = onRoof(x, y, view), n = ringsAround(s.rings, px, py);
    const hidden = roofCover(edgesOf(s), view.rho, px, py, n % 2 === 1);
    if (hidden >= 1 - 1e-9) return { cover: 1, clear: 0, cap: -Infinity };
    cover += hidden;
    clear *= 1 - hidden;
    if ((n && n % 2 === 0) || s.reach?.some(hole => pointInPolygon(hole, px, py))) cap = Math.max(cap, s.z);
  }
  return { cover: Math.min(1, cover), clear, cap };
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

// Nearer a hole's rim than this (px), all along, a wall stands on it.
const ON_RIM = 2;
// How a wall under a roof takes part in the light through its holes: "apart", or for one on a hole's rim "adds" when the
// hole lies towards the light (it hides just what the roof beyond it lets by, so their shares add up) and "none" when
// the hole lies beyond it (what comes in has passed over the wall).
function partOf({ ax, ay, bx, by }, holes, light) {
  for (const ring of holes) for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const x0 = ring[j], y0 = ring[j + 1], x1 = ring[i], y1 = ring[i + 1];
    if (segDistance(ax, ay, x0, y0, x1, y1) >= ON_RIM || segDistance(bx, by, x0, y0, x1, y1) >= ON_RIM) continue;
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, len = Math.hypot(x1 - x0, y1 - y0), nx = (y0 - y1) / len, ny = (x1 - x0) / len;
    const lit = (light.dir ? light.dir[0] : light.x - mx) * nx + (light.dir ? light.dir[1] : light.y - my) * ny > 0;
    return pointInPolygon(ring, mx + nx, my + ny) === lit ? "adds" : "none";
  }
  return "apart";
}

// Less floor than this (px²) between regions is a crack from rounding.
const CRACK = 4;

// Regions at one height are one roof: two that share an edge, or a lid laid over a hole, leave no seam between them.
function joined(surfaces, Clipper) {
  const levels = Map.groupBy(surfaces, s => s.z);
  if (!Clipper || levels.size === surfaces.length) return [...surfaces];
  const { ctUnion } = Clipper.ClipType, { ptSubject, ptClip } = Clipper.PolyType, { pftEvenOdd } = Clipper.PolyFillType;
  return [...levels.values()].map(group => {
    if (group.length === 1) return group[0];
    const paths = group.reduce((sofar, { rings }) => {
      const c = new Clipper.Clipper(), out = new Clipper.Paths();
      if (sofar.length) c.AddPaths(sofar, ptSubject, true);
      c.AddPaths(rings.map(toPath), sofar.length ? ptClip : ptSubject, true);
      c.Execute(ctUnion, out, pftEvenOdd, pftEvenOdd);
      return out;
    }, []);
    return { ...group[0], rings: paths.map(fromPath).filter(ring => ring.length >= 6 && polygonArea(ring) >= CRACK) };
  }).filter(s => s.rings.length);
}

// Where the surfaces fall on the light's floor: `solids`, each roof's shadow as { pieces, edges, view }, and lowest first
// `openings`, each roof with holes as { cap, holes, patches (they on the floor, out to where their light ends),
// walls, lightZ (the height the light counts as having there) }.
// `surfaces` are those given with each hole's `reach`, for roofOver. Clipper: ClipperLib; without it the light ends at the hole's rim.
export function castRoofs(surfaces, light, segments, Clipper) {
  const solids = [], openings = [], reaching = [];
  for (const s of joined(surfaces, Clipper).sort((a, b) => a.z - b.z)) {
    const view = roofView(light, s.z), fall = ring => onFloor(ring, view);
    const pieces = solidPieces(s.rings), holes = pieces.flatMap(p => p.holes);
    const reach = pieces.flatMap(p => p.holes.flatMap(h => holeReach(h, p.outer, view.rho, Clipper)));
    reaching.push({ ...s, reach });
    solids.push({ pieces: pieces.map(({ outer, holes }) => ({ outer: fall(outer), holes: holes.map(fall) })), edges: edgesOf(s), view });
    if (!holes.length) continue;
    const patches = reach.map(fall);
    openings.push({ cap: s.z, lightZ: heightOver(light, s.z), holes, patches, walls: wallsBy(segments, boxOf([...holes, ...patches]), s.z, light.floor)
      .map(w => ({ ...w, part: w.topA <= s.z ? partOf(w, holes, light) : "apart" })).filter(w => w.part !== "none") });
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

// Marks the patches of light beside a hard shadow, for ROOF_SUM.
export const PATCH_MARK = { vert: ROOF_VERT, frag: `
precision mediump float;
void main() { gl_FragColor = vec4(0.0, 1.0, 0.0, 0.0); }` };

export const ROOF_EDGE = {
  vert: ROOF_VERT.replace("attribute vec2 aPos;", "attribute vec2 aPos;\nattribute vec4 aEdge;\nvarying vec2 vPos;\nvarying vec4 vEdge;").replace("void main() {", "void main() {\n  vPos = aPos;\n  vEdge = aEdge;"),
  frag: ROOF_EDGE_FRAG
};

// Hard shadow and edges together, as full occlusion. Alpha is how much of it the walls' shadow gives way to: none
// outside the patches, where a wall's fade ends as the roof's begins and the two add up; all of it in them, where a wall
// and the hole's rim hide the bulb each in its own way, and adding would darken the corner between them.
export const ROOF_SUM = { vert: ROOF_VERT, frag: `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uFill;
uniform sampler2D uEdges;
void main() {
  vec4 e = texture2D(uEdges, vUv);
  vec4 fill = texture2D(uFill, vUv);
  float hidden = clamp(fill.r + e.g - e.b, 0.0, 1.0);
  gl_FragColor = vec4(hidden, 0.0, 0.0, fill.g > 0.5 ? hidden : 0.0);
}` };

// A patch of light under a hole takes the shadows of the walls below that roof alone, in place of what the mask held.
export const ROOF_PATCH = { vert: ROOF_VERT, frag: `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uWalls;
void main() { gl_FragColor = vec4(texture2D(uWalls, vUv).rg, 0.0, 0.0); }` };
