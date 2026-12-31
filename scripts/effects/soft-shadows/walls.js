import { segDistance } from "../../core/polygon.js";
import { spanCover } from "../../core/span-cover.js";
import { buildBuffers, FILL_FRAG, FILL_VERT, MAX_CONTAINING, WEDGE_FRAG, WEDGE_VERT } from "../../core/soft-shadows/mask-meshes.js";
import { FINITE_STEPS } from "../../core/soft-shadows/geometry.js";
import { buildWallGraph, splitAtCrossings } from "../../core/soft-shadows/wall-graph.js";
import { spanOnGround } from "../../core/terrain/wall-spans.js";
import { gridSize, pxPerUnit } from "../../host/scene/canvas.js";
import { fieldId, groundAt, groundOf } from "../../host/scene/terrain.js";
import { edgeBounds } from "../../host/walls/heights.js";
import { isDynamicEdge } from "../../host/walls/edge-clock.js";
import { occluders, isSceneBound } from "../../host/walls/occluders.js";
import { KEY, log, perf } from "./state.js";

// Foundry decides which walls block a light, so the edges come from its own sweep; lights that see the same walls share one cache.

// Keyed by signature, most recently used last.
export const wallCaches = new Map();
const MAX_CACHES = 24;

// A light with no height counts every wall whole and stops at light-only edges standing on its floor.
function heightRules(heights, keep) {
  const on = heights?.z != null;
  return { floor: heights?.floor ?? 0, lightEdges: on ? "all" : "standing", heights: on, cover: on ? { z: heights.z, keep } : null };
}

// Over a heightmap, each wall's shadow lands on the ground behind it. { key, spanOf }, or null on level ground and for a
// light with no height; key names all that spans depend on beside the walls. spec gives the light's place.
const BESIDE_SQUARES = 0.25;
export function groundRules(level, heights, { x, y }) {
  const field = heights?.z != null ? groundOf(level) : null;
  if (!field) return null;
  const light = { x, y, z: heights.z, floor: heights.floor }, how = { beside: BESIDE_SQUARES * gridSize(), slack: field.tolerance };
  const ground = (px, py) => groundAt(field, px, py);
  return { key: `${fieldId(field)},${Math.round(x)},${Math.round(y)}`, spanOf: w => spanOnGround(w, light, ground, how) };
}

// With ground rules, which walls count is for spanOf to say: any below the bulb may stand on lower ground.
const anyBelow = z => ({ floor: -Infinity, cover: { z, keep: "any" } });

// The edges that shadow this light and their origin: Foundry's sweep, plus walls that only partly block it.
// Wall Profile drops walls outside the source's elevation from Foundry's sweep, yet they still cast a finite shadow on the floor.
export function lightEdges(source, heights, spec) {
  const polyEdges = (source[KEY]?.hardShape ?? source.shape)?.edges;
  const level = source.level?.edges ?? canvas.edges;
  let from = "none", edges = [];
  if (polyEdges && typeof polyEdges.values === "function") { from = "polygon"; edges = [...polyEdges.values()]; }
  else if (level?.values) { from = "level"; edges = [...level.values()]; }
  if (from !== "polygon" || !level?.values) return { from, edges, low: 0 };
  const on = heights?.z != null;
  const candidates = [...level.values()].filter(e => e?.a && e?.b);
  const rules = {
    level: source.level, floor: heights?.floor ?? 0, senses: "any",
    lightEdges: on ? "all" : "standing", within: { x: spec.x, y: spec.y, range: spec.range }
  };
  const add = (pool, more) => {
    const found = occluders(pool, { ...rules, ...more }).map(w => w.edge);
    edges.push(...found);
    return found.length;
  };
  let low = 0;
  if (on) {
    const key = e => e.id ?? `${e.a.x},${e.a.y},${e.b.x},${e.b.y}`;
    const have = new Set(edges.map(key));
    const missed = candidates.filter(e => !have.has(key(e)));
    // Foundry sweeps from the elevation in the light's window, which counts from the ground: it may miss any wall there.
    low += add(missed, groundOf(source.level) ? { bounds: "inner", ...anyBelow(heights.z) } : { bounds: "inner", cover: { z: heights.z, keep: "partial" } });
  }
  // Foundry's sweep leaves out walls exactly in line with the light; the bulb has width, so they still cast a soft shadow.
  const swept = new Set(edges), sweptIds = new Set(edges.map(e => e.id).filter(id => id != null));
  const unswept = e => !swept.has(e) && !(e.id != null && sweptIds.has(e.id));
  add(candidates.filter(e => unswept(e) && inLineWith(e, spec.x, spec.y)), { heights: false });
  // Light-only edges with their own heights stay out of Foundry's sweeps; a raised one lets a heightless light through underneath.
  const have = new Set(edges);
  low += add(candidates.filter(e => !have.has(e)), { heights: false, lightEdgesOnly: true });
  return { from, edges, low };
}

