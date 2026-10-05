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

/** True if `node` is `ancestor` or sits somewhere inside it. */
export function within(ancestor, node) {
  for (let n = node; n; n = n.parent) if (n === ancestor) return true;
  return false;
}

/** Hide a display object, or, if it holds the control icon, only its other children. */
export function hideAround(obj, icon) {
  if (!obj) return;
  if (!icon || !within(obj, icon)) {
    obj.visible = false;
    obj.eventMode = "none";
    return;
  }
  for (const child of obj.children ?? []) {
    if (child === icon) continue;
    if (within(child, icon)) hideAround(child, icon);
    else { child.visible = false; child.eventMode = "none"; }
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
 * that Graphics). No `draw`: remove the marker. options.grab: radius (world
 * px) around the centre that grabs the light (the centre handle's hit area;
 * default: the handle's own). options.at: draw the marker there instead of at
 * the light (a target following a token, before its move is saved).
 */
export function peelLight(light, draw = null, options = {}) {
  hideAround(light.field, light.controlIcon);
  const doc = light.document;
  const centre = centreHandle(light);
  // No handle at the centre (unexpected markup): leave the controls alone rather than hide the only way to drag it.
  if (light.controls && centre) hideAllBut(light.controls, centre);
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
  m.clear();
  draw(m, at.x - lp.x, at.y - lp.y);
}

/** Give a handle a circular hit area of `radius` world px (null: put its own back). */
function setGrab(handle, radius) {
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
  handle.hitArea = new PIXI.Circle(0, 0, radius * stageScale / own);
}

/**
 * Put back what peelLight hid, for a light that became ordinary again:
 * handles we hid, and the radius circle (core redraws it on refresh).
 */
export function unpeelLight(light) {
  for (const h of lightHandles(light)) { showBit(h); setGrab(h, null); }
  if (light.controls) showAll(light.controls);
  if (light.field) { light.field.visible = true; light.field.eventMode = "auto"; }
  if (light._penumbraMark) { light._penumbraMark.destroy(); light._penumbraMark = null; }
}

/** A light's tint as a number (white when it has none). */
export function tintOf(doc) {
  const c = doc?.config?.color;
  if (c === null || c === undefined || c === "") return 0xffffff;
  const n = typeof c === "string" ? Number.parseInt(c.replace("#", ""), 16) : Number(c);
  return Number.isFinite(n) ? n : 0xffffff;
}
