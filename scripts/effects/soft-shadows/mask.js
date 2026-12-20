import { MODULE_ID } from "../../core/ids.js";
import { errorOnce } from "../../core/report.js";
import { locateLight, buildHullBuffers, stableMaskRect, FINITE_STEPS, WEDGE_VERT_HULL, WEDGE_FRAG, MAX_CONTAINING } from "../../core/soft-geometry.js";
import { pxPerUnit } from "../../host/canvas.js";
import { wallEpoch, isDynamicEdge, pruneEdgeMotion } from "../../host/edge-clock.js";
import { sourceRadius } from "../../host/lights.js";
import { quality } from "../../host/quality.js";
import { shouldSoften } from "./config.js";
import { applyMaskUniforms, setEnabled } from "./mask-shader.js";
import { debugSprites, drawDebugSprite } from "./overlays.js";
import { softSpec, viewStale } from "./spec.js";
import { KEY, debug, log, logOnce, perf, recordTiming } from "./state.js";
import { softVision } from "./vision.js";
import {
  lightEdges, edgesToSegments, wallReport, edgeKey, segmentSignature, getWallCache, roomCacheFor, makeMesh, acquireDynCache, releaseDynCache
} from "./walls.js";

let viewTimer = null;

/**
 * During and after a pan / zoom: redraw followView masks that no longer fit
 * the view. Throttled (not debounced), so a long drag doesn't run past the
 * mask's margin (outside its mask a light is unshadowed).
 */
export function scheduleViewRefit() {
  if (viewTimer) return;
  viewTimer = setTimeout(() => {
    viewTimer = null;
    for (const source of canvas?.effects?.lightSources?.values?.() ?? []) {
      const st = source?.[KEY];
      if (!st?.on || !st.spec?.followView || !viewStale(st.spec)) continue;
      try {
        st.spec = softSpec(source);
        updateMask(source);
      } catch (err) { fail(source, err); }
    }
  }, 100);
}

export function cancelViewRefit() {
  clearTimeout(viewTimer);
  viewTimer = null;
}

