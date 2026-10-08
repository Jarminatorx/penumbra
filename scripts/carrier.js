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

/** Opacity of our markers on the canvas (arrow, beam, crosshair). */
export const MARK_ALPHA = 0.75;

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
  try {
    if (typeof obj.getGlobalPosition === "function" && canvas.stage?.toLocal) {
      return canvas.stage.toLocal(obj.getGlobalPosition());
    }
  } catch { /* fall through */ }
  return { x: obj.x ?? 0, y: obj.y ?? 0 };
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
      const mode = c._penumbraHidden ? c._penumbraWas?.eventMode : c.eventMode;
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
  if (!obj._penumbraHidden) obj._penumbraWas = { visible: obj.visible, renderable: obj.renderable, eventMode: obj.eventMode };
  obj.visible = false;
  obj.renderable = false;
  obj.eventMode = "none";
  obj._penumbraHidden = true;
}

function showBit(obj) {
  if (!obj._penumbraHidden) return;
  const was = obj._penumbraWas ?? {};
  obj.visible = was.visible ?? true;
  obj.renderable = was.renderable ?? true;
  obj.eventMode = was.eventMode ?? "static";
  obj._penumbraHidden = false;
  delete obj._penumbraWas;
}

/** Everything under `root` except `keep` and the containers it sits in: hidden (outline, resize handle, radius ruler and its label…). */
function hideAllBut(root, keep) {
  for (const child of root?.children ?? []) {
    if (child === keep) { showBit(child); continue; }
    if (child === root._penumbraMark) continue;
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
  if (centre) for (const c of light.children ?? []) {
    if (c === light.controls || c === light.field || c === light._penumbraMark || isTooltip(light, c)) continue;
    hideBit(c);
  }
  if (centre) setGrab(centre, draw ? options.grab : null);
  if (!draw) {
    if (light._penumbraMark) { light._penumbraMark.destroy(); light._penumbraMark = null; }
    return;
  }
  let m = light._penumbraMark;
  if (!m || m.destroyed) {
    m = new PIXI.Graphics();
    m.eventMode = "none";
    light.addChild(m);
    light._penumbraMark = m;
  }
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
  if (!("_penumbraHitArea" in handle)) {
    if (!radius) return;
    handle._penumbraHitArea = handle.hitArea ?? null;
  }
  if (!radius) {
    handle.hitArea = handle._penumbraHitArea;
    delete handle._penumbraHitArea;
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
  if (light._penumbraMark) { light._penumbraMark.destroy(); light._penumbraMark = null; }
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
  try { const b = obj.getLocalBounds?.(); if (b) bounds = [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]; } catch { /* not drawable */ }
  return {
    cls: obj.constructor?.name, name: obj.name ?? null, visible: obj.visible, renderable: obj.renderable, eventMode: obj.eventMode,
    x: Math.round(obj.x ?? 0), y: Math.round(obj.y ?? 0), bounds, hiddenByUs: !!obj._penumbraHidden,
    children: depth > 0 ? (obj.children ?? []).map(c => describeTree(c, depth - 1)) : (obj.children?.length ?? 0)
  };
}
