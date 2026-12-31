import { errorOnce } from "../../core/report.js";
import { buildHullBuffers, MAX_CONTAINING, WEDGE_FRAG, WEDGE_VERT_HULL } from "../../core/soft-shadows/mask-meshes.js";
import { FINITE_STEPS, stableMaskRect } from "../../core/soft-shadows/geometry.js";
import { locateLight } from "../../core/soft-shadows/wall-graph.js";
import { pxPerUnit } from "../../host/scene/canvas.js";
import { MOVING_MS, edgesMovedAt, wallEpoch, isDynamicEdge, pruneEdgeMotion } from "../../host/walls/edge-clock.js";
import { dropTarget, restoreTargetAfter, sizedTarget, targetFits } from "../../host/render/gpu.js";
import { sourceRadius, lightSources } from "../../host/scene/lights.js";
import { quality } from "../../host/settings/quality.js";
import { frameBudget, later } from "../../host/frame/schedule.js";
import { shouldSoften } from "./config.js";
import { drawRoofs, dropRoofTarget, releaseRoofs, roofsFor } from "./roofs.js";
import { beginEase, easesRunning, endEase, stepEases, stopEases } from "./mask-ease.js";
import { applyMaskUniforms, setEnabled } from "./mask-shader.js";
import { drawTerrain, dropTerrain, terrainFor } from "./terrain.js";
import { softSpec, texelStale, viewStale } from "./spec.js";
import { KEY, debug, lightState, log, perf, recordTiming } from "./state.js";
import {
  lightEdges, edgesToSegments, groundRules, edgeKey, segmentSignature, getWallCache, roomCacheFor, makeMesh, acquireDynCache, releaseDynCache
} from "./walls.js";

let viewTimer = null;

// Redraws masks that no longer fit the view during and after a pan or zoom.
// Throttled so a long drag stays inside the mask's margin; outside its mask a light is unshadowed.
export function scheduleViewRefit() {
  if (viewTimer) return;
  viewTimer = later("softShadows.viewRefit", 100, () => {
    viewTimer = null;
    for (const source of lightSources()) refitMask(source);
  });
}

function needsRefit(st) {
  if (!st || !st.on) return false;
  // A light left hard is on with no spec.
  if (!st.spec) return false;
  return st.spec.followView ? viewStale(st.spec) : texelStale(st.spec);
}

function refitMask(source) {
  const st = source[KEY];
  if (!needsRefit(st)) return;
  try {
    st.spec = softSpec(source);
    updateMask(source);
  } catch (err) { fail(source, err); }
}

export function cancelViewRefit() {
  if (viewTimer) viewTimer.cancel();
  viewTimer = null;
}

let warned = false;
export function fail(source, err) {
  errorOnce("soft.mask", `soft-shadows | failed for light source ${source.sourceId}`, err);
  try { setEnabled(source, false); }
  catch (err2) { errorOnce("soft.disable", "a failed light couldn't switch its soft shadows off", err2); }
  if (!warned) ui.notifications?.warn(game.i18n.localize("PENUMBRA.SoftShadows.Error"));
  warned = true;
}

let emptyStage = null;
const getEmptyStage = () => (emptyStage ??= new PIXI.Container());

const keepsCache = (st, staticKey) => st.staticKey === staticKey && st.cache && !st.cache.destroyed;

// The cached graph serves while this light's static edges and their heights stay the same.
function staticWalls(source, st, { from, edges }, spec, ground) {
  const heights = spec.heights;
  const staticEdges = [], dynamicEdges = [];
  const now = performance.now();
  for (const e of edges) (isDynamicEdge(e, now) ? dynamicEdges : staticEdges).push(e);
  pruneEdgeMotion(now);
  const staticKey = `${wallEpoch()}|${from}|${heights.z}|${heights.floor}|${spec.skipBounds}|${ground?.key ?? ""}|${edgeKey(staticEdges)}`;
  let cache, segments;
  if (keepsCache(st, staticKey)) {
    cache = st.cache;
    segments = st.segments;
    perf.keyHits++;
  } else {
    segments = edgesToSegments(staticEdges, from, heights, spec.skipBounds, source.level, ground);
    cache = getWallCache(segments);
    st.staticKey = staticKey;
    st.segments = segments;
  }
  if (st.cache !== cache) {
    if (st.cache) st.cache.users--;
    cache.users++;
    st.cache = cache;
  }
  return { cache, segments, dynamicEdges };
}

