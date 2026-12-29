import { errorOnce } from "../../core/report.js";
import { beamSamples, roundUp, sceneAlpha } from "../../core/volume-geometry.js";
import { viewTransform } from "../../host/scene/canvas.js";
import { sizedTarget } from "../../host/render/gpu.js";
import { sourceRadius } from "../../host/scene/lights.js";
import { maskService } from "../../light/shape/mask-service.js";
import { scalesFor } from "../../light/animate/motion.js";
import { entriesById, entryCount, setUniforms } from "./entries.js";
import { orderDue, placeAboveTokens } from "./order.js";
import { rootAge, volumeRoot } from "./root.js";
import { label, setting, volumeQuality } from "./setup.js";
import { isSheetOpen } from "./sheets.js";
import { sightUniforms } from "./sight.js";
import { checkLights, noteFailure, rebuildForQuality, syncIfDue } from "./sync.js";
import { NO_CUT, tokenCut } from "./tokens.js";
import { intersectRect } from "../../../node_modules/panel-kit/lib/rect.js";

const NO_SHADE = { uShadeOn: 0 };

function shadeUniforms(e) {
  const mask = e.shaded ? maskService().maskOf(e.obj.lightSource) : null;
  if (!mask) {
    // The mask is gone (Soft Shadows off for this light): sync rebuilds the clip.
    if (e.shaded) checkLights();
    return NO_SHADE;
  }
  e.shadeRect ??= new Float32Array(4);
  e.shadeRect.set(mask.rect);
  return { uShadeOn: 1, uShadeTex: mask.texture, uShadeRect: e.shadeRect, uShadeDark: mask.darkness };
}

// The part of the scene on screen, in scene coordinates [x, y, w, h].
export function viewRect() {
  const scr = canvas.app?.renderer?.screen;
  // worldTransform lags a frame behind a pan, so the view comes from the stage's position, scale and pivot.
  const t = viewTransform();
  if (!scr || !t) return null;
  const x0 = -t.tx / t.a, y0 = -t.ty / t.d, x1 = (scr.width - t.tx) / t.a, y1 = (scr.height - t.ty) / t.d;
  return [Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)];
}

const RT_MAX = 2048;

// Draws a reduced entry's rays, mist and glow into its small texture, over the part on screen, at `density` texture px per
// scene px. The quad stretches it back and the full-resolution mask cuts it. Returns the pixels shaded.
function renderSoft(e, view, density) {
  const r = view ? intersectRect(e.rect, view) : e.rect;
  if (!r) { e.quad.visible = false; return 0; }
  // Two texture pixels of padding give the smooth stretch something at the edges.
  const pad = 2 / Math.max(density, 1e-6);
  const x = r[0] - pad, y = r[1] - pad, w = r[2] + 2 * pad, h = r[3] + 2 * pad;
  let tw = Math.ceil(w * density), th = Math.ceil(h * density);
  const fit = Math.min(1, RT_MAX / Math.max(tw, th));
  tw = Math.max(1, Math.ceil(tw * fit)); th = Math.max(1, Math.ceil(th * fit));
  // Sizes step by 16 px, so the target resizes only when its size class changes.
  const W = roundUp(tw, 16), H = roundUp(th, 16);
  e.quad.shader.uniforms.uAir = e.rt = sizedTarget(e.rt, W, H);
  const sx = W / w, sy = H / h;
  canvas.app.renderer.render(e.mesh, { renderTexture: e.rt, clear: true, transform: new PIXI.Matrix(sx, 0, 0, sy, -x * sx, -y * sy) });
  e.quad.visible = true;
  e.quad.geometry.getBuffer("aVertexPosition").update(new Float32Array([x, y, x + w, y, x, y + h, x + w, y + h]));
  return W * H;
}

let frame = 0;   // frames drawn, for the soft parts' turns
const stats = { frames: 0, cpuMs: 0, softPx: 0, motesPx: 0 };

// What the frames since the last reading cost, for watch(); then a fresh start.
export function takeStats() {
  const taken = { ...stats };
  Object.assign(stats, { frames: 0, cpuMs: 0, softPx: 0, motesPx: 0 });
  return taken;
}

// Per frame: catch changes, set time, zoom, darkness and beam samples, and draw the low-resolution parts.
export function tick() {
  const root = volumeRoot();
  if (!root) return;
  // Off for the world or for this client.
  const on = setting("thisClient") && setting("enabled") !== false;
  root.visible = on;
  if (!on) return;
  const t0 = performance.now();
  rebuildForQuality();
  try {
    if (orderDue()) placeAboveTokens(root);
    syncIfDue(root, t0);
  } catch (err) {
    errorOnce("volumes.draw", "volumetric light couldn't be drawn; it tries again each frame", err);
    if (noteFailure() && game.user?.isGM) ui.notifications?.error(label("DrawError"));
    return;
  }
  if (!entryCount()) return;
  const Q = volumeQuality();
  const time = rootAge() % 3600;
  const zoom = canvas.stage?.scale?.x || 1;
  const res = canvas.app?.renderer?.resolution || 1;
  const px = 1 / zoom;
  const darkness = canvas.environment?.darknessLevel ?? canvas.darknessLevel ?? 1;
  const base = sceneAlpha(darkness, setting("daylight"));
  const view = viewRect();
  const density = zoom * res * Q.resolution;   // texture px per scene px for the soft part
  // The soft part redraws every `every` frames, the lights taking turns; at once when the view moves, a light is built or its
  // sheet is open. Its noise drifts slowly, so the lower rate looks the same; the motes stay at full rate.
  const every = Math.max(1, Q.every);
  const viewKey = `${view ? view.map(v => Math.round(v)).join(",") : ""}|${density.toFixed(4)}`;
  frame++;
  let softPx = 0, motesPx = 0, turn = 0;
  let cut = null;
  try { cut = tokenCut(view, zoom * res); } catch (err) { errorOnce("volumes.tokenCut", "tokens couldn't be cut out of volumetric light; the air draws over them", err); }
  for (const [id, e] of entriesById()) {
    setUniforms(e, cut ?? NO_CUT);
    setUniforms(e, sightUniforms());
    setUniforms(e, shadeUniforms(e));
    // Beam samples follow how long the beam looks on screen; hysteresis stops flicker while zooming.
    if (e.beam) e.samples = beamSamples(e.beam.dist * density, Q.maxSamples, e.samples);
    setUniforms(e, { uTime: time, uPx: px, uOctaves: Q.octaves, uSamples: e.samples ?? Q.maxSamples, uAlpha: base * (e.intensity ?? 1) * scalesFor(e.doc).glow });
    copyGoboUniforms(e);
    const onScreen = view ? intersectRect(e.rect, view) : e.rect;
    const screenPx = onScreen ? onScreen[2] * onScreen[3] * (zoom * res) ** 2 : 0;
    if (e.reduced) {
      const due = every === 1 || !e.drawnOnce || e.viewKey !== viewKey || isSheetOpen(id) || (frame + turn) % every === 0;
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
  stats.frames++; stats.cpuMs += performance.now() - t0; stats.softPx += softPx; stats.motesPx += motesPx;
}

// The light's gobo tints its air: the gobo uniforms come from the light's own shader, with its square.
function copyGoboUniforms(e) {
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
  if ("pnGoboHw" in lu) v.pnGoboHw = lu.pnGoboHw;   // the texture's own wrap keeps the air seamless
  setUniforms(e, v);
  e.goboOn = true;
}
