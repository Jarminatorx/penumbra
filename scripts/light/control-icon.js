/**
 * Penumbra: Ambient Lights as carriers for Penumbra's own light types.
 *
 * Modules can't add placeable types, so spotlights and directional lights are
 * Ambient Lights. Their radius circle, selection outline, resize handle and
 * radius ruler mean nothing for them; this hides those (keeping the centre
 * handle, through which v14 lights are dragged) and draws a marker of our own
 * at the light (a target's crosshair, a spotlight's beam, a directional
 * light's arrow).
 *
 * v14 findings (Spot 0.3.3/0.3.4 diagnose): `controlIcon` is null; the light's
 * children are drawn in canvas coordinates; `light.controls` holds an outline
 * and a passive container with the move handle (at the centre) and the resize
 * handle (at the radius).
 */

import { MODULE_ID } from "../core/ids.js";
import { errorOnce } from "../core/report.js";
import { lightKind } from "../host/lights.js";
import { running } from "../host/settings.js";
import { defineFeature } from "../host/feature.js";

/** Opacity of our markers on the canvas (the altitude arc, a target's crosshair). */
export const MARK_ALPHA = 0.75;

/*
 * Light icons (0.38): a picture per light type, drawn under the light's controls so core's centre dot (orange when
 * selected, grey otherwise) stays on top. Each picture's centre is the light's position (a spotlight's cone tip,
 * the middle of a directional light's arrows). A spotlight's cone points at its target, a directional light's
 * arrows the way it travels (both point down, +y, unturned).
 */
export const ICON_ALPHA = 0.85;        // at rest
export const ICON_DRAG_ALPHA = 0.3;    // a drag copy, so what's under it shows
export const ICON_SQUARES = { point: 0.85, spot: 1.7, directional: 0.85 };   // the picture's side, in grid squares
const ICON_FILES = { point: "light-point.webp", spot: "light-spot.webp", directional: "light-directional.webp" };
const iconTextures = new Map();

const icons = new WeakMap(), iconKinds = new WeakMap(), marks = new WeakMap(), hiddenWas = new WeakMap(), ownHitAreas = new WeakMap();

/** The icon sprite placeIcon gave a light, or null. */
export const iconOf = light => icons.get(light) ?? null;
/** The marker peelLight drew on a light, or null. */
export const markOf = light => marks.get(light) ?? null;
/** Whether the peel hid this display object. */
export const hiddenByPeel = obj => hiddenWas.has(obj);
function dropMark(light) {
  const m = marks.get(light);
  if (!m) return;
  m.destroy();
  marks.delete(light);
}

/** The texture for a light type's icon (loaded once; a sprite shows it once it arrives). */
export function iconTexture(kind) {
  const file = ICON_FILES[kind];
  if (!file || !globalThis.PIXI?.Texture?.from) return null;
  let t = iconTextures.get(kind);
  if (!t || t.baseTexture?.destroyed) {
    t = PIXI.Texture.from(`modules/${MODULE_ID}/icons/${file}`);
    iconTextures.set(kind, t);
  }
  return t;
}

/** Put a display object just under the light's controls (core's centre dot stays on top). */
function underControls(light, obj) {
  const kids = light.children ?? [];
  const ci = light.controls ? kids.indexOf(light.controls) : -1;
  const at = kids.indexOf(obj);
  if (ci < 0) { if (at < 0) light.addChild(obj); return; }
  if (at >= 0 && at < ci) return;
  if (typeof light.addChildAt === "function") light.addChildAt(obj, at >= 0 ? ci - 1 : ci);
  else { if (at >= 0) kids.splice(at, 1); kids.splice(kids.indexOf(light.controls), 0, obj); obj.parent = light; }
}

/**
 * Show a light type's icon on a light: `kind` "point" | "spot" | "directional", turned by `rotation` (radians,
 * clockwise on screen; 0 points down), at `at` (default the light's position). A drag copy shows it faint.
 */
export function placeIcon(light, kind, { rotation = 0, at = null } = {}) {
  const texture = iconTexture(kind);
  if (!texture || !light || light.destroyed || typeof PIXI?.Sprite !== "function") return null;
  let s = icons.get(light);
  if (!s || s.destroyed) {
    s = new PIXI.Sprite(texture);
    s.eventMode = "none";
    s.anchor?.set?.(0.5, 0.5);
    icons.set(light, s);
  }
  s.texture = texture;
  iconKinds.set(s, kind);
  underControls(light, s);
  // A marker (the altitude arc, a crosshair) sits over the icon, under the controls.
  const mark = marks.get(light);
  if (mark && !mark.destroyed) underControls(light, mark);
  const g = canvas.dimensions?.size ?? 100, lp = worldPos(light), p = at ?? light.document;
  s.position.set(p.x - lp.x, p.y - lp.y);
  s.width = s.height = g * (ICON_SQUARES[kind] ?? 0.85);
  s.rotation = rotation;
  s.alpha = light.isPreview ? ICON_DRAG_ALPHA : ICON_ALPHA;
  s.visible = s.renderable = true;
  return s;
}

