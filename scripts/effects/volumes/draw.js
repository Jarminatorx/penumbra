import { errorOnce } from "../../core/report.js";
import { beamSamples, intersectRect, isVisible, sceneAlpha } from "../../core/volume-geometry.js";
import { viewTransform } from "../../host/scene/canvas.js";
import { sizedTarget } from "../../host/render/gpu.js";
import { sourceRadius, typeInForce } from "../../host/scene/lights.js";
import { describeLight } from "../../light/descriptor.js";
import { maskService } from "../../light/shape/mask-service.js";
import { scalesFor } from "../../light/animate/motion.js";
import { airEdge, build, changeKey, shadedByMask } from "./build.js";
import { volumeOf } from "./config.js";
import { destroyEntry, makeEntry, setUniforms } from "./entries.js";
import { candidates } from "./lights.js";
import { placeAboveTokens } from "./order.js";
import { anySheetOpen, pollSheets, sheetOpen } from "./sheets.js";
import { applyVisionFilter, sightUniforms } from "./sight.js";
import { L, Qof, qualityKey, roundUp, setting, state } from "./state.js";
import { NO_CUT, tokenCut } from "./tokens.js";

/** Looked over anyway this often (ms), in case a change came by a way no hook reports. */
const CHECK_MS = 500;

const NO_SHADE = { uShadeOn: 0 };

function shadeUniforms(e) {
  const mask = e.shaded ? maskService().maskOf(e.obj.lightSource) : null;
  if (!mask) {
    // The mask went (Soft Shadows off for this light): sync rebuilds the clip.
    if (e.shaded) state.check = true;
    return NO_SHADE;
  }
  e.shadeRect ??= new Float32Array(4);
  e.shadeRect.set(mask.rect);
  return { uShadeOn: 1, uShadeTex: mask.texture, uShadeRect: e.shadeRect, uShadeDark: mask.darkness };
}

/**
 * Bring every light's volume up to date: cheap checks per light, a rebuild
 * only for those that changed (or all, after scheduleSync()).
 */
function sync() {
  if (!state.root) return;
  const all = state.dirty;
  state.dirty = false;
  const seen = new Set();
  for (const [id, light] of candidates()) {
    const doc = light.document;
    const lightType = typeInForce(doc);
    if (lightType === "target") continue; // target markers never get a volume
    let vol;
    try { vol = volumeOf(doc); }
    catch (err) { errorOnce(`volumes.settings-${id}`, `light ${id}: its volume settings can't be read; it draws no volume`, err); continue; }
    if (!isVisible(vol)) continue;
    const src = light.lightSource;
    const points = src ? describeLight(src).hardShape?.points ?? null : null;
    const key = changeKey(light, lightType, vol);
    const shaded = shadedByMask(light, lightType);
    const edge = airEdge(light, lightType, shaded);
    let e = state.entries.get(id);
    if (e && !all && e.obj === light && e.points === points && e.pointCount === points?.length && e.key === key && e.shaded === shaded && e.edge === edge) {
      seen.add(id);
      continue;
    }
    const fresh = !e;
    e ??= makeEntry();
    if (!build(e, light, lightType, vol, edge)) {
      if (fresh) destroyEntry(e);
      continue;
    }
    Object.assign(e, { key, points, pointCount: points?.length, obj: light, shaded, edge, drawnOnce: false });
    state.entries.set(id, e);
    seen.add(id);
  }
  for (const [id, e] of state.entries) {
    if (!seen.has(id)) { destroyEntry(e); state.entries.delete(id); }
  }
  if (all) applyVisionFilter();
}

/** The part of the scene on screen, in scene coordinates [x, y, w, h]. */
export function viewRect() {
  const scr = canvas.app?.renderer?.screen;
  // The view now (stage position, scale, pivot), not worldTransform: it lags a frame behind a pan, and the
  // reduced-resolution rays and mist trailed by a frame at the screen's edge.
  const t = viewTransform();
  if (!scr || !t) return null;
  const x0 = -t.tx / t.a, y0 = -t.ty / t.d, x1 = (scr.width - t.tx) / t.a, y1 = (scr.height - t.ty) / t.d;
  return [Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)];
}