function destroyHull(hull) {
  hull?.mesh?.destroy();
  hull?.geometry?.destroy();
}

// Moving walls get a small graph of their own, rebuilt only when they change.
function dynamicWalls(st, dynSegments) {
  const dynSig = dynSegments.length ? segmentSignature(dynSegments) : null;
  if ((st.dyn?.sig ?? null) !== dynSig) {
    if (st.dyn) { destroyHull(st.dyn.hull); releaseDynCache(st.dyn.cache); }
    st.dyn = dynSig ? { sig: dynSig, cache: acquireDynCache(dynSegments, dynSig), hull: null } : null;
  }
  return dynSig;
}

// Closed rooms from the whole level supply the fill: sealed off, no light at all.
function roomsOf(source, st, spec) {
  let rooms = null;
  try { rooms = roomCacheFor(source, spec.heights, spec); } catch (err) { errorOnce("soft.rooms", "a light's rooms couldn't be traced; its raised walls cast no room shadows", err); }
  if (st.rooms !== rooms) { if (st.rooms) st.rooms.users--; if (rooms) rooms.users++; st.rooms = rooms; }
  return rooms;
}

// The rect snaps to a stable texel grid so a spotlight's moving pool keeps its shadows steady.
function fitTarget(source, st, spec) {
  const fitted = stableMaskRect(spec.rect, spec.maxTexels, st.texelSize, spec.texel);
  st.texelSize = fitted.size;
  const { tw, th } = fitted;
  if (!st.rt || st.rt.destroyed) {
    // A rebuilt light shows its old mask until its own is drawn; a blank mask reads as lit and marks shadowed floor explored.
    const old = takeOverMask(source, tw, th);
    if (old) { st.rt = old.rt; if (old.uvRect) st.uvRect = old.uvRect; }
    else st.rt = sizedTarget(null, tw, th);
    st.rtGen = (st.rtGen ?? 0) + 1;
    ownMask(source, st.rt);
  }
  else if (!targetFits(st.rt, tw, th)) { st.rt = sizedTarget(st.rt, tw, th); st.rtGen = (st.rtGen ?? 0) + 1; }
  return { maskRect: fitted.rect, rect: new Float32Array(fitted.rect), tw, th };
}

// A far light's hull runs along its rays, so their direction is part of the key beside the bulb's place.
const raysKey = dir => (dir ? `${dir[0].toFixed(5)},${dir[1].toFixed(5)}` : "");

const hullKey = (sig, { x, y, r, dir }, maskRect) => `${sig}|${x.toFixed(1)},${y.toFixed(1)},${r.toFixed(2)}|${raysKey(dir)}|${maskRect.map(v => v.toFixed(1)).join(",")}`;

function hullGeometry(graph, light, maskRect) {
  const b = buildHullBuffers(graph, light, maskRect);
  return new PIXI.Geometry()
    .addAttribute("aSegment", b.aSegment, 4)
    .addAttribute("aInfo", b.aInfo, 4)
    .addAttribute("aFaces", b.aFaces, 2)
    .addAttribute("aBounds", b.aBounds, 4)
    .addAttribute("aPos", b.aPos, 2)
    .addIndex(b.index);
}

function hullShaderOf(cache) {
  return cache.hullShader ??= PIXI.Shader.from(WEDGE_VERT_HULL, WEDGE_FRAG, {
    uRect: new Float32Array(4), uSize: new Float32Array(2), uLight: new Float32Array(4), uFar: new Float32Array(3), uCFace: 0, uLightZ: 1e30, uFloor: 0, uMaxSteps: FINITE_STEPS
  });
}

// Far lights: per-light coverage polygons, cached while light and walls stay put.
function staticHull(st, cache, light, maskRect) {
  const key = hullKey(cache.sig, light, maskRect);
  if (st.hull?.key === key && st.hull.cache === cache) return st.hull;
  destroyHull(st.hull);
  let mesh = null, geometry = null;
  if (cache.graph.edges.length) {
    geometry = hullGeometry(cache.graph, light, maskRect);
    mesh = makeMesh(geometry, hullShaderOf(cache), PIXI.BLEND_MODES.ADD);
  }
  st.hull = { key, cache, mesh, geometry };
  return st.hull;
}

