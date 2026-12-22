import { MODULE_ID } from "../../core/ids.js";
import { pointInPolygon } from "../../core/polygon.js";
import { errorOnce } from "../../core/report.js";
import { lightType } from "../../host/scene/lights.js";
import { defineFeature, isRunning } from "../../host/lifecycle/feature.js";
import { gridSize } from "../../host/scene/canvas.js";

// Opacity of the markers (the altitude arc, a target's crosshair), so the scene shows through.
const MARK_ALPHA = 0.75;

// Icons sit under the light's controls so core's centre dot stays on top; unturned, a cone or arrow points down (+y).
const ICON_ALPHA = 0.85;        // at rest
const ICON_DRAG_ALPHA = 0.3;    // a drag copy, so what's under it shows
const ICON_SQUARES = { point: 0.85, spot: 1.7, directional: 0.85 };   // the picture's side, in grid squares
const ICON_FILES = { point: "light-point.webp", spot: "light-spot.webp", directional: "light-directional.webp" };
const iconTextures = new Map();

const icons = new WeakMap(), iconTypes = new WeakMap(), marks = new WeakMap(), hiddenWas = new WeakMap(), ownHitAreas = new WeakMap();

export const iconOf = light => icons.get(light) ?? null;
export const markOf = light => marks.get(light) ?? null;
export const hiddenByPeel = obj => hiddenWas.has(obj);
function dropMark(light) {
  const m = marks.get(light);
  if (!m) return;
  m.destroy();
  marks.delete(light);
}

// Loaded once; a sprite shows it when it arrives.
function iconTexture(iconType) {
  const file = ICON_FILES[iconType];
  if (!file || !globalThis.PIXI?.Texture?.from) return null;
  let t = iconTextures.get(iconType);
  if (!t || t.baseTexture?.destroyed) {
    t = PIXI.Texture.from(`modules/${MODULE_ID}/icons/${file}`);
    iconTextures.set(iconType, t);
  }
  return t;
}

function underControls(light, obj) {
  const kids = light.children ?? [];
  const ci = light.controls ? kids.indexOf(light.controls) : -1;
  const at = kids.indexOf(obj);
  if (ci < 0) { if (at < 0) light.addChild(obj); return; }
  if (at >= 0 && at < ci) return;
  if (typeof light.addChildAt === "function") light.addChildAt(obj, at >= 0 ? ci - 1 : ci);
  else { if (at >= 0) kids.splice(at, 1); kids.splice(kids.indexOf(light.controls), 0, obj); obj.parent = light; }
}

// rotation is radians, clockwise on screen, with 0 pointing down; `at` defaults to the light's position.
export function placeIcon(light, iconType, { rotation = 0, at = null } = {}) {
  const texture = iconTexture(iconType);
  if (!texture || !light || light.destroyed || typeof PIXI?.Sprite !== "function") return null;
  let s = icons.get(light);
  if (!s || s.destroyed) {
    s = new PIXI.Sprite(texture);
    s.eventMode = "none";
    s.anchor?.set?.(0.5, 0.5);
    icons.set(light, s);
  }
  s.texture = texture;
  iconTypes.set(s, iconType);
  underControls(light, s);
  // A marker (the altitude arc, a crosshair) sits over the icon, under the controls.
  const mark = marks.get(light);
  if (mark && !mark.destroyed) underControls(light, mark);
  const g = gridSize(), lp = worldPos(light), p = at ?? light.document;
  s.position.set(p.x - lp.x, p.y - lp.y);
  s.width = s.height = g * (ICON_SQUARES[iconType] ?? 0.85);
  s.rotation = rotation;
  s.alpha = light.isPreview ? ICON_DRAG_ALPHA : ICON_ALPHA;
  s.visible = s.renderable = true;
  return s;
}

export function removeIcon(light) {
  const s = icons.get(light);
  if (!s) return;
  s.destroy();
  icons.delete(light);
}

// A spotlight or directional light whose feature is off is drawn by Foundry as a point light, so it takes the point icon.
function installLightIcons(host) {
  const place = light => {
    try { if (light?.document && !isCarrierType(lightType(light.document))) placeIcon(light, "point"); }
    catch (err) { errorOnce("lightIcon.place", `light icon`, err); }
  };
  host.onLightEvent("drawAmbientLight", "lightIcons.place", place);
  host.onLightEvent("refreshAmbientLight", "lightIcons.place", place);
  // Core adds a drag copy's radius circle between tidies at a drag's start, so the copies are tidied again before every frame.
  host.everyFrame("draw", "lightIcons.dragCopies", guardDragCopies).start();
}