const RT_MAX = 2048;

/**
 * A reduced entry: draw the light's rays, mist and glow into its small texture,
 * covering only the part of the light on screen, at `density` texture px per
 * scene px. The sprite stretches it back over that part (smoothly), and
 * the full-resolution mask cuts it. Returns the pixels shaded.
 */
function renderSoft(e, view, density) {
  const r = view ? intersectRect(e.rect, view) : e.rect;
  if (!r) { e.sprite.visible = false; return 0; }
  // Pad by two texture pixels so the smooth stretch has something at the edges.
  const pad = 2 / Math.max(density, 1e-6);
  const x = r[0] - pad, y = r[1] - pad, w = r[2] + 2 * pad, h = r[3] + 2 * pad;
  let tw = Math.ceil(w * density), th = Math.ceil(h * density);
  const fit = Math.min(1, RT_MAX / Math.max(tw, th));
  tw = Math.max(1, Math.ceil(tw * fit)); th = Math.max(1, Math.ceil(th * fit));
  // Resize only when the size class changes (steps of 16 px), not every frame.
  const W = roundUp(tw, 16), H = roundUp(th, 16);
  e.sprite.texture = e.rt = sizedTarget(e.rt, W, H);
  const sx = W / w, sy = H / h;
  canvas.app.renderer.render(e.mesh, { renderTexture: e.rt, clear: true, transform: new PIXI.Matrix(sx, 0, 0, sy, -x * sx, -y * sy) });
  e.sprite.visible = true;
  e.sprite.position.set(x, y);
  e.sprite.width = w;
  e.sprite.height = h;
  return W * H;
}