// The moving walls' part of the mask, with their hull for a far light.
function dynamicPart(st, spec, light, maskRect) {
  if (!st.dyn) return null;
  const dc = st.dyn.cache;
  const dyn = { cache: dc, loc: locateLight(dc.graph, light.x, light.y), hull: null };
  if (!spec.hull || !dc.graph.edges.length) return dyn;
  const key = hullKey(st.dyn.sig, light, maskRect);
  if (st.dyn.hull?.key !== key) {
    destroyHull(st.dyn.hull);
    const geometry = hullGeometry(dc.graph, light, maskRect);
    st.dyn.hull = { key, mesh: makeMesh(geometry, hullShaderOf(dc), PIXI.BLEND_MODES.ADD), geometry };
  }
  dyn.hull = st.dyn.hull;
  return dyn;
}

// The light's walls and closed rooms, with the faces its bulb stands in; finite and dynamic count segments for st.heights.
function wallsAround(source, st, edges, spec) {
  const ground = groundRules(source.level, spec.heights, spec);
  const { cache, segments, dynamicEdges } = staticWalls(source, st, edges, spec, ground);
  const dynSegments = edgesToSegments(dynamicEdges, edges.from, spec.heights, spec.skipBounds, source.level, ground);
  const dynSig = dynamicWalls(st, dynSegments);
  st.edgesFrom = edges.from;
  const loc = locateLight(cache.graph, spec.x, spec.y);
  const rooms = roomsOf(source, st, spec);
  const rloc = rooms ? locateLight(rooms.graph, spec.x, spec.y) : loc;
  return { cache, loc, rooms, rloc, dynSig, segments: [...segments, ...dynSegments], finite: countFinite(segments) + countFinite(dynSegments), dynamic: dynSegments.length };
}

function countFinite(segments) {
  let n = 0;
  for (const sg of segments) if (Number.isFinite(sg.topA) || Number.isFinite(sg.botA)) n++;
  return n;
}

// The bulb in scene px: r its radius, z its height, floor the floor its shadows fall on, dir a far light's parallel rays [x, y, distance].
function bulbOf(spec) {
  const k = pxPerUnit(), { z, floor } = spec.heights;
  const dir = spec.hull && spec.farDir ? spec.farDir : null;
  return { x: spec.x, y: spec.y, r: spec.bulb, range: spec.range, dir, z: z != null ? z * k : 1e30, floor: floor * k };
}

// uvRect places the mask within the light's own vUvs, its bounding square.
function uvRectOf(source, [rx, ry, rw, rh]) {
  const r = sourceRadius(source), sx = source.data.x - r, sy = source.data.y - r;
  return new Float32Array([(rx - sx) / (2 * r), (ry - sy) / (2 * r), rw / (2 * r), rh / (2 * r)]);
}

// One draw of a light's mask, built on every update and kept only when it differs from the mask drawn:
// cache, loc: the static walls' graph cache and the faces the bulb stands in; rooms, rloc: the same for the level's closed rooms, or null;
// roofs: what stands over the walls, or null; terrain: the ground that shades the floor, or null; dyn, dynSig: the moving walls' part; hull: a far light's coverage; bulb; maskRect, rect, tw, th, uvRect: the target.
// queueChanged adds key, baseKey and uniforms.
function jobFor(source, st, edges, spec) {
  const walls = wallsAround(source, st, edges, spec);
  const target = fitTarget(source, st, spec);
  const uvRect = uvRectOf(source, target.maskRect);
  // The layers move to a new mask rect in drawMask, when the mask is drawn there; earlier, shadows jump for a frame.
  if (!st.uvRect || !st.drawnKey) st.uvRect = uvRect;
  const bulb = bulbOf(spec);
  const hull = spec.hull ? staticHull(st, walls.cache, bulb, target.maskRect) : null;
  const dyn = dynamicPart(st, spec, bulb, target.maskRect);
  st.heights = { ...spec.heights, low: edges.low, finite: walls.finite, dynamic: walls.dynamic };
  const k = pxPerUnit(), surfaces = spec.surfaces.map(({ key, elevation, rings }) => ({ key, z: elevation * k, rings }));
  const roofs = roofsFor(st, surfaces, bulb, walls.segments, `${walls.cache.sig}|${walls.dynSig}`, target.maskRect);
  return { ...walls, ...target, uvRect, bulb, hull, dyn, roofs, terrain: terrainFor(source, spec, bulb) };
}