/** Take a light's icon away (a spotlight's target has none). */
export function removeIcon(light) {
  const s = icons.get(light);
  if (!s) return;
  s.destroy();
  icons.delete(light);
}

/**
 * Point lights' icons: every Ambient Light that's a point light to Penumbra, or a spotlight / directional light
 * whose feature isn't running (Foundry draws it as a point light then). A target with Spotlights off too.
 * Spotlights and directional lights place their own (spot.js, directional.js).
 */
function installLightIcons(host) {
  const own = doc => {
    const kind = lightKind(doc);
    if (kind === "spot" || kind === "target") return !running.has("spot");
    if (kind === "directional") return !running.has("directional");
    return true;
  };
  const place = light => {
    try { if (light?.document && own(light.document)) placeIcon(light, "point"); }
    catch (err) { console.error(`${MODULE_ID} | light icon`, err); }
  };
  host.onLightEvent("drawAmbientLight", "lightIcons.place", place);
  host.onLightEvent("refreshAmbientLight", "lightIcons.place", place);
  // 0.39 kept a carrier light's drag copy unrendered (AmbientLight#clone wrapper) until peelLight tidied it; in
  // Foundry the copy then stayed invisible for the whole drag (0.41). Removed: the copy's radius circle is hidden
  // on its first tidy instead (peelLight, below).
  // 0.50.31: and again just before every frame is drawn while a light is dragged: core adds the copy's radius circle
  // between our tidies at a drag's start (the user still saw it for one frame on spotlights and directional lights).
  host.everyFrame("draw", "lightIcons.dragCopies", guardDragCopies).start();
}

export const feature = defineFeature({ id: "lightIcons", init: installLightIcons });

/** Drag copies of carrier lights: their radius circle and stray children hidden before the frame is drawn. */
function guardDragCopies() {
  const copies = globalThis.canvas?.lighting?.preview?.children;
  if (!copies?.length) return;
  const all = [];
  for (const c of copies) { all.push(c); const o = c?._original ?? globalThis.canvas?.lighting?.get?.(c?.document?.id); if (o && o !== c) all.push(o); }
  for (const light of all) {
    try {
      if (!light?.document || light.destroyed || !isCarrierKind(lightKind(light.document))) continue;
      hideAround(light.field, light.controlIcon);
      for (const c of light.children ?? []) {
        if (c === light.controls || c === light.field || c === marks.get(light) || c === icons.get(light) || isTooltip(light, c)) continue;
        if (!hiddenWas.has(c)) hideBit(c);
      }
    } catch (err) { errorOnce("carrier.hide", "a carried light's controls couldn't be hidden; they show this frame", err); }
  }
}

/** Spotlights (and their targets) and directional lights while their feature runs: Penumbra draws their markers. */
export function isCarrierKind(kind) {
  if (kind === "spot" || kind === "target") return running.has("spot");
  return kind === "directional" && running.has("directional");
}

/** True if `node` is `ancestor` or sits somewhere inside it. */
export function within(ancestor, node) {
  for (let n = node; n; n = n.parent) if (n === ancestor) return true;
  return false;
}