/** Per frame: catch changes, then time, zoom, darkness, beam samples; draw the low-resolution parts. */
export function tick() {
  if (!state.root) return;
  // Volumetrics switched off (world, live once started) or off for this client.
  const on = setting("thisClient") && setting("enabled") !== false;
  state.root.visible = on;
  if (!on) return;
  const t0 = performance.now();
  const q = qualityKey();
  if (q !== state.quality) {
    // A new quality: other shaders and display objects; rebuild every light.
    for (const e of state.entries.values()) destroyEntry(e);
    state.entries.clear();
    state.quality = q;
    state.dirty = true;
  }
  try {
    if (state.orderDue) placeAboveTokens();
    pollSheets();
    // Looked over only when something may have changed (a light refreshed, created, updated, a sheet open for
    // live editing), or every CHECK_MS: going over every light every frame (its settings, a key of its state)
    // cost in big scenes.
    if (state.dirty || state.check || anySheetOpen() || t0 - state.syncedAt >= CHECK_MS) {
      state.check = false;
      state.syncedAt = t0;
      sync();
    }
  } catch (err) {
    errorOnce("volumes.draw", "volumetric light couldn't be drawn; it tries again each frame", err);
    if (!state.failed) {
      state.failed = true;
      if (game.user?.isGM) ui.notifications?.error(L("DrawError"));
    }
    return;
  }
  if (!state.entries.size) return;
  const Q = Qof();
  const time = ((performance.now() - state.t0) / 1000) % 3600;
  const zoom = canvas.stage?.scale?.x || 1;
  const res = canvas.app?.renderer?.resolution || 1;
  const px = 1 / zoom;
  const darkness = canvas.environment?.darknessLevel ?? canvas.darknessLevel ?? 1;
  const base = sceneAlpha(darkness, setting("daylight"));
  const view = viewRect();
  const density = zoom * res * Q.resolution;   // texture px per scene px for the soft part
  // The soft part (rays, mist, glow; low resolution) every `every` frames, the lights taking turns; at once when
  // the view moves, a light is (re)built or its sheet is open. Its noise drifts slowly, so 30 or 20 updates a
  // second look the same; the motes stay at full rate.
  const every = Math.max(1, Q.every);
  const viewKey = `${view ? view.map(v => Math.round(v)).join(",") : ""}|${density.toFixed(4)}`;
  state.frame++;
  let softPx = 0, motesPx = 0, turn = 0;
  let cut = null;
  try { cut = tokenCut(view, zoom * res); } catch (err) { errorOnce("volumes.tokenCut", "tokens couldn't be cut out of volumetric light; the air draws over them", err); }
  for (const [id, e] of state.entries) {
    setUniforms(e, cut ?? NO_CUT);
    setUniforms(e, sightUniforms());
    setUniforms(e, shadeUniforms(e));
    // Beam samples from how long the beam looks where it's drawn (hysteresis: no flicker while zooming).
    if (e.beam) e.samples = beamSamples(e.beam.dist * density, Q.maxSamples, e.samples);
    setUniforms(e, { uTime: time, uPx: px, uOctaves: Q.octaves, uSamples: e.samples ?? Q.maxSamples, uAlpha: base * (e.intensity ?? 1) * scalesFor(e.doc).glow });
    goboTint(e);
    const onScreen = view ? intersectRect(e.rect, view) : e.rect;
    const screenPx = onScreen ? onScreen[2] * onScreen[3] * (zoom * res) ** 2 : 0;
    if (e.reduced) {
      const due = every === 1 || !e.drawnOnce || e.viewKey !== viewKey || sheetOpen(id) || (state.frame + turn) % every === 0;
      turn++;
      if (due) {
        softPx += renderSoft(e, view, density);
        e.viewKey = viewKey;
        e.drawnOnce = true;
      }
      motesPx += screenPx;
    } else {
      softPx += screenPx;
    }
  }
  const st = state.stats;
  st.frames++; st.cpuMs += performance.now() - t0; st.softPx += softPx; st.motesPx += motesPx;
}

/**
 * The light's gobo tints its air: its gobo uniforms (image, map, spin and drift
 * as the light has them this frame) copied from its own shader, with its
 * square. Nothing when it has none.
 */
function goboTint(e) {
  const src = e.obj?.lightSource;
  const layer = src?.layers?.illumination;
  const lu = (layer?.shader ?? layer?.mesh?.shader)?.uniforms;
  if (!lu || !(lu.pnGoboOn > 0) || !lu.pnGobo) {
    if (e.goboOn) { setUniforms(e, { pnGoboOn: 0 }); e.goboOn = false; }
    return;
  }
  const r = sourceRadius(src) || 1;
  e.goboRect ??= new Float32Array(3);
  e.goboRect[0] = (src.data?.x ?? 0) - r; e.goboRect[1] = (src.data?.y ?? 0) - r; e.goboRect[2] = 2 * r;
  const v = { pnGoboOn: lu.pnGoboOn, pnGobo: lu.pnGobo, pnGoboTile: lu.pnGoboTile ?? 0, pnGoboMode: lu.pnGoboMode ?? 0, uGoboRect: e.goboRect };
  for (const k of ["pnGoboA", "pnGoboB", "pnGoboPolar", "pnGoboMove", "pnGoboFxA", "pnGoboFxB", "pnGoboFxC", "pnGoboFxD", "pnGoboOmni", "pnGoboFlow", "pnGoboP", "pnGoboFx", "pnGoboCoreZ"]) if (lu[k]) v[k] = lu[k];
  if ("pnGoboFxTile" in lu) v.pnGoboFxTile = lu.pnGoboFxTile;
  if ("pnGoboHw" in lu) v.pnGoboHw = lu.pnGoboHw;   // 0.50.30: the texture's own wrap (no seam in the air either)
  setUniforms(e, v);
  e.goboOn = true;
}