// Whether a point lies on the edge's line beyond its ends: the edge seen exactly edge-on.
export function inLineWith(e, x, y, tol = 0.5) {
  const ex = e.b.x - e.a.x, ey = e.b.y - e.a.y, L = Math.hypot(ex, ey);
  if (!(L > 0)) return false;
  if (Math.abs(ex * (y - e.a.y) - ey * (x - e.a.x)) / L > tol) return false;
  const t = (ex * (x - e.a.x) + ey * (y - e.a.y)) / (L * L);
  return t < 0 || t > 1;
}

// Edges become graph segments: weight 1 full, 0.5 limited; tops and bottoms in px give finite shadows.
// Level edges take a rougher filter: proximity walls block, distance walls pass.
export function edgesToSegments(edges, from, heights, skipBounds = false, level, ground = null) {
  const k = pxPerUnit(), on = heights?.z != null, swept = from === "polygon";
  const walls = occluders(edges, {
    level, chosenBy: swept ? "sweep" : "level", senses: swept ? "any" : "light",
    bounds: skipBounds ? "none" : "inner", ...heightRules(heights, "any"), ...(ground ? anyBelow(heights.z) : {})
  });
  if (ground) return walls.flatMap(w => {
    const span = ground.spanOf(w);
    if (!span) return [];
    for (const end in span) span[end] *= k;
    return [{ ax: w.ax, ay: w.ay, bx: w.bx, by: w.by, weight: w.limited ? 0.5 : 1, oneWay: w.oneWay, ...span }];
  });
  return walls.map(w => {
    const partial = on && spanCover(w, heights.floor, heights.z) === "partial";
    const top = partial && w.top < heights.z ? w.top * k : Infinity;          // the bulb is above it: finite shadow
    const bottom = partial && w.bottom > heights.floor ? w.bottom * k : -Infinity; // hanging: light passes under it
    return { ax: w.ax, ay: w.ay, bx: w.bx, by: w.by, weight: w.limited ? 0.5 : 1, oneWay: w.oneWay, topA: top, topB: top, botA: bottom, botB: bottom };
  });
}

// For diagnose(): walls in range, their bounds and their use.
export function wallReport(source, edges, heights, spec) {
  const x = spec.x, y = spec.y, r = spec.range;
  const used = new Set(edges);
  const out = [];
  for (const e of (source.level?.edges ?? canvas.edges)?.values?.() ?? []) {
    if (!e?.a || !e?.b || isSceneBound(e)) continue;
    if (segDistance(x, y, e.a.x, e.a.y, e.b.x, e.b.y) >= r) continue;
    const b = edgeBounds(e, source.level);
    const inUse = used.has(e) || [...used].some(u => u.id != null && u.id === e.id);
    const kind = !inUse ? "unused" : heights.z == null ? "full (light height off)"
      : b.bottom >= heights.z ? "above light" : (b.top < heights.z ? "finite top" : "full top") + (b.bottom > heights.floor ? ", hanging" : "");
    const show = v => (Number.isFinite(v) ? v : String(v));
    out.push({ id: e.id, bounds: b.from, bottom: show(b.bottom), top: show(b.top), kind });
    if (out.length >= 40) break;
  }
  return out;
}

// Order-dependent: Foundry hands edges in a stable order.
export function edgeKey(edges) {
  let out = "";
  for (const e of edges) out += `${e.id ?? ""}:${e.a.x},${e.a.y},${e.b.x},${e.b.y},${e.light ?? ""},${e.direction ?? ""};`;
  return out;
}

const number = new Float64Array(1), words = new Uint32Array(number.buffer);

// Mixes every bit of one number into a running 32-bit hash.
function mix(h, value, by) {
  number[0] = value;
  h = Math.imul(h ^ words[0], by);
  h = Math.imul((h ^ (h >>> 15)) ^ words[1], by);
  return h ^ (h >>> 13);
}