export const feature = defineFeature({ id: "lightIcons", init: installLightIcons });

// Hides the radius circle and stray children of carrier lights' drag copies before the frame is drawn.
function guardDragCopies() {
  const copies = globalThis.canvas?.lighting?.preview?.children;
  if (!copies?.length) return;
  const all = [];
  for (const c of copies) { all.push(c); const o = c?._original ?? globalThis.canvas?.lighting?.get?.(c?.document?.id); if (o && o !== c) all.push(o); }
  for (const light of all) {
    try {
      if (!light?.document || light.destroyed || !isCarrierType(lightType(light.document))) continue;
      hideAround(light.field, light.controlIcon);
      for (const c of light.children ?? []) {
        if (isKept(light, c)) continue;
        if (!hiddenWas.has(c)) hideBit(c);
      }
    } catch (err) { errorOnce("carrier.hide", "a carried light's controls couldn't be hidden; they show this frame", err); }
  }
}

// Modules can't add placeable types, so spotlights, their targets and directional lights ride on Ambient Lights.
function isCarrierType(iconType) {
  if (iconType === "spot" || iconType === "target") return isRunning("spot");
  return iconType === "directional" && isRunning("directional");
}

export function within(ancestor, node) {
  for (let n = node; n; n = n.parent) if (n === ancestor) return true;
  return false;
}

// An object that holds the control icon keeps it and loses only its other children.
function hideAround(obj, icon) {
  if (!obj) return;
  if (!icon || !within(obj, icon)) {
    // renderable too: core sets `visible` again in places (the preview's radius circle while dragging) and leaves `renderable` alone.
    obj.visible = false;
    obj.renderable = false;
    obj.eventMode = "none";
    return;
  }
  for (const child of obj.children ?? []) {
    if (child === icon) continue;
    if (within(child, icon)) hideAround(child, icon);
    else { child.visible = false; child.renderable = false; child.eventMode = "none"; }
  }
}

// Canvas coordinates.
export function worldPos(obj) {
  return canvas.stage.toLocal(obj.getGlobalPosition());
}

// Interactive descendants of light.controls, else the children of its passive container.
export function lightHandles(light) {
  const controls = light.controls;
  if (!controls) return [];
  const found = [];
  const walk = (o, depth) => {
    for (const c of o.children ?? []) {
      const mode = hiddenWas.has(c) ? hiddenWas.get(c).eventMode : c.eventMode;
      if (mode === "static" || mode === "dynamic") found.push(c);
      else if (depth < 3) walk(c, depth + 1);
    }
  };
  walk(controls, 0);
  if (found.length) return found;
  return (controls.children ?? []).filter(c => c.eventMode === "passive").flatMap(c => c.children ?? []);
}

// Core's PreciseText child: the light's elevation, or a directional light's altitude.
function isTooltip(light, c) {
  if (light.tooltip && c === light.tooltip) return true;
  const PT = globalThis.foundry?.canvas?.containers?.PreciseText;
  return (PT && c instanceof PT) || c?.constructor?.name === "PreciseText";
}

const isKept = (light, c) => c === light.controls || c === light.field || c === marks.get(light) || c === icons.get(light) || isTooltip(light, c);

function hideBit(obj) {
  if (!hiddenWas.has(obj)) hiddenWas.set(obj, { visible: obj.visible, renderable: obj.renderable, eventMode: obj.eventMode });
  obj.visible = false;
  obj.renderable = false;
  obj.eventMode = "none";
}

function showBit(obj) {
  const was = hiddenWas.get(obj);
  if (!was) return;
  obj.visible = was.visible ?? true;
  obj.renderable = was.renderable ?? true;
  obj.eventMode = was.eventMode ?? "static";
  hiddenWas.delete(obj);
}

// Hides everything under root except `keep` and the containers it sits in (outline, resize handle, radius ruler and label).
function hideAllBut(root, keep) {
  for (const child of root?.children ?? []) {
    if (child === keep) { showBit(child); continue; }
    if (child === marks.get(root)) continue;
    if (keep && within(child, keep)) { showBit(child); hideAllBut(child, keep); }
    else hideBit(child);
  }
}

function showAll(root) {
  for (const child of root?.children ?? []) { showBit(child); showAll(child); }
}