let warned = false;
export function fail(source, err) {
  console.error(`${MODULE_ID} | soft-shadows | failed for light source ${source?.sourceId}`, err);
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

export function updateMask(source) {
  if (!shouldSoften(source)) { setEnabled(source, false); return; }
  const st = (source[KEY] ??= {});
  const spec = st.spec ?? (st.spec = softSpec(source));
  const heights = spec.heights;
  const { from, edges, low } = lightEdges(source, heights, spec);
  if (from === "none") { logOnce("edges", "no edges for this light; left hard-edged"); setEnabled(source, false); return; }

  const t0 = performance.now();
  // Static walls: the cached graph while this light's static edges (and their heights) stay the same.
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
  // Dynamic walls: a small graph of their own (this light's), rebuilt only when they change.
  const dynSegments = edgesToSegments(dynamicEdges, from, heights, spec.skipBounds, source.level);
  const dynSig = dynSegments.length ? segmentSignature(dynSegments) : null;
  if ((st.dyn?.sig ?? null) !== dynSig) {
    if (st.dyn) { st.dyn.hull?.mesh?.destroy(); st.dyn.hull?.geometry?.destroy(); releaseDynCache(st.dyn.cache); }
    st.dyn = dynSig ? { sig: dynSig, cache: acquireDynCache(dynSegments, dynSig), hull: null } : null;
  }
  st.edgesFrom = from;
  const { x, y, bulb, range } = spec;
  // A far light's parallel rays (see segmentOcclusion): [x, y, distance], or none.
  const farDir = spec.hull && spec.farDir ? spec.farDir : null;
  const loc = locateLight(cache.graph, x, y);
  // Closed rooms from the whole level: the fill (sealed off: no light at all) comes from these.
  let rooms = null;
  try { rooms = roomCacheFor(source, heights, spec); } catch (err) { errorOnce("soft.rooms", "a light's rooms couldn't be traced; its raised walls cast no room shadows", err); }
  if (st.rooms !== rooms) { if (st.rooms) st.rooms.users--; if (rooms) rooms.users++; st.rooms = rooms; }
  const rloc = rooms ? locateLight(rooms.graph, x, y) : loc;

  // The mask covers spec.rect (an ordinary light: its bounding square, the
  // same square vUvs spans), grown to a rect on a stable texel grid (see
  // stableMaskRect: a spotlight's pool moving with its target used to shift
  // and rescale the texels every frame, so its shadows shimmered and jumped).
  // About one texel per scene pixel, capped.
  const fitted = stableMaskRect(spec.rect, spec.maxTexels, st.texelSize, quality().maskTexel ?? 1);
  st.texelSize = fitted.size;
  const maskRect = fitted.rect;
  const [rx, ry, rw, rh] = maskRect;
  const { tw, th } = fitted;
  if (!st.rt || st.rt.destroyed) {
    // 0.53.2: a light rebuilt (Wall Height rebuilds every light on any token change) takes over its old mask, shown
    // until its own is drawn: a new, blank mask read as lit everywhere for a frame (a flash, and Foundry's fog
    // recorded the shadowed floor as explored).
    const old = takeOverMask(source, tw, th);
    if (old) { st.rt = old.rt; if (old.uvRect) st.uvRect = old.uvRect; }
    else st.rt = PIXI.RenderTexture.create({ width: tw, height: th, resolution: 1 });
    st.rtGen = (st.rtGen ?? 0) + 1;
    ownMask(source, st.rt);
  }
  else if (st.rt.width !== tw || st.rt.height !== th) { st.rt.resize(tw, th); st.rtGen = (st.rtGen ?? 0) + 1; }
  const rect = new Float32Array(maskRect);
  const texels = new Float32Array([tw, th]);
  // Where the mask sits in the light's own vUvs (its bounding square).
  const r = sourceRadius(source), sx = source.data.x - r, sy = source.data.y - r;
  // The light's layers move to a new mask rect when the mask is drawn there (drawMask), not before: a
  // view-following mask refit on a pan was read at its new place a frame before it was drawn (shadows jumped).
  const uvRect = new Float32Array([(rx - sx) / (2 * r), (ry - sy) / (2 * r), rw / (2 * r), rh / (2 * r)]);
  if (!st.uvRect || !st.drawnKey) st.uvRect = uvRect;

  // Far lights: per-light coverage polygons (cached while light and walls stay put).
  let hull = null;
  if (spec.hull) {
    const key = `${cache.sig}|${x.toFixed(1)},${y.toFixed(1)},${bulb.toFixed(2)}|${maskRect.map(v => v.toFixed(1)).join(",")}`;
    if (st.hull?.key !== key || st.hull.cache !== cache) {
      st.hull?.mesh?.destroy();
      st.hull?.geometry?.destroy();
      const b = buildHullBuffers(cache.graph, { x, y, r: bulb, dir: farDir }, maskRect);
      let mesh = null, geometry = null;
      if (cache.graph.edges.length) {
        geometry = new PIXI.Geometry()
          .addAttribute("aSegment", b.aSegment, 4)
          .addAttribute("aInfo", b.aInfo, 4)
          .addAttribute("aFaces", b.aFaces, 2)
          .addAttribute("aBounds", b.aBounds, 4)
          .addAttribute("aPos", b.aPos, 2)
          .addIndex(b.index);
        cache.hullShader ??= PIXI.Shader.from(WEDGE_VERT_HULL, WEDGE_FRAG, {
          uRect: new Float32Array(4), uSize: new Float32Array(2), uLight: new Float32Array(4), uFar: new Float32Array(3), uCFace: 0, uLightZ: 1e30, uFloor: 0, uMaxSteps: FINITE_STEPS
        });
        mesh = makeMesh(geometry, cache.hullShader, PIXI.BLEND_MODES.ADD);
      }
      st.hull = { key, cache, mesh, geometry };
    }
    hull = st.hull;
  }
  // The dynamic walls' hull (far lights): rebuilt with them, or when the light / mask moves.
  let dyn = null;
  if (st.dyn) {
    const dc = st.dyn.cache;
    dyn = { cache: dc, loc: locateLight(dc.graph, x, y), hull: null };
    if (spec.hull && dc.graph.edges.length) {
      const key = `${st.dyn.sig}|${x.toFixed(1)},${y.toFixed(1)},${bulb.toFixed(2)}|${maskRect.map(v => v.toFixed(1)).join(",")}`;
      if (st.dyn.hull?.key !== key) {
        st.dyn.hull?.mesh?.destroy();
        st.dyn.hull?.geometry?.destroy();
        const b = buildHullBuffers(dc.graph, { x, y, r: bulb, dir: farDir }, maskRect);
        const geometry = new PIXI.Geometry()
          .addAttribute("aSegment", b.aSegment, 4)
          .addAttribute("aInfo", b.aInfo, 4)
          .addAttribute("aFaces", b.aFaces, 2)
          .addAttribute("aBounds", b.aBounds, 4)
          .addAttribute("aPos", b.aPos, 2)
          .addIndex(b.index);
        dc.hullShader ??= PIXI.Shader.from(WEDGE_VERT_HULL, WEDGE_FRAG, {
          uRect: new Float32Array(4), uSize: new Float32Array(2), uLight: new Float32Array(4), uFar: new Float32Array(3), uCFace: 0, uLightZ: 1e30, uFloor: 0, uMaxSteps: FINITE_STEPS
        });
        st.dyn.hull = { key, mesh: makeMesh(geometry, dc.hullShader, PIXI.BLEND_MODES.ADD), geometry };
      }
      dyn.hull = st.dyn.hull;
    }
  }

  const k = pxPerUnit();
  st.heights = { ...heights, low, finite: [...segments, ...dynSegments].filter(sg => Number.isFinite(sg.topA) || Number.isFinite(sg.botA)).length, dynamic: dynSegments.length };
  st.wallReport = debug || st.wantReport ? wallReport(source, edges, heights, spec) : null;
  const lightZ = heights.z != null ? heights.z * k : 1e30, floorPx = heights.floor * k;
  // 0.53.3: a lamp's or spotlight's walls below its bulb (or hanging), for the rules' short-wall shadows (inPointShadow).
  st.lowWalls = !farDir && heights.z != null ? {
    lx: x, ly: y, H: heights.z, floor: heights.floor,
    walls: [...segments, ...dynSegments].filter(sg => Number.isFinite(sg.topA) || Number.isFinite(sg.botA))
      .map(sg => ({ ax: sg.ax, ay: sg.ay, bx: sg.bx, by: sg.by, top: Number.isFinite(sg.topA) ? sg.topA / k : Infinity, bottom: Number.isFinite(sg.botA) ? sg.botA / k : -Infinity }))
  } : null;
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
  if (!st.wantReport) recordTiming(source, st, performance.now() - t0);
  drawDebugSprite(source);
  if (debug) {
    log(`mask light=${source.sourceId} x=${x.toFixed(0)} y=${y.toFixed(0)} range=${range.toFixed(0)} bulb=${bulb.toFixed(1)}`
      + ` face=${loc.face} level=${source.level?.id ?? "none"} walls=${cache.graph.edges.length} edges=${from} texels=${tw}x${th}${spec.hull ? " hull" : ""}`
      + ` z=${heights.z ?? "off"} floor=${heights.floor} finite=${st.heights.finite} added=${low}`
      + ` shaders=${patched} ms=${(performance.now() - t0).toFixed(2)}`);
  }
}

/*
 * Masks are drawn once per frame, from a ticker callback that runs just before
 * Foundry renders the canvas, never from inside initialize(). PIXI's render()
 * into a texture leaves that texture bound (and fires pre/postrender), so
 * drawing in the middle of Foundry's own work could redirect its drawing. This
 * also batches a light initialized several times in one frame into one draw.
 */
export const pendingDraws = new Set();
let drawTickerOn = false;
/** Mask drawing per frame, ms: past it, the remaining lights are drawn next frame (from their latest state). */
const DRAW_BUDGET_MS = 6;

function queueDraw(source) {
  pendingDraws.add(source);
  const ticker = canvas?.app?.ticker;
  if (!drawTickerOn && ticker) {
    // Application's render runs at UPDATE_PRIORITY.LOW; run just before it.
    ticker.add(flushDraws, null, (PIXI.UPDATE_PRIORITY?.LOW ?? -25) + 1);
    drawTickerOn = true;
  }
}

export function startDrawTicker() {
  const ticker = canvas?.app?.ticker;
  if (!drawTickerOn && ticker) {
    ticker.add(flushDraws, null, (PIXI.UPDATE_PRIORITY?.LOW ?? -25) + 1);
    drawTickerOn = true;
  }
}

export function stopDrawTicker() {
  canvas?.app?.ticker?.remove(flushDraws, null);
  drawTickerOn = false;
  pendingDraws.clear();
}

export function flushDraws() {
  const renderer = canvas?.app?.renderer;
  if (!renderer) return;
  if (!pendingDraws.size) return;
  const sources = [...pendingDraws];
  pendingDraws.clear();
  const prev = renderer.renderTexture.current ?? null;
  const t0 = performance.now();
  try {
    // Never trail: past the frame budget, the rest wait for the next frame. Each light keeps only its
    // latest job, so the states in between are dropped and shadows catch up with the walls at once.
    for (let i = 0; i < sources.length; i++) {
      if (i > 0 && performance.now() - t0 > DRAW_BUDGET_MS) {
        for (const s of sources.slice(i)) pendingDraws.add(s);
        perf.deferred += sources.length - i;
        break;
      }
      try { drawMask(renderer, sources[i]); }
      catch (err) { fail(sources[i], err); }
    }
  } finally {
    // Put back whatever was bound, unless it has been destroyed meanwhile.
    const ok = prev && !prev.destroyed && prev.baseTexture && !prev.baseTexture.destroyed;
    renderer.renderTexture.bind(ok ? prev : null);
  }
}

function drawMask(renderer, source) {
  const st = source[KEY];
  const job = st?.job;
  if (!job || !st.rt || st.rt.destroyed || job.cache.destroyed || source.destroyed || job.hull?.mesh?.destroyed) { if (st) st.drawnKey = null; return; }
  st.job = null;
  const { cache, loc, rect, texels } = job;
  const dw = job.dyn ? (job.dyn.hull ? job.dyn.hull.mesh : job.dyn.cache.wedge) : null;
  const hasDyn = !!(dw && !dw.destroyed && !job.dyn.cache.destroyed);
  // Moving walls (a door swinging): the static walls are drawn once into a base texture and copied each
  // frame, then only the moving ones are drawn on top. Redrawing every static wedge (with its finite-height
  // strips) for every light near the door, every frame, was the lag on opening and closing doors.
  if (hasDyn) {
    const tw = st.rt.width, th = st.rt.height;
    if (!st.baseRt || st.baseRt.destroyed) { st.baseRt = PIXI.RenderTexture.create({ width: tw, height: th, resolution: 1 }); st.baseKey = null; }
    else if (st.baseRt.width !== tw || st.baseRt.height !== th) { st.baseRt.resize(tw, th); st.baseKey = null; }
    if (st.baseKey !== job.baseKey) {
      drawStatic(renderer, st.baseRt, job);
      st.baseKey = job.baseKey;
      perf.baseDraws = (perf.baseDraws ?? 0) + 1;
    } else perf.baseCopies = (perf.baseCopies ?? 0) + 1;
    const copy = (st.baseSprite ??= new PIXI.Sprite());
    copy.texture = st.baseRt;
    copy.blendMode = PIXI.BLEND_MODES.NONE ?? PIXI.BLEND_MODES.NORMAL;
    setClearColor(st.rt, 0);
    renderer.render(copy, { renderTexture: st.rt, clear: true });
  } else {
    if (st.baseRt) { st.baseRt.destroy(true); st.baseRt = null; st.baseKey = null; }
    drawStatic(renderer, st.rt, job);
  }
  // The dynamic walls (moving door panels), added on top: their own small graph, no fill.
  if (hasDyn) {
    const u = dw.shader.uniforms;
    u.uRect = rect; u.uSize = texels;
    u.uLight = job.light;
    u.uFar = job.far;
    u.uCFace = job.dyn.loc.face;
    u.uLightZ = job.lightZ;
    u.uFloor = job.floor;
    u.uMaxSteps = quality().finiteSteps ?? FINITE_STEPS;
    renderer.render(dw, { renderTexture: st.rt, clear: false });
  }
  st.drawnKey = job.key;
  st.drawnAt = performance.now();
  if (job.uvRect && (!st.uvRect || st.uvRect.some((v, i) => v !== job.uvRect[i]))) { st.uvRect = job.uvRect; applyMaskUniforms(source); }
  // Its soft vision edge reads this mask (0.50.39): Foundry's vision drawn again on the next frame.
  // 0.50.41: and its mesh reads the mask where it now lies (a view-following mask moves on a pan or zoom: with the
  // old rect the soft vision edge was drawn offset until Foundry next redrew its vision).
  const sv = softVision.meshes.get(source);
  if (sv && !sv.mesh.destroyed) {
    const u = sv.mesh.shader.uniforms;
    u.uMask = st.rt; u.uRect = job.rect;
    if (canvas?.masks?.vision) canvas.masks.vision.renderDirty = true;
  }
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
    u.uMaxSteps = quality().finiteSteps ?? FINITE_STEPS;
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
  if (was && was.rt !== rt && !was.owner && !was.rt.destroyed) was.rt.destroy(true);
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
  setTimeout(sweepHandover, MASK_HANDOVER_MS + 50);
  return true;
}
export function sweepHandover(all = false) {
  const now = performance.now();
  for (const [id, e] of maskHandover) {
    if (e.owner && !all) continue;
    if (all || e.rt.destroyed || now - e.at >= MASK_HANDOVER_MS) {
      if (!e.owner && !e.rt.destroyed) e.rt.destroy(true);
      // A light torn down with the canvas still owns its mask: it destroys it itself.
      maskHandover.delete(id);
    }
  }
}

export function releaseMask(source) {
  setEnabled(source, false);
  const sv = softVision.meshes.get(source);
  if (sv) { sv.mesh.destroy(); sv.geometry.destroy(); softVision.meshes.delete(source); if (canvas?.masks?.vision) canvas.masks.vision.renderDirty = true; }
  const st = source[KEY];
  if (st?.rt && !handMaskOver(source, st)) st.rt.destroy(true);
  if (st) st.rt = null;
  st?.baseRt?.destroy(true);
  st?.baseSprite?.destroy();
  if (st) { st.baseRt = null; st.baseSprite = null; st.baseKey = null; }
  if (st?.dyn) { st.dyn.hull?.mesh?.destroy(); st.dyn.hull?.geometry?.destroy(); releaseDynCache(st.dyn.cache); st.dyn = null; }
  if (st?.cache) { st.cache.users--; st.cache = null; }
  if (st?.rooms) { st.rooms.users--; st.rooms = null; }
  if (st?.hull) { st.hull.mesh?.destroy(); st.hull.geometry?.destroy(); st.hull = null; }
  pendingDraws.delete(source);
  const sprite = debugSprites.get(source);
  if (sprite) { sprite.destroy(); debugSprites.delete(source); }
}
