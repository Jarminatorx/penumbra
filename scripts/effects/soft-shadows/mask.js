import { errorOnce } from "../../core/report.js";
import { buildHullBuffers, MAX_CONTAINING, WEDGE_FRAG, WEDGE_VERT_HULL } from "../../core/soft-shadows/mask-meshes.js";
import { FINITE_STEPS, stableMaskRect } from "../../core/soft-shadows/geometry.js";
import { locateLight } from "../../core/soft-shadows/wall-graph.js";
import { pxPerUnit } from "../../host/scene/canvas.js";
import { wallEpoch, isDynamicEdge, pruneEdgeMotion } from "../../host/walls/edge-clock.js";
import { dropTarget, restoreTargetAfter, sizedTarget, targetFits } from "../../host/render/gpu.js";
import { sourceRadius, lightSources } from "../../host/scene/lights.js";
import { quality } from "../../host/settings/quality.js";
import { frameBudget, later } from "../../host/frame/schedule.js";
import { shouldSoften } from "./config.js";
import { applyMaskUniforms, setEnabled } from "./mask-shader.js";
import { softSpec, texelStale, viewStale } from "./spec.js";
import { KEY, debug, lightState, log, perf, recordTiming } from "./state.js";
import {
  lightEdges, edgesToSegments, edgeKey, segmentSignature, getWallCache, roomCacheFor, makeMesh, acquireDynCache, releaseDynCache
} from "./walls.js";

let viewTimer = null;

/**
 * During and after a pan / zoom: redraw followView masks that no longer fit
 * the view. Throttled (not debounced), so a long drag doesn't run past the
 * mask's margin (outside its mask a light is unshadowed).
 */
export function scheduleViewRefit() {
  if (viewTimer) return;
  viewTimer = later("softShadows.viewRefit", 100, () => {
    viewTimer = null;
    for (const source of lightSources()) {
      const st = source?.[KEY];
      if (!st?.on || !st.spec || !(st.spec.followView ? viewStale(st.spec) : texelStale(st.spec))) continue;
      try {
        st.spec = softSpec(source);
        updateMask(source);
      } catch (err) { fail(source, err); }
    }
  });
}

export function cancelViewRefit() {
  if (viewTimer) viewTimer.cancel();
  viewTimer = null;
}

let warned = false;
export function fail(source, err) {
  errorOnce("soft.mask", `soft-shadows | failed for light source ${source?.sourceId}`, err);
  try { setEnabled(source, false); }
  catch (err2) { errorOnce("soft.disable", "a failed light couldn't switch its soft shadows off", err2); }
  if (!warned) ui.notifications?.warn(game.i18n.localize("PENUMBRA.SoftShadows.Error"));
  warned = true;
}

/* -------------------------------------------- */
/*  Per-light mask                              */
/* -------------------------------------------- */

let emptyStage = null;
const getEmptyStage = () => (emptyStage ??= new PIXI.Container());