// A content signature, the same in any order: each segment's hash is summed.
export function segmentSignature(segments) {
  let h1 = 0, h2 = 0;
  for (const s of segments) {
    let a = 0x9e3779b9, b = 0x7f4a7c15;
    for (const v of [Math.round(s.ax * 2), Math.round(s.ay * 2), Math.round(s.bx * 2), Math.round(s.by * 2), s.weight ?? -1, s.oneWay ?? -2, s.topA ?? Infinity, s.topB ?? Infinity, s.botA ?? -Infinity, s.botB ?? -Infinity]) {
      a = mix(a, v, 0x85ebca6b);
      b = mix(b, v, 0xc2b2ae35);
    }
    h1 = (h1 + a) >>> 0;
    h2 = (h2 + b) >>> 0;
  }
  return `${segments.length}:${h1}:${h2}`;
}

export function getWallCache(segments) {
  const sig = segmentSignature(segments);
  let cache = wallCaches.get(sig);
  if (cache) {
    perf.hits++;
    wallCaches.delete(sig); wallCaches.set(sig, cache);   // mark most recently used
    return cache;
  }
  perf.misses++;
  while (wallCaches.size >= MAX_CACHES) {
    const [oldSig, old] = wallCaches.entries().next().value;
    if (old.users > 0 && wallCaches.size < 4 * MAX_CACHES) break;   // keep caches lights still draw from
    destroyCache(old); wallCaches.delete(oldSig);
  }
  cache = buildWallCache(segments, sig);
  wallCaches.set(sig, cache);
  return cache;
}

function buildWallCache(segments, sig, { dynamic = false } = {}) {
  const t0 = performance.now();
  const graph = buildWallGraph(segments);
  const buffers = buildBuffers(graph, PIXI.utils.earcut);
  const cache = { sig, graph, users: 0, wedge: null, fill: null, fillErase: null, wedgeShader: null, fillShader: null };

  cache.wedgeShader = PIXI.Shader.from(WEDGE_VERT, WEDGE_FRAG, {
    uRect: new Float32Array(4), uSize: new Float32Array(2), uLight: new Float32Array(4), uFar: new Float32Array(3), uCFace: 0, uLightZ: 1e30, uFloor: 0, uMaxSteps: FINITE_STEPS
  });
  cache.fillShader = PIXI.Shader.from(FILL_VERT, FILL_FRAG, {
    uRect: new Float32Array(4), uSize: new Float32Array(2), uSkip: new Float32Array(MAX_CONTAINING), uOnly: -1
  });
  if (buffers.wedge.count) {
    const g = new PIXI.Geometry()
      .addAttribute("aSegment", buffers.wedge.aSegment, 4)
      .addAttribute("aInfo", buffers.wedge.aInfo, 4)
      .addAttribute("aFaces", buffers.wedge.aFaces, 2)
      .addAttribute("aBounds", buffers.wedge.aBounds, 4)
      .addIndex(buffers.wedge.index);
    cache.wedge = makeMesh(g, cache.wedgeShader, PIXI.BLEND_MODES.ADD);
  }
  if (buffers.fill.count) {
    const g = new PIXI.Geometry()
      .addAttribute("aPos", buffers.fill.aPos, 2)
      .addAttribute("aFace", buffers.fill.aFace, 1)
      .addIndex(buffers.fill.index);
    cache.fill = makeMesh(g, cache.fillShader, PIXI.BLEND_MODES.ADD);
    cache.fillErase = makeMesh(g, cache.fillShader, PIXI.BLEND_MODES.ERASE);
  }
  const ms = performance.now() - t0;
  if (dynamic) perf.dynBuilds++; else { perf.builds++; perf.buildMs += ms; }
  if (!dynamic) log(`walls built segments=${graph.edges.length} faces=${graph.faces.length} ms=${ms.toFixed(1)}`);
  return cache;
}