// The handle nearest the light's centre; null when none is near.
function centreHandle(light) {
  const doc = light.document;
  const near = gridSize() / 4;
  let best = null, bestD = Infinity;
  for (const h of lightHandles(light)) {
    const p = worldPos(h);
    const d = Math.hypot(p.x - doc.x, p.y - doc.y);
    if (d < bestD) { best = h; bestD = d; }
  }
  return bestD <= near ? best : null;
}

// Hides a carrier light's radius circle and controls except the centre move handle, then draw(g, cx, cy) draws the marker; no draw removes it.
// options.grab is a radius in world px or { radius, polygon } with a flat world-space polygon; options.at moves the marker off the light.
export function peelLight(light, draw = null, options = {}) {
  hideAround(light.field, light.controlIcon);
  const doc = light.document;
  const centre = centreHandle(light);
  // With no handle at the centre the controls stay, since hiding them removes the only way to drag the light.
  if (light.controls && centre) hideAllBut(light.controls, centre);
  // A drag copy draws its radius circle and label as children of the light itself, so every other child is hidden too.
  for (const c of light.children ?? []) {
    // A kept child shows again: a pass on a drag copy's first frame can hide it before its controls or tooltip are set.
    if (isKept(light, c)) { showBit(c); continue; }
    hideBit(c);
  }
  if (centre) setGrab(centre, draw ? options.grab : null);
  if (!draw) {
    dropMark(light);
    return;
  }
  let m = marks.get(light);
  if (!m || m.destroyed) {
    m = new PIXI.Graphics();
    m.eventMode = "none";
    marks.set(light, m);
  }
  underControls(light, m);
  // The light's children are drawn in canvas coordinates, so the marker goes at the document position.
  const lp = worldPos(light);
  const at = options.at ?? doc;
  m.alpha = MARK_ALPHA;
  m.clear();
  draw(m, at.x - lp.x, at.y - lp.y);
}

// A null grab puts the handle's own hit area back.
function setGrab(handle, grab) {
  const radius = typeof grab === "number" ? grab : grab?.radius;
  if (!ownHitAreas.has(handle)) {
    if (!radius) return;
    ownHitAreas.set(handle, handle.hitArea ?? null);
  }
  if (!radius) {
    handle.hitArea = ownHitAreas.get(handle);
    ownHitAreas.delete(handle);
    return;
  }
  // hitArea is in the handle's own coordinates: world px over its scale relative to the stage.
  const stageScale = Math.abs(canvas.stage?.worldTransform?.a || 1);
  const own = Math.abs(handle.worldTransform?.a || stageScale);
  const r = radius * stageScale / own;
  if (!grab?.polygon) { handle.hitArea = new PIXI.Circle(0, 0, r); return; }
  // The polygon is in world coordinates, so hit points go from the handle's space to the world's for the test.
  const poly = grab.polygon;
  handle.hitArea = {
    radius: r,
    contains(x, y) {
      if (x * x + y * y <= r * r) return true;
      const wt = handle.worldTransform, st = canvas.stage?.worldTransform;
      if (!wt || !st) return false;
      const g = wt.apply({ x, y });
      const w = st.applyInverse(g);
      return pointInPolygon(poly, w.x, w.y);
    }
  };
}

// For a light that became ordinary again; core redraws the radius circle on refresh.
export function unpeelLight(light) {
  for (const h of lightHandles(light)) { showBit(h); setGrab(h, null); }
  for (const c of light.children ?? []) showBit(c);
  if (light.controls) showAll(light.controls);
  if (light.field) { light.field.visible = true; light.field.renderable = true; light.field.eventMode = "auto"; }
  dropMark(light);
  const icon = icons.get(light);
  if (icon && iconTypes.get(icon) !== "point") placeIcon(light, "point");
}

// White when the light has no tint.
export function tintOf(doc) {
  const c = doc?.config?.color;
  if (c === null || c === undefined || c === "") return 0xffffff;
  const n = typeof c === "string" ? Number.parseInt(c.replace("#", ""), 16) : Number(c);
  return Number.isFinite(n) ? n : 0xffffff;
}

// For troubleshooting from the console.
export function describeTree(obj, depth = 3) {
  if (!obj) return null;
  const b = obj.getLocalBounds();
  const bounds = [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)];
  return {
    cls: obj.constructor?.name, name: obj.name ?? null, visible: obj.visible, renderable: obj.renderable, eventMode: obj.eventMode,
    x: Math.round(obj.x ?? 0), y: Math.round(obj.y ?? 0), bounds, hiddenByUs: hiddenWas.has(obj),
    children: depth > 0 ? (obj.children ?? []).map(c => describeTree(c, depth - 1)) : (obj.children?.length ?? 0)
  };
}