/** Static walls: the cached graph while this light's static edges (and their heights) stay the same. */
function staticWalls(source, st, { from, edges }, spec) {
  const heights = spec.heights;
  const staticEdges = [], dynamicEdges = [];
  const now = performance.now();
  for (const e of edges) (isDynamicEdge(e, now) ? dynamicEdges : staticEdges).push(e);
  pruneEdgeMotion(now);
  const staticKey = `${wallEpoch()}|${from}|${heights.z}|${heights.floor}|${spec.skipBounds}|${edgeKey(staticEdges)}`;
  let cache, segments;
  if (st.staticKey === staticKey && st.cache && !st.cache.destroyed) {
    cache = st.cache;
    segments = st.segments;
    perf.keyHits++;
  } else {
    segments = edgesToSegments(staticEdges, from, heights, spec.skipBounds, source.level);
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

/** Dynamic walls: a small graph of their own (this light's), rebuilt only when they change. */
function dynamicWalls(source, st, from, dynamicEdges, spec) {
  const dynSegments = edgesToSegments(dynamicEdges, from, spec.heights, spec.skipBounds, source.level);
  const dynSig = dynSegments.length ? segmentSignature(dynSegments) : null;
  if ((st.dyn?.sig ?? null) !== dynSig) {
    if (st.dyn) { destroyHull(st.dyn.hull); releaseDynCache(st.dyn.cache); }
    st.dyn = dynSig ? { sig: dynSig, cache: acquireDynCache(dynSegments, dynSig), hull: null } : null;
  }
  return { dynSegments, dynSig };
}

/** Closed rooms from the whole level: the fill (sealed off: no light at all) comes from these. */
function roomsOf(source, st, spec) {
  let rooms = null;
  try { rooms = roomCacheFor(source, spec.heights, spec); } catch (err) { errorOnce("soft.rooms", "a light's rooms couldn't be traced; its raised walls cast no room shadows", err); }
  if (st.rooms !== rooms) { if (st.rooms) st.rooms.users--; if (rooms) rooms.users++; st.rooms = rooms; }
  return rooms;
}

/*
 * The mask covers spec.rect (an ordinary light: its bounding square, the
 * same square vUvs spans), grown to a rect on a stable texel grid (see
 * stableMaskRect: a spotlight's pool moving with its target used to shift
 * and rescale the texels every frame, so its shadows shimmered and jumped).
 * Its texel is spec.texel (the quality's, by the zoom and the mask budget), its side capped at spec.maxTexels.
 */
function fitTarget(source, st, spec) {
  const fitted = stableMaskRect(spec.rect, spec.maxTexels, st.texelSize, spec.texel);
  st.texelSize = fitted.size;
  const { tw, th } = fitted;
  if (!st.rt || st.rt.destroyed) {
    // 0.53.2: a light rebuilt (Wall Height rebuilds every light on any token change) takes over its old mask, shown
    // until its own is drawn: a new, blank mask read as lit everywhere for a frame (a flash, and Foundry's fog
    // recorded the shadowed floor as explored).
    const old = takeOverMask(source, tw, th);
    if (old) { st.rt = old.rt; if (old.uvRect) st.uvRect = old.uvRect; }
    else st.rt = sizedTarget(null, tw, th);
    st.rtGen = (st.rtGen ?? 0) + 1;
    ownMask(source, st.rt);
  }
  else if (!targetFits(st.rt, tw, th)) { st.rt = sizedTarget(st.rt, tw, th); st.rtGen = (st.rtGen ?? 0) + 1; }
  return { maskRect: fitted.rect, tw, th };
}

const hullKey = (sig, { x, y, r }, maskRect) => `${sig}|${x.toFixed(1)},${y.toFixed(1)},${r.toFixed(2)}|${maskRect.map(v => v.toFixed(1)).join(",")}`;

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

/** Far lights: per-light coverage polygons (cached while light and walls stay put). */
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

/** The dynamic walls' part of the mask, with their hull for a far light: rebuilt with them, or when the light / mask moves. */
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

export function updateMask(source) {
  if (!shouldSoften(source)) { setEnabled(source, false); return; }
  const st = lightState(source);
  const spec = st.spec ?? (st.spec = softSpec(source));
  const heights = spec.heights;
  const walls = lightEdges(source, heights, spec);
  const { from, low } = walls;
  if (from === "none") { errorOnce("soft.edges", "a light has no walls to read; it keeps hard shadows", new Error(`no edges for light ${source.sourceId}`)); setEnabled(source, false); return; }

  const t0 = performance.now();
  const { cache, segments, dynamicEdges } = staticWalls(source, st, walls, spec);
  const { dynSegments, dynSig } = dynamicWalls(source, st, from, dynamicEdges, spec);
  st.edgesFrom = from;
  const { x, y, bulb, range } = spec;
  // A far light's parallel rays (see segmentOcclusion): [x, y, distance], or none.
  const farDir = spec.hull && spec.farDir ? spec.farDir : null;
  const loc = locateLight(cache.graph, x, y);
  const rooms = roomsOf(source, st, spec);
  const rloc = rooms ? locateLight(rooms.graph, x, y) : loc;

  const { maskRect, tw, th } = fitTarget(source, st, spec);
  const [rx, ry, rw, rh] = maskRect;
  const rect = new Float32Array(maskRect);
  const texels = new Float32Array([tw, th]);
  // Where the mask sits in the light's own vUvs (its bounding square).
  const r = sourceRadius(source), sx = source.data.x - r, sy = source.data.y - r;
  // The light's layers move to a new mask rect when the mask is drawn there (drawMask), not before: a
  // view-following mask refit on a pan was read at its new place a frame before it was drawn (shadows jumped).
  const uvRect = new Float32Array([(rx - sx) / (2 * r), (ry - sy) / (2 * r), rw / (2 * r), rh / (2 * r)]);
  if (!st.uvRect || !st.drawnKey) st.uvRect = uvRect;

  const bulbAt = { x, y, r: bulb, dir: farDir };
  const hull = spec.hull ? staticHull(st, cache, bulbAt, maskRect) : null;
  const dyn = dynamicPart(st, spec, bulbAt, maskRect);

  const k = pxPerUnit();
  st.heights = { ...heights, low, finite: [...segments, ...dynSegments].filter(sg => Number.isFinite(sg.topA) || Number.isFinite(sg.botA)).length, dynamic: dynSegments.length };
  const lightZ = heights.z != null ? heights.z * k : 1e30, floorPx = heights.floor * k;
  st.maskParts = {
    light: { x, y, r: bulb, range, dir: farDir, z: lightZ, floor: floorPx },
    rooms: rooms ? { graph: rooms.graph, loc: rloc } : { graph: cache.graph, loc },
    walls: dyn ? [{ graph: cache.graph, loc }, { graph: dyn.cache.graph, loc: dyn.loc }] : [{ graph: cache.graph, loc }]
  };
  // Nothing that changes the mask changed (a lighting refresh with the same walls, a tile turning): keep the drawn one.
  const drawKey = `${cache.sig}|${rooms?.sig ?? ""}|${rloc.face}|${rloc.containing.join(",")}|${dynSig}|${loc.face}|${loc.containing.join(",")}|${maskRect.join(",")}|${tw}x${th}|${x},${y},${bulb},${range}|${farDir?.join(",") ?? ""}|${lightZ}|${floorPx}|${hull?.key ?? ""}|${dyn?.hull?.key ?? ""}|${st.rtGen ?? 0}`;
  if (st.drawnKey === drawKey && !st.job) {
    perf.unchanged++;
  } else {
    // The static part alone: while only moving walls change, it's copied from its own texture, not redrawn.
    const baseKey = `${cache.sig}|${rooms?.sig ?? ""}|${rloc.face}|${rloc.containing.join(",")}|${loc.face}|${loc.containing.join(",")}|${maskRect.join(",")}|${tw}x${th}|${x},${y},${bulb},${range}|${farDir?.join(",") ?? ""}|${lightZ}|${floorPx}|${hull?.key ?? ""}|${st.rtGen ?? 0}`;
    st.job = { uvRect, cache, loc, rooms, rloc, rect, texels, hull, dyn, light: new Float32Array([x, y, bulb, range]), far: new Float32Array(farDir ?? [0, 0, 0]), lightZ, floor: floorPx, key: drawKey, baseKey };
    queueDraw(source);
  }

  st.rect = rect;
  // In v14 the layer shaders may not exist yet (built when meshes are drawn);
  // the _drawMesh wrapper hands them the mask then.
  const patched = setEnabled(source, true).replace(/^0\/0$/, "pending");
  recordTiming(st, performance.now() - t0);
  emit(listeners.updated, source);
  if (debug) {
    log(`mask light=${source.sourceId} x=${x.toFixed(0)} y=${y.toFixed(0)} range=${range.toFixed(0)} bulb=${bulb.toFixed(1)}`
      + ` face=${loc.face} level=${source.level?.id ?? "none"} walls=${cache.graph.edges.length} edges=${from} texels=${tw}x${th}${spec.hull ? " hull" : ""}`
      + ` z=${heights.z ?? "off"} floor=${heights.floor} finite=${st.heights.finite} added=${low}`
      + ` shaders=${patched} ms=${(performance.now() - t0).toFixed(2)}`);
  }
}

/*
 * Masks are drawn once per frame, in the schedule's draw slot, which runs just before
 * Foundry renders the canvas, never from inside initialize(). PIXI's render()
 * into a texture leaves that texture bound (and fires pre/postrender), so
 * drawing in the middle of Foundry's own work could redirect its drawing. This
 * also batches a light initialized several times in one frame into one draw.
 */
export const pendingDraws = new Set();
let draws = null;

const listeners = { updated: new Set(), drawn: new Set(), released: new Set() };
const subscribe = set => listener => { set.add(listener); return () => { set.delete(listener); }; };
function emit(set, ...args) {
  for (const listener of set) listener(...args);
}

/** `listener(source)` after a light's mask is brought up to date, whether or not a draw was queued for it. */
export const onMaskUpdated = subscribe(listeners.updated);
/** `listener(source, { texture, rect })` after a light's mask is drawn: its texture and the rect it now covers, scene px. */
export const onMaskDrawn = subscribe(listeners.drawn);
/** `listener(source)` as a light gives its mask up, before the texture goes. */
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
  pendingDraws.clear();
}

export function flushDraws() {
  const renderer = canvas?.app?.renderer;
  if (!renderer) return;
  if (!pendingDraws.size) return;
  const sources = [...pendingDraws];
  pendingDraws.clear();
  const spent = frameBudget("maskDraws");
  restoreTargetAfter(renderer, () => {
    // Never trail: past the frame budget, the rest wait for the next frame. Each light keeps only its
    // latest job, so the states in between are dropped and shadows catch up with the walls at once.
    for (let i = 0; i < sources.length; i++) {
      if (i > 0 && spent()) {
        for (const s of sources.slice(i)) pendingDraws.add(s);
        perf.deferred += sources.length - i;
        break;
      }
      try { drawMask(renderer, sources[i]); }
      catch (err) { fail(sources[i], err); }
    }
  });
}

const jobIsStale = (st, job, source) => !job || !st.rt || st.rt.destroyed || job.cache.destroyed || source.destroyed || job.hull?.mesh?.destroyed;

/** The mesh of a job's moving walls, or null when it has none left to draw. */
function dynamicMesh(job) {
  if (!job.dyn) return null;
  const mesh = job.dyn.hull ? job.dyn.hull.mesh : job.dyn.cache.wedge;
  return mesh && !mesh.destroyed && !job.dyn.cache.destroyed ? mesh : null;
}

/*
 * Moving walls (a door swinging): the static walls are drawn once into a base texture and copied each
 * frame, then only the moving ones are drawn on top. Redrawing every static wedge (with its finite-height
 * strips) for every light near the door, every frame, was the lag on opening and closing doors.
 */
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

/** The dynamic walls (moving door panels), added on top: their own small graph, no fill. */
function drawDynamic(renderer, target, job, mesh) {
  const u = mesh.shader.uniforms;
  u.uRect = job.rect; u.uSize = job.texels;
  u.uLight = job.light;
  u.uFar = job.far;
  u.uCFace = job.dyn.loc.face;
  u.uLightZ = job.lightZ;
  u.uFloor = job.floor;
  u.uMaxSteps = quality().finiteSteps;
  renderer.render(mesh, { renderTexture: target, clear: false });
}

const differs = (a, b) => !a || a.some((v, i) => v !== b[i]);

function drawMask(renderer, source) {
  const st = source[KEY];
  if (!st) return;
  const job = st.job;
  if (jobIsStale(st, job, source)) { st.drawnKey = null; return; }
  st.job = null;
  const moving = dynamicMesh(job);
  if (moving) {
    copyStaticBase(renderer, st, job);
    drawDynamic(renderer, st.rt, job, moving);
  } else {
    if (st.baseRt) { st.baseRt = dropTarget(st.baseRt); st.baseKey = null; }
    drawStatic(renderer, st.rt, job);
  }
  st.drawnKey = job.key;
  if (job.uvRect && differs(st.uvRect, job.uvRect)) { st.uvRect = job.uvRect; applyMaskUniforms(source); }
  emit(listeners.drawn, source, { texture: st.rt, rect: job.rect });
  perf.draws++;
}

/** The static walls of a mask job into a render texture: clear, room fill, wedges. */
function drawStatic(renderer, target, job) {
  const { rect, texels } = job;
  // The closed rooms (0.50.37: the whole level's, else the light's own walls').
  const cache = job.rooms && !job.rooms.destroyed ? job.rooms : job.cache, loc = job.rooms && !job.rooms.destroyed ? job.rloc : job.loc;
  // Clear: dark everywhere if the light is in a closed room (its room is
  // erased back to clear below), otherwise clear.
  setClearColor(target, loc.face ? 1 : 0);
  renderer.render(getEmptyStage(), { renderTexture: target, clear: true });
  if (cache.fill) {
    const u = cache.fillShader.uniforms;
    u.uRect = rect; u.uSize = texels;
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
  const wedge = job.hull ? job.hull.mesh : job.cache.wedge;
  if (wedge) {
    const u = wedge.shader.uniforms;
    u.uRect = rect; u.uSize = texels;
    u.uLight = job.light;
    u.uFar = job.far;
    u.uCFace = job.loc.face;
    u.uLightZ = job.lightZ;
    u.uFloor = job.floor;
    u.uMaxSteps = quality().finiteSteps;
    renderer.render(wedge, { renderTexture: target, clear: false });
  }
}

/** Alpha must be 1 with red: PIXI premultiplies the clear colour by its alpha. Dark here is sealed too (blue, 0.50.34). */
function setClearColor(rt, red) {
  const c = [red, 0, red, red];
  const base = rt.baseTexture;
  if (base.clear?.setValue) base.clear.setValue(c);
  else base.clearColor = c;
}

/*
 * Masks handed from a light to its rebuilt copy (0.53.2), by source id: { rt, uvRect, owner, at }. A light being
 * destroyed leaves its mask here (owner null) for up to MASK_HANDOVER_MS; its copy, if it comes, takes it over and shows
 * it until its own is drawn (Foundry v14 destroys the old source before it builds the new one). Never a drag preview's.
 */
const maskHandover = new Map();
const MASK_HANDOVER_MS = 1000;
const handoverId = source => (source?.isPreview ? null : source?.sourceId ?? null);
function ownMask(source, rt) {
  const id = handoverId(source);
  if (!id) return;
  const was = maskHandover.get(id);
  if (was && was.rt !== rt && !was.owner) dropTarget(was.rt);
  maskHandover.set(id, { rt, uvRect: null, owner: source, at: 0 });
}
function takeOverMask(source, tw, th) {
  const id = handoverId(source), e = id ? maskHandover.get(id) : null;
  if (!e || e.owner || e.rt.destroyed || e.rt.width !== tw || e.rt.height !== th) return null;
  return { rt: e.rt, uvRect: e.uvRect };
}
/** True when this light's mask now belongs to another light (its copy): leave it alive. */
function handMaskOver(source, st) {
  const id = handoverId(source), e = id ? maskHandover.get(id) : null;
  if (!e || e.rt !== st?.rt || (e.owner && e.owner !== source)) return false;
  e.owner = null; e.uvRect = st.uvRect ?? null; e.at = performance.now();
  later("softShadows.maskHandover", MASK_HANDOVER_MS + 50, () => sweepHandover());
  return true;
}
export function sweepHandover(all = false) {
  const now = performance.now();
  for (const [id, e] of maskHandover) {
    if (e.owner && !all) continue;
    if (all || e.rt.destroyed || now - e.at >= MASK_HANDOVER_MS) {
      if (!e.owner) dropTarget(e.rt);
      // A light torn down with the canvas still owns its mask: it destroys it itself.
      maskHandover.delete(id);
    }
  }
}

function releaseState(source, st) {
  if (st.rt && !handMaskOver(source, st)) dropTarget(st.rt);
  st.rt = null;
  st.baseSprite?.destroy();
  st.baseRt = dropTarget(st.baseRt); st.baseSprite = null; st.baseKey = null;
  if (st.dyn) { destroyHull(st.dyn.hull); releaseDynCache(st.dyn.cache); st.dyn = null; }
  if (st.cache) { st.cache.users--; st.cache = null; }
  if (st.rooms) { st.rooms.users--; st.rooms = null; }
  if (st.hull) { destroyHull(st.hull); st.hull = null; }
  st.detectTimer?.cancel(); st.detectTimer = null;
}

export function releaseMask(source) {
  setEnabled(source, false);
  emit(listeners.released, source);
  const st = source[KEY];
  if (st) releaseState(source, st);
  pendingDraws.delete(source);
}