// What litShare reads: the property names are core/soft-shadows/geometry.js's.
function maskPartsOf(job) {
  const own = { graph: job.cache.graph, loc: job.loc };
  const casters = job.dyn ? [own, { graph: job.dyn.cache.graph, loc: job.dyn.loc }] : [own];
  return { light: job.bulb, rooms: job.rooms ? { graph: job.rooms.graph, loc: job.rloc } : own, walls: casters, roofs: job.roofs };
}

const faceKey = loc => `${loc.face}|${loc.containing.join(",")}`;

const roomsKey = ({ cache, rooms, rloc }) => `${cache.sig}|${rooms ? rooms.sig : ""}|${faceKey(rloc)}`;

// All that the static walls' part of a mask shows of its light.
function litKey({ loc, maskRect, tw, th, bulb, hull }) {
  const far = bulb.dir ? bulb.dir.join(",") : "";
  return `${faceKey(loc)}|${maskRect.join(",")}|${tw}x${th}|${bulb.x},${bulb.y},${bulb.r},${bulb.range}|${far}|${bulb.z}|${bulb.floor}|${hull ? hull.key : ""}`;
}

// The typed arrays the wedge and fill shaders take, named for their uniforms.
function uniformsOf({ tw, th, bulb }) {
  return { uSize: new Float32Array([tw, th]), uLight: new Float32Array([bulb.x, bulb.y, bulb.r, bulb.range]), uFar: new Float32Array(bulb.dir ?? [0, 0, 0]) };
}

// A lighting refresh with the same walls keeps the drawn mask.
function queueChanged(source, st, job) {
  const rooms = roomsKey(job), lit = litKey(job), dynHull = job.dyn ? job.dyn.hull : null;
  const key = `${rooms}|${job.dynSig}|${lit}|${dynHull ? dynHull.key : ""}|${job.roofs ? job.roofs.key : ""}|${job.terrain ? job.terrain.key : ""}|${st.rtGen}`;
  if (st.drawnKey === key && !st.job) { perf.unchanged++; return; }
  job.key = key;
  // While only moving walls change, the static part is copied from its own texture.
  job.baseKey = `${rooms}|${lit}|${st.rtGen}`;
  job.uniforms = uniformsOf(job);
  st.job = job;
  queueDraw(source);
}

function logMask(source, st, { cache, loc, tw, th, bulb }, tail) {
  const h = st.heights;
  log(`mask light=${source.sourceId} x=${bulb.x.toFixed(0)} y=${bulb.y.toFixed(0)} range=${bulb.range.toFixed(0)} bulb=${bulb.r.toFixed(1)}`
    + ` face=${loc.face} level=${source.level?.id ?? "none"} walls=${cache.graph.edges.length} edges=${st.edgesFrom} texels=${tw}x${th}${st.spec.hull ? " hull" : ""}`
    + ` z=${h.z ?? "off"} floor=${h.floor} finite=${h.finite} added=${h.low} ${tail}`);
}

function keepHard(source) {
  errorOnce("soft.edges", "a light has no walls to read; it keeps hard shadows", new Error(`no edges for light ${source.sourceId}`));
  setEnabled(source, false);
}

