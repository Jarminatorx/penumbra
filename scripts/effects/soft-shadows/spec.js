import { MIN_TEXEL, texelFactor } from "../../core/soft-geometry.js";
import { sourceRadius } from "../../host/lights.js";
import { lightHeights } from "../../host/heights.js";
import { quality } from "../../host/quality.js";
import { describeLight } from "../../light/descriptor.js";
import { lightConfig } from "./config.js";
import { KEY } from "./state.js";

/**
 * How Soft Shadows sees a light. Defaults (an ordinary light): bulb at the
 * light's position and height, mask over its bounding square, potential =
 * full to the bright radius then fading. A kind may adjust it with its
 * softSpec(source, spec, cfg) (Spot: floor at the target; Directional: a
 * bulb far away, mask over the scene).
 * - x, y: bulb centre (px); bulb: its radius (px); range: walls further than
 *   this from the bulb are ignored; radius: the light's radius (lit circle)
 * - heights: { z, floor } elevations (z null = walls full height)
 * - rect: mask rect [x, y, w, h] (world px); maxTexels: mask resolution cap
 * - lit: flat points of the lit shape (default: the light's circle)
 * - detect: "reach" (union of sweeps from the bulb's rim) | "hard"
 * - hull: coverage from wall hulls (far lights); skipBounds: ignore scene bounds
 * - followView: the mask covers only the part of rect in view (plus a margin),
 *   at about screen density, and is redrawn when the view leaves it or the
 *   zoom changes (directional lights: rect is the whole scene, far too big
 *   for one sharp texture)
 */
export function softSpec(source) {
  const cfg = lightConfig(source);
  const x = source.data.x, y = source.data.y, r = sourceRadius(source);
  const base = {
    x, y, radius: r, range: r,
    bulb: Math.min(cfg.size * canvas.dimensions.size, 0.95 * r),
    heights: lightHeights(source),
    rect: [x - r, y - r, 2 * r, 2 * r], maxTexels: maskMaxTexels(),
    lit: null, detect: "reach", hull: false, skipBounds: false
  };
  const kindSpec = describeLight(source).softSpec;
  const spec = kindSpec ? { ...base, ...kindSpec(base, cfg) } : base;
  // A mask that follows the view takes its density from maxTexels.
  return spec.followView ? fitToView({ ...spec, texel: quality().maskTexel ?? 1 }) : { ...spec, texel: zoomTexel(spec.rect) };
}

/*
 * A mask's texel in scene px. The quality's maskTexel is its size on screen (in CSS px, so a dense display costs no
 * more), which holds texture memory to what the screen shows at any zoom. A mask out of view is never finer than at
 * zoom 1: zoomed in, only the lamps on screen pay for the detail.
 */
const MAX_TEXEL = 8;
function zoomTexel(rect) {
  return Math.min(MAX_TEXEL, viewTexel(rect) * maskBudget().factor);
}

function viewTexel(rect) {
  const base = quality().maskTexel ?? 1, v = viewRect(VIEW_MARGIN);
  if (!v) return base;
  const onScreen = Math.min(MAX_TEXEL, Math.max(MIN_TEXEL, base / v.zoom));
  return intersect(rect, v) ? onScreen : Math.max(base, onScreen);
}

const BYTES_A_TEXEL = 4;
const BUDGET_EVERY_MS = 250;
let budget = { at: -Infinity, bytes: 0, wanted: 0, factor: 1 };

/** What a lamp's mask would take at the density the view asks of it; nothing for a mask outside the budget. */
function wantedBytes(st) {
  const spec = st?.on ? st.spec : null;
  if (!spec || spec.followView) return 0;
  const [, , w, h] = spec.rect;
  const texel = Math.max(viewTexel(spec.rect), Math.max(w, h) / spec.maxTexels);
  // A lamp with moving walls keeps a static copy of its mask beside it.
  return (w / texel) * (h / texel) * BYTES_A_TEXEL * (st.baseRt ? 2 : 1);
}