// Rooms use every wall on the level: a room wider than a light's reach never closes in the light's own graph.
// Moving walls stay out until they settle; splitAtCrossings lets rooms drawn with T-junctions close.
const roomCaches = new Map();
const MAX_ROOM_CACHES = 8;
function roomSegments(source, heights, spec) {
  const level = source.level?.edges ?? canvas.edges;
  if (!level?.values) return null;
  // A wall in reach that Foundry's sweep left out, such as a window within its proximity, closes no room for this light.
  const poly = (source[KEY]?.hardShape ?? source.shape)?.edges;
  const known = !spec.hull && poly?.values ? new Set([...poly.values()].map(e => e.id).filter(id => id != null)) : null;
  // Only a wall that stops light completely closes a room: Normal, two-way, from the floor to the bulb.
  const ground = groundRules(source.level, heights, spec), rules = { level: source.level, senses: "normal", oneWay: "drop", ...heightRules(heights, "full") };
  const isWhole = span => span && span.topA === Infinity && span.botA === -Infinity;
  const walls = ground ? occluders(level.values(), { ...rules, ...anyBelow(heights.z) }).filter(w => isWhole(ground.spanOf(w))) : occluders(level.values(), rules);
  const segs = [], ignored = [];
  const now = performance.now();
  for (const w of walls) {
    if (isDynamicEdge(w.edge, now)) continue;
    if (known && w.id != null && !known.has(w.id) && w.role !== "light" && segDistance(spec.x, spec.y, w.ax, w.ay, w.bx, w.by) < spec.range) { ignored.push(w.id); continue; }
    segs.push({ ax: w.ax, ay: w.ay, bx: w.bx, by: w.by });
  }
  return { segs, ignored };
}
export function roomCacheFor(source, heights, spec) {
  const got = roomSegments(source, heights, spec);
  if (!got) return null;
  const sig = `rooms|${segmentSignature(got.segs)}|${got.ignored.join(",")}`;
  let c = roomCaches.get(sig);
  if (c && !c.destroyed) { roomCaches.delete(sig); roomCaches.set(sig, c); return c; }
  while (roomCaches.size >= MAX_ROOM_CACHES) {
    const [k, old] = roomCaches.entries().next().value;
    if (old.users > 0 && roomCaches.size < 4 * MAX_ROOM_CACHES) break;
    destroyCache(old); roomCaches.delete(k);
  }
  const t0 = performance.now();
  const graph = buildWallGraph(splitAtCrossings(got.segs));
  c = { sig, graph, users: 0, wedge: null, fill: null, fillErase: null, wedgeShader: null, fillShader: null, rooms: true };
  c.fillShader = PIXI.Shader.from(FILL_VERT, FILL_FRAG, { uRect: new Float32Array(4), uSize: new Float32Array(2), uSkip: new Float32Array(MAX_CONTAINING), uOnly: -1 });
  if (graph.faces.length) {
    const b = buildBuffers({ edges: [], faces: graph.faces }, PIXI.utils.earcut).fill;
    if (b.count) {
      const g = new PIXI.Geometry().addAttribute("aPos", b.aPos, 2).addAttribute("aFace", b.aFace, 1).addIndex(b.index);
      c.fill = makeMesh(g, c.fillShader, PIXI.BLEND_MODES.ADD);
      c.fillErase = makeMesh(g, c.fillShader, PIXI.BLEND_MODES.ERASE);
    }
  }
  log(`rooms built walls=${got.segs.length} faces=${graph.faces.length} ms=${(performance.now() - t0).toFixed(1)}`);
  roomCaches.set(sig, c);
  return c;
}

export function makeMesh(geometry, shader, blendMode) {
  const state = PIXI.State.for2d();
  state.blendMode = blendMode;
  return new PIXI.Mesh(geometry, shader, state, PIXI.DRAW_MODES.TRIANGLES);
}

// A door swinging in front of five lights is the same few segments for each, so its graph is built once and shared.
const dynCaches = new Map();
export function acquireDynCache(segments, sig) {
  let cache = dynCaches.get(sig);
  if (!cache || cache.destroyed) {
    cache = buildWallCache(segments, sig, { dynamic: true });
    dynCaches.set(sig, cache);
  }
  cache.users++;
  return cache;
}
export function releaseDynCache(cache) {
  if (!cache) return;
  cache.users--;
  if (cache.users <= 0) {
    if (dynCaches.get(cache.sig) === cache) dynCaches.delete(cache.sig);
    destroyCache(cache);
  }
}

function destroyCache(cache) {
  cache.destroyed = true;
  const geoms = new Set([cache.wedge?.geometry, cache.fill?.geometry].filter(Boolean));
  for (const m of [cache.wedge, cache.fill, cache.fillErase]) m?.destroy();
  for (const g of geoms) g.destroy();
  cache.wedgeShader?.destroy?.();
  cache.fillShader?.destroy?.();
  cache.hullShader?.destroy?.();
}

export function clearWallCaches() {
  for (const cache of wallCaches.values()) destroyCache(cache);
  wallCaches.clear();
  for (const c of roomCaches.values()) destroyCache(c);
  roomCaches.clear();
}
