import { MIN_TEXEL, texelFactor } from "../../core/soft-shadows/geometry.js";
import { sourceRadius, lightSources } from "../../host/scene/lights.js";
import { lightSurfaces } from "../../host/scene/surfaces.js";
import { lightHeights } from "../../host/walls/heights.js";
import { quality } from "../../host/settings/quality.js";
import { describeLight } from "../../light/descriptor.js";
import { lightConfig } from "./config.js";
import { KEY } from "./state.js";
import { gridSize } from "../../host/scene/canvas.js";

// Soft Shadows' view of a light; a type adjusts it through its softSpec. Lengths (x, y, bulb, range, radius, rect) are scene px.
// surfaces are what lies between its bulb and its floor and stops it (host/scene/surfaces.js); a type may give its own.
// heights.z null means walls stand full height; followView covers only the part of rect in view and redraws as the view moves.
export function softSpec(source) {
  const cfg = lightConfig(source);
  const x = source.data.x, y = source.data.y, r = sourceRadius(source);
  const base = {
    x, y, radius: r, range: r,
    bulb: Math.min(cfg.size * gridSize(), 0.95 * r),
    heights: lightHeights(source),
    rect: [x - r, y - r, 2 * r, 2 * r], maxTexels: maskMaxTexels(),
    lit: null, detect: "reach", hull: false, skipBounds: false, surfaces: null
  };
  const typeSpec = describeLight(source).softSpec;
  const spec = typeSpec ? { ...base, ...typeSpec(base, cfg) } : base;
  spec.surfaces ??= roofsBelow(source, spec);
  // A mask that follows the view takes its density from maxTexels.
  return spec.followView ? fitToView({ ...spec, texel: quality().maskTexel }) : { ...spec, texel: zoomTexel(spec.rect) };
}

// The surfaces a lamp shines down on. As in Foundry's rules, a lamp level with one is above it. A token's light falls on
// the floor the token stands on, so nothing lies between.
function roofsBelow(source, { x: lampX, y: lampY, heights: { z, floor, isToken }, rect: [rx, ry, rw, rh] }) {
  if (z === null || isToken) return [];
  // A ray from the lit area to the lamp may cross a roof anywhere between; a spotlight's pool lies off to one side.
  const left = Math.min(lampX, rx), right = Math.max(lampX, rx + rw), top = Math.min(lampY, ry), bottom = Math.max(lampY, ry + rh);
  const near = ring => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < ring.length; i += 2) { x0 = Math.min(x0, ring[i]); x1 = Math.max(x1, ring[i]); y0 = Math.min(y0, ring[i + 1]); y1 = Math.max(y1, ring[i + 1]); }
    return x1 > left && x0 < right && y1 > top && y0 < bottom;
  };
  return lightSurfaces(source.level ?? canvas.level).filter(s => s.elevation > floor && s.elevation <= z && s.rings.some(near));
}

// maskTexel is a size on screen in CSS px; a mask out of view is never finer than at zoom 1.
const MAX_TEXEL = 8;
function zoomTexel(rect) {
  return Math.min(MAX_TEXEL, viewTexel(rect) * maskBudget().factor);
}

function viewTexel(rect) {
  const base = quality().maskTexel, v = viewRect(VIEW_MARGIN);
  if (!v) return base;
  const onScreen = Math.min(MAX_TEXEL, Math.max(MIN_TEXEL, base / v.zoom));
  return intersect(rect, v) ? onScreen : Math.max(base, onScreen);
}

const BYTES_A_TEXEL = 4;
const BUDGET_EVERY_MS = 250;
let budget = { at: -Infinity, bytes: 0, wanted: 0, factor: 1 };

// The bytes a lamp's mask takes at the density the view asks; nothing for a mask outside the budget.
function wantedBytes(st) {
  const spec = st?.on ? st.spec : null;
  if (!spec || spec.followView) return 0;
  const [, , w, h] = spec.rect;
  const texel = Math.max(viewTexel(spec.rect), Math.max(w, h) / spec.maxTexels);
  // A lamp with moving walls keeps a static copy of its mask beside it.
  return (w / texel) * (h / texel) * BYTES_A_TEXEL * (st.baseRt ? 2 : 1);
}

// The budget for every lamp's and spotlight's mask together, what they want, and the factor their texels grow by to fit.
// A mask that follows the view stands outside the budget; masks can exceed it by ZOOM_SLACK before a redraw.
export function maskBudget() {
  const now = performance.now();
  if (now - budget.at < BUDGET_EVERY_MS) return budget;
  const bytes = quality().maskBudgetMB * 2 ** 20;
  let wanted = 0;
  for (const source of lightSources()) wanted += wantedBytes(source[KEY]);
  budget = { at: now, bytes, wanted, factor: texelFactor(wanted, bytes) };
  return budget;
}

// Whether a mask's texel is more than ZOOM_SLACK from the one the view asks of it.
export function texelStale(spec) {
  const ratio = zoomTexel(spec.rect) / spec.texel;
  return ratio > ZOOM_SLACK || ratio < 1 / ZOOM_SLACK;
}

const VIEW_MARGIN = 0.35;   // of the screen, each side
const ZOOM_SLACK = 1.3;     // redraw a lamp's mask when its texel is off by more than this factor

// The world rect in view, with margin as a fraction of the screen each side; null without a view.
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

// Narrows a followView spec's rect to the view and keeps the full rect as spec.fullRect.
function fitToView(spec) {
  const v = viewRect(VIEW_MARGIN);
  if (!v) return spec;
  const fullRect = spec.rect;
  const rect = intersect(fullRect, v);
  // With none of it in view, the whole rect gets a coarse mask.
  if (!rect) return { ...spec, fullRect, view: { zoom: v.zoom, rect: null } };
  const want = Math.ceil(Math.max(rect[2], rect[3]) * v.density);
  return { ...spec, fullRect, rect, maxTexels: Math.max(256, Math.min(spec.maxTexels, want)), view: { zoom: v.zoom, rect } };
}

// Whether a followView mask has left the view or the zoom has changed.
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

export function bulbRadius(source) {
  return (source[KEY]?.spec ?? softSpec(source)).bulb;
}

function maskMaxTexels() {
  return quality().softMask;
}