// ease: the new mask fades in over the old one (mask-ease.js).
export function updateMask(source, { ease = false } = {}) {
  if (!shouldSoften(source)) { setEnabled(source, false); return; }
  const st = lightState(source);
  const spec = (st.spec ??= softSpec(source));
  const edges = lightEdges(source, spec.heights, spec);
  if (edges.from === "none") { keepHard(source); return; }

  const t0 = performance.now();
  const job = jobFor(source, st, edges, spec);
  job.ease = ease;
  st.maskParts = maskPartsOf(job);
  queueChanged(source, st, job);
  updateWhenStill();

  st.rect = job.rect;
  // The layer shaders may not exist yet; the _drawMesh wrapper hands them the mask when the meshes are drawn.
  const patched = setEnabled(source, true);
  recordTiming(st, performance.now() - t0);
  emit(listeners.updated, source);
  if (debug) logMask(source, st, job, `shaders=${patched.replace(/^0\/0$/, "pending")} ms=${(performance.now() - t0).toFixed(2)}`);
}

// Masks draw once a frame in the draw slot, just before Foundry renders; several initializes in a frame make one draw.
// PIXI's render() into a texture leaves it bound, which would redirect Foundry's own drawing mid-work.
export const pendingDraws = new Set();
let draws = null;

const listeners = { updated: new Set(), drawn: new Set(), released: new Set() };
const subscribe = set => listener => { set.add(listener); return () => { set.delete(listener); }; };
function emit(set, ...args) {
  for (const listener of set) listener(...args);
}

// listener(source) after a mask is brought up to date, whether or not a draw was queued.
export const onMaskUpdated = subscribe(listeners.updated);
// listener(source, { texture, rect }) after a mask is drawn; rect in scene px.
export const onMaskDrawn = subscribe(listeners.drawn);
// listener(source) as a light gives its mask up, before the texture goes.
export const onMaskReleased = subscribe(listeners.released);

export function installMaskDraws(host) {
  draws = host.everyFrame("draw", "softShadows.masks", flushDraws);
}

function queueDraw(source) {
  pendingDraws.add(source);
  draws.start();
}

export function startMaskDraws() {
  draws.start();
}

export function stopMaskDraws() {
  draws.stop();
  stillTimer?.cancel();
  stopEases();
  pendingDraws.clear();
  dropRoofTarget();
  dropTerrain();
}

export function flushDraws() {
  const renderer = canvas?.app?.renderer;
  if (!renderer || !(pendingDraws.size || easesRunning())) return;
  const sources = [...pendingDraws];
  pendingDraws.clear();
  const spent = frameBudget("maskDraws");
  restoreTargetAfter(renderer, () => {
    drawWithinBudget(renderer, sources, spent);
    stepEases(renderer, (source, st) => emit(listeners.drawn, source, { texture: st.rt, rect: st.rect }));
  });
}

// Past the frame budget the rest wait a frame; each light keeps only its latest job, so shadows catch up at once.
function drawWithinBudget(renderer, sources, spent) {
  for (let i = 0; i < sources.length; i++) {
    if (i > 0 && spent()) { deferFrom(sources, i); return; }
    try { drawMask(renderer, sources[i]); }
    catch (err) { fail(sources[i], err); }
  }
}

function deferFrom(sources, first) {
  for (let i = first; i < sources.length; i++) pendingDraws.add(sources[i]);
  perf.deferred += sources.length - first;
}

const jobIsStale = (st, job, source) => !job || !st.rt || st.rt.destroyed || job.cache.destroyed || source.destroyed || job.hull?.mesh?.destroyed || job.roofs?.released;

// The mesh of a job's moving walls, or null with none left to draw.
function dynamicMesh(job) {
  if (!job.dyn) return null;
  const mesh = job.dyn.hull ? job.dyn.hull.mesh : job.dyn.cache.wedge;
  return mesh && !mesh.destroyed && !job.dyn.cache.destroyed ? mesh : null;
}

// Closed rooms leave moving walls out (roomSegments), and walls that stop ask for no further draw. Once every edge has been
// still for MOVING_MS, the masks are brought up to date once, easing to their new state, and the copies of their static walls freed.
let stillTimer = null;
function updateWhenStill() {
  if (stillTimer?.pending) return;
  const left = edgesMovedAt() + MOVING_MS - performance.now();
  if (left > 0) stillTimer = later("softShadows.wallsStill", left, wallsStill);
}

function wallsStill() {
  if (performance.now() - edgesMovedAt() < MOVING_MS) { updateWhenStill(); return; }
  for (const source of lightSources()) {
    const st = source[KEY];
    if (!st) continue;
    dropBase(st);
    if (!st.on || !st.spec) continue;
    try { updateMask(source, { ease: true }); } catch (err) { fail(source, err); }
  }
  // What players see follows the rooms that closed.
  canvas.perception.update({ refreshVision: true });
}