/**
 * The quality's budget for every lamp's and spotlight's mask together, what they would take at the density the view
 * asks, and the factor their texels grow by to fit: `{ bytes, wanted, factor }`. Worked out at most four times a
 * second. A mask that follows the view (a directional light's) stands outside it: maxTexels alone bounds it. A mask
 * is redrawn once its texel is ZOOM_SLACK off, so the masks can stand over the budget by that slack.
 */
export function maskBudget() {
  const now = performance.now();
  if (now - budget.at < BUDGET_EVERY_MS) return budget;
  const bytes = quality().maskBudgetMB * 2 ** 20;
  let wanted = 0;
  for (const source of canvas.effects.lightSources.values()) wanted += wantedBytes(source[KEY]);
  budget = { at: now, bytes, wanted, factor: texelFactor(wanted, bytes) };
  return budget;
}

/** Whether a mask's texel is more than ZOOM_SLACK from the one the present view asks of it. */
export function texelStale(spec) {
  const ratio = zoomTexel(spec.rect) / spec.texel;
  return ratio > ZOOM_SLACK || ratio < 1 / ZOOM_SLACK;
}

const VIEW_MARGIN = 0.35;   // of the screen, each side
const ZOOM_SLACK = 1.3;     // redraw a lamp's mask when its texel is off by more than this factor

/** The world rect in view (margin as a fraction of the screen each side), zoom and density; null without a view. */
function viewRect(margin = 0) {
  const stage = canvas?.stage, renderer = canvas?.app?.renderer, screen = renderer?.screen;
  const zoom = stage?.scale?.x;
  if (!(zoom > 0) || !screen?.width || !stage.pivot) return null;
  const w = screen.width / zoom, h = screen.height / zoom;
  return {
    x: stage.pivot.x - w * (0.5 + margin), y: stage.pivot.y - h * (0.5 + margin),
    width: w * (1 + 2 * margin), height: h * (1 + 2 * margin),
    zoom, density: zoom * (renderer.resolution || 1)
  };
}

function intersect([ax, ay, aw, ah], r) {
  const x0 = Math.max(ax, r.x), y0 = Math.max(ay, r.y);
  const x1 = Math.min(ax + aw, r.x + r.width), y1 = Math.min(ay + ah, r.y + r.height);
  return x1 > x0 && y1 > y0 ? [x0, y0, x1 - x0, y1 - y0] : null;
}

/** Narrow a followView spec's rect to the view; keeps the full rect as spec.fullRect. */
function fitToView(spec) {
  const v = viewRect(VIEW_MARGIN);
  if (!v) return spec;
  const fullRect = spec.rect;
  const rect = intersect(fullRect, v);
  // Nothing of it in view: a coarse mask of the whole thing (redrawn once it's in view).
  if (!rect) return { ...spec, fullRect, view: { zoom: v.zoom, rect: null } };
  const want = Math.ceil(Math.max(rect[2], rect[3]) * v.density);
  return { ...spec, fullRect, rect, maxTexels: Math.max(256, Math.min(spec.maxTexels, want)), view: { zoom: v.zoom, rect } };
}

/** Whether a followView mask no longer fits the view (moved out of it, or zoom changed). */
export function viewStale(spec) {
  const v = viewRect(0);
  if (!v || !spec?.view) return false;
  const ratio = v.zoom / spec.view.zoom, slack = quality().zoomSlack;
  if (ratio > slack || ratio < 1 / slack) return true;
  const needed = intersect(spec.fullRect, v);
  if (!needed) return false;
  if (!spec.view.rect) return true;
  const [x, y, w, h] = spec.view.rect, eps = 1;
  return needed[0] < x - eps || needed[1] < y - eps || needed[0] + needed[2] > x + w + eps || needed[1] + needed[3] > y + h + eps;
}

/** Bulb radius in px for a source (from its spec). */
export function bulbRadius(source) {
  return (source[KEY]?.spec ?? softSpec(source)).bulb;
}

/**
 * Largest mask side, from the client's quality setting (1024 / 2048 / 4096).
 * A mask never gets more than one texel per scene pixel. (Was a fixed 1024:
 * big lights, spotlights over a wide area especially, came out blocky.)
 */
function maskMaxTexels() {
  return quality().softMask;
}