/** Hide a display object, or, if it holds the control icon, only its other children. */
export function hideAround(obj, icon) {
  if (!obj) return;
  if (!icon || !within(obj, icon)) {
    // renderable too: core sets `visible` again in places (while dragging, the
    // preview's radius circle), never `renderable`.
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

/** World (canvas) position of a display object. */
export function worldPos(obj) {
  return canvas.stage.toLocal(obj.getGlobalPosition());
}

/**
 * The shape-control handles of a v14 light: interactive descendants of
 * `light.controls`, or failing that the children of its passive container.
 */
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

/** The light's own tooltip (its elevation; a directional light's altitude): core's PreciseText child. */
function isTooltip(light, c) {
  if (light.tooltip && c === light.tooltip) return true;
  const PT = globalThis.foundry?.canvas?.containers?.PreciseText;
  return (PT && c instanceof PT) || c?.constructor?.name === "PreciseText";
}

/** Hide a control bit for good: core may set `visible` again on hover or selection, never `renderable`. */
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

/** Everything under `root` except `keep` and the containers it sits in: hidden (outline, resize handle, radius ruler and its label…). */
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

/** The move handle: the light's handle nearest its centre (null if none is near it). */
function centreHandle(light) {
  const doc = light.document;
  const near = (canvas.dimensions?.size ?? 100) / 4;
  let best = null, bestD = Infinity;
  for (const h of lightHandles(light)) {
    const p = worldPos(h);
    const d = Math.hypot(p.x - doc.x, p.y - doc.y);
    if (d < bestD) { best = h; bestD = d; }
  }
  return bestD <= near ? best : null;
}

/**
 * Tidy a carrier light: hide its radius circle and all of its controls but
 * the move handle at its centre (the selection outline, the resize handle,
 * the radius ruler and its label), then let `draw(g, cx, cy)` draw our
 * marker into a Graphics owned by the light (cx, cy = the light's position in
 * that Graphics). No `draw`: remove the marker. options.grab: what grabs the
 * light (the centre handle's hit area; default: the handle's own): a radius
 * (world px) around the centre, or { radius, polygon } with a flat polygon in
 * world coordinates as well (a spotlight's beam). options.at: draw the marker there instead of at
 * the light (a target following a token, before its move is saved).
 */
export function peelLight(light, draw = null, options = {}) {
  hideAround(light.field, light.controlIcon);
  const doc = light.document;
  const centre = centreHandle(light);
  // No handle at the centre (unexpected markup): leave the controls alone rather than hide the only way to drag it.
  if (light.controls && centre) hideAllBut(light.controls, centre);
  // A drag copy draws the radius circle and its "10 ft" label as children of
  // the light itself, not in its controls (seen with debugDrag in v14): hide
  // every other child too, keeping the controls, our marker and the tooltip.
  // Not waiting for the centre handle (0.39): on a drag copy's first frame its controls may not be laid out yet,
  // and the radius circle showed for that frame (a flash as a drag started).
  for (const c of light.children ?? []) {
    // What's kept is shown again if an earlier pass hid it before it could be told apart (a drag copy's first frame,
    // before its controls or tooltip were set: hidden for good, the copy's icon, numbers and centre dot with them).
    if (c === light.controls || c === light.field || c === marks.get(light) || c === icons.get(light) || isTooltip(light, c)) { showBit(c); continue; }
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
  // Under the controls: core's centre dot is drawn over our marker and icon.
  underControls(light, m);
  // The light's children are drawn in canvas coordinates: draw at the document position.
  const lp = worldPos(light);
  const at = options.at ?? doc;
  // Markers at 75 % so the scene shows through.
  m.alpha = MARK_ALPHA;
  m.clear();
  draw(m, at.x - lp.x, at.y - lp.y);
}

/** Give a handle a circular hit area of `radius` world px (null: put its own back). */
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
  // A circle around the centre, plus a shape in world coordinates (a spotlight's beam):
  // hit points are taken from the handle's coordinates to the world's to test it.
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

/** Even-odd test of (x, y) in a flat [x0, y0, x1, y1, …] polygon. */
export function pointInPolygon(pts, x, y) {
  let c = false;
  for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
    const xi = pts[i], yi = pts[i + 1], xj = pts[j], yj = pts[j + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/**
 * Put back what peelLight hid, for a light that became ordinary again:
 * handles we hid, and the radius circle (core redraws it on refresh).
 */
export function unpeelLight(light) {
  for (const h of lightHandles(light)) { showBit(h); setGrab(h, null); }
  for (const c of light.children ?? []) showBit(c);
  if (light.controls) showAll(light.controls);
  if (light.field) { light.field.visible = true; light.field.renderable = true; light.field.eventMode = "auto"; }
  dropMark(light);
  // An ordinary light again: the point light's icon (the hooks place it on its next refresh too).
  const icon = icons.get(light);
  if (icon && iconKinds.get(icon) !== "point") placeIcon(light, "point");
}

/** A light's tint as a number (white when it has none). */
export function tintOf(doc) {
  const c = doc?.config?.color;
  if (c === null || c === undefined || c === "") return 0xffffff;
  const n = typeof c === "string" ? Number.parseInt(c.replace("#", ""), 16) : Number(c);
  return Number.isFinite(n) ? n : 0xffffff;
}

/**
 * A display object's tree, for troubleshooting from the console: class,
 * name, visible / renderable, eventMode, position and size, ours or hidden by
 * us, to `depth` levels.
 */
export function describeTree(obj, depth = 3) {
  if (!obj) return null;
  let bounds = null;
  const b = obj.getLocalBounds();
  bounds = [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)];
  return {
    cls: obj.constructor?.name, name: obj.name ?? null, visible: obj.visible, renderable: obj.renderable, eventMode: obj.eventMode,
    x: Math.round(obj.x ?? 0), y: Math.round(obj.y ?? 0), bounds, hiddenByUs: hiddenWas.has(obj),
    children: depth > 0 ? (obj.children ?? []).map(c => describeTree(c, depth - 1)) : (obj.children?.length ?? 0)
  };
}