function dropBase(st) {
  if (!st.baseRt) return;
  st.baseRt = dropTarget(st.baseRt);
  st.baseKey = null;
}

// Static walls draw once into a base texture and are copied each frame; redrawing them for every light near a door lags.
function copyStaticBase(renderer, st, job) {
  const tw = st.rt.width, th = st.rt.height;
  if (!targetFits(st.baseRt, tw, th)) { st.baseRt = sizedTarget(st.baseRt, tw, th); st.baseKey = null; }
  if (st.baseKey !== job.baseKey) {
    drawStatic(renderer, st.baseRt, job);
    st.baseKey = job.baseKey;
    perf.baseDraws++;
  } else perf.baseCopies++;
  const copy = (st.baseSprite ??= new PIXI.Sprite());
  copy.texture = st.baseRt;
  copy.blendMode = PIXI.BLEND_MODES.NONE ?? PIXI.BLEND_MODES.NORMAL;
  setClearColor(st.rt, 0);
  renderer.render(copy, { renderTexture: st.rt, clear: true });
}

// Moving walls draw on top from their own small graph, with no fill.
function drawDynamic(renderer, target, job, mesh) {
  aimWedges(mesh, job, job.dyn.loc.face);
  renderer.render(mesh, { renderTexture: target, clear: false });
}

function aimWedges(mesh, job, face) {
  const u = mesh.shader.uniforms;
  u.uRect = job.rect; u.uSize = job.uniforms.uSize;
  u.uLight = job.uniforms.uLight;
  u.uFar = job.uniforms.uFar;
  u.uCFace = face;
  u.uLightZ = job.bulb.z;
  u.uFloor = job.bulb.floor;
  u.uMaxSteps = quality().finiteSteps;
}

const differs = (a, b) => !a || a.some((v, i) => v !== b[i]);

// Only a mask over the same floor, in the texture it was last drawn in, has an old state to ease from.
const easesTo = (st, job) => job.ease && st.drawnKey && st.drawnGen === st.rtGen && !differs(st.uvRect, job.uvRect);

function drawMask(renderer, source) {
  const st = source[KEY];
  if (!st) return;
  const job = st.job;
  if (jobIsStale(st, job, source)) { st.drawnKey = null; return; }
  st.job = null;
  const moving = dynamicMesh(job);
  let target = st.rt;
  if (moving) {
    endEase(st);
    copyStaticBase(renderer, st, job);
    drawDynamic(renderer, target, job, moving);
  } else {
    dropBase(st);
    if (easesTo(st, job)) target = beginEase(renderer, source, st);
    else endEase(st);
    drawStatic(renderer, target, job);
  }
  if (job.roofs) drawRoofs(renderer, target, job, walls => aimWedges(walls, job, 0));
  if (job.terrain) drawTerrain(renderer, target, job, source);
  st.terrainKey = job.terrain?.key ?? null;
  st.drawnKey = job.key; st.drawnGen = st.rtGen;
  if (job.uvRect && differs(st.uvRect, job.uvRect)) { st.uvRect = job.uvRect; applyMaskUniforms(source); }
  emit(listeners.drawn, source, { texture: st.rt, rect: job.rect });
  perf.draws++;
}

// The closed rooms come from the whole level, else from the light's own walls.
const roomsOfJob = job => (job.rooms && !job.rooms.destroyed ? { cache: job.rooms, loc: job.rloc } : { cache: job.cache, loc: job.loc });

// Clear, room fill, wedges.
function drawStatic(renderer, target, job) {
  const rooms = roomsOfJob(job);
  // A light in a closed room starts dark everywhere; its own room is erased back to clear below.
  setClearColor(target, rooms.loc.face ? 1 : 0);
  renderer.render(getEmptyStage(), { renderTexture: target, clear: true });
  if (rooms.cache.fill) drawFill(renderer, target, job, rooms);
  const wedge = job.hull ? job.hull.mesh : job.cache.wedge;
  if (!wedge) return;
  aimWedges(wedge, job, job.loc.face);
  renderer.render(wedge, { renderTexture: target, clear: false });
}

function drawFill(renderer, target, job, { cache, loc }) {
  const u = cache.fillShader.uniforms;
  u.uRect = job.rect; u.uSize = job.uniforms.uSize;
  const skip = new Float32Array(MAX_CONTAINING).fill(-1);
  loc.containing.slice(0, MAX_CONTAINING).forEach((id, i) => { skip[i] = id; });
  u.uSkip = skip;
  if (loc.face) {
    u.uOnly = loc.face;
    renderer.render(cache.fillErase, { renderTexture: target, clear: false });
  }
  u.uOnly = -1;
  renderer.render(cache.fill, { renderTexture: target, clear: false });
}

// PIXI premultiplies the clear colour by its alpha, so alpha is 1 with red; blue marks dark as sealed.
function setClearColor(rt, red) {
  const c = [red, 0, red, red];
  const base = rt.baseTexture;
  if (base.clear?.setValue) base.clear.setValue(c);
  else base.clearColor = c;
}

// Masks handed from a light to its rebuilt copy, by source id: { rt, uvRect, owner, at }.
// Foundry destroys the old source before it builds the new one, so a dying light leaves its mask here for MASK_HANDOVER_MS.
const maskHandover = new Map();
const MASK_HANDOVER_MS = 1000;
const handoverId = source => (source.isPreview ? null : source.sourceId ?? null);

function handoverOf(source) {
  const id = handoverId(source);
  return id ? maskHandover.get(id) : undefined;
}

function ownMask(source, rt) {
  const id = handoverId(source);
  if (!id) return;
  const was = maskHandover.get(id);
  const unowned = was && !was.owner ? was.rt : null;
  if (unowned && unowned !== rt) dropTarget(unowned);
  maskHandover.set(id, { rt, uvRect: null, owner: source, at: 0 });
}

function takeOverMask(source, tw, th) {
  const e = handoverOf(source);
  if (!e || e.owner) return null;
  return targetFits(e.rt, tw, th) ? { rt: e.rt, uvRect: e.uvRect } : null;
}

// True when the mask now belongs to the light's copy and must stay alive.
function handMaskOver(source, st) {
  const e = handoverOf(source);
  if (!e || e.rt !== st.rt) return false;
  if (e.owner && e.owner !== source) return false;
  e.owner = null; e.uvRect = st.uvRect ?? null; e.at = performance.now();
  later("softShadows.maskHandover", MASK_HANDOVER_MS + 50, () => sweepHandover());
  return true;
}

// A mask left behind that no copy took within MASK_HANDOVER_MS, or whose texture is gone.
const untaken = (e, now) => !e.owner && (e.rt.destroyed || now - e.at >= MASK_HANDOVER_MS);

export function sweepHandover(all = false) {
  const now = performance.now();
  for (const [id, e] of maskHandover) {
    if (!all && !untaken(e, now)) continue;
    // A light torn down with the canvas still owns its mask and destroys it itself.
    if (!e.owner) dropTarget(e.rt);
    maskHandover.delete(id);
  }
}

function releaseTargets(source, st) {
  endEase(st);
  if (st.rt && !handMaskOver(source, st)) dropTarget(st.rt);
  st.rt = null;
  st.baseSprite?.destroy();
  st.baseRt = dropTarget(st.baseRt); st.baseSprite = null; st.baseKey = null;
}

function releaseWalls(st) {
  if (st.dyn) { destroyHull(st.dyn.hull); releaseDynCache(st.dyn.cache); st.dyn = null; }
  if (st.cache) { st.cache.users--; st.cache = null; }
  if (st.rooms) { st.rooms.users--; st.rooms = null; }
  if (st.hull) { destroyHull(st.hull); st.hull = null; }
  releaseRoofs(st);
}

function releaseState(source, st) {
  releaseTargets(source, st);
  releaseWalls(st);
  st.detectTimer?.cancel(); st.detectTimer = null;
}

export function releaseMask(source) {
  setEnabled(source, false);
  emit(listeners.released, source);
  const st = source[KEY];
  if (st) releaseState(source, st);
  pendingDraws.delete(source);
}
