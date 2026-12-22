import { copySortKeys, keepAfter } from "../../host/render/gpu.js";
import { keepSightMaskAfter } from "./sight.js";

/**
 * Draw the air over token art (0.50.18). Where Foundry draws a token's mesh isn't fixed (the user's v14 scene drew
 * it after the bottom of the interface group, so the beam showed under the token): walk the stage in render order,
 * and if a token mesh comes after the Volumetrics layer, move the layer to just after the part of its own parent
 * that holds that mesh. Only within its own parent (the interface group): a move elsewhere could put the air under
 * the lighting's darkening, so then it's only reported (diagnose `order`). Checked once per scene and when tokens
 * are created, not per frame.
 */
const isDrawn = o => !!o && o.visible !== false && o.renderable !== false;
const textureBase = o => o.texture?.baseTexture ?? o.shader?.uniforms?.uSampler?.baseTexture ?? null;

function renderOrder(stage) {
  const idx = new Map(), shown = new Map();   // shown: a render texture's base → the last object drawing it
  let i = 0;
  const walk = o => {
    if (!isDrawn(o)) return;
    idx.set(o, i++);
    const base = textureBase(o);
    if (base) shown.set(base, o);
    if (o.sortableChildren && o.sortDirty) o.sortChildren?.();
    for (const c of o.children ?? []) walk(c);
  };
  walk(stage);
  return Object.assign(idx, { shown });
}
const nameOf = o => o?.name || o?.constructor?.name || "?";
const flagsOf = o => `${nameOf(o)}${o?.visible === false ? " (hidden)" : ""}${o?.renderable === false ? " (not rendered)" : ""}${o?.renderTexture ? " (to texture)" : ""}`;
/**
 * Where a token mesh shows on screen, in render order: the mesh itself when the stage draws it, else the object that
 * draws the render texture one of its ancestors draws into (Foundry can draw a group into a texture and show that).
 */
function shownAt(mesh, order) {
  if (order.has(mesh)) return mesh;
  for (let o = mesh; o; o = o.parent) {
    const rt = o.renderTexture ?? o._renderTexture ?? null;
    const base = rt?.baseTexture ?? null;
    if (base && order.shown.has(base)) return order.shown.get(base);
  }
  return null;
}
/** The stage's tree, three levels down, with what isn't drawn (for diagnose). */
export function stageTree(stage, root) {
  const out = [];
  const walk = (o, depth, path) => {
    for (const [i, c] of (o.children ?? []).entries()) {
      const p = `${path}${i}`;
      out.push(`${"  ".repeat(depth)}${p} ${flagsOf(c)}${c === root ? "  <== Volumetrics" : ""}`);
      if (depth < 2 && (c.children?.length ?? 0) < 40) walk(c, depth + 1, `${p}.`);
    }
  };
  walk(stage, 0, "");
  return out;
}
let due = false, found = null;

/** The root is placed above the tokens again on the next frame. */
export function orderSoon() { due = true; }
export const orderDue = () => due;
/** What placeAboveTokens last found (diagnose). */
export const orderFound = () => found;

export function resetOrder() {
  due = true;
  found = null;
}

/** Moves `root` to just after `before` in their parent, with its sort keys (a sorted parent keeps it there; ties keep array order). */
function moveAfter(root, before) {
  const parent = root.parent;
  keepAfter(parent, root, before);
  copySortKeys(root, before);
  keepSightMaskAfter(parent, root);
}

// Foundry v14's token layer (in the interface group) draws a token's own parts over its art, the art's opaque
// pixels included: the air goes after the whole layer (0.50.20). Borders, bars and names get the air's light too.
function aboveLayer(root, layer) {
  const parent = root.parent;
  if (parent.children.indexOf(layer) > parent.children.indexOf(root)) moveAfter(root, layer);
  return { tokens: layer.placeables?.length ?? 0, above: true, moved: true, after: nameOf(layer) };
}

/** The token art drawn last, with where it shows in the render order and the mesh it belongs to. */
function topArt(meshes, order) {
  let top = null, topAt = -1, sample = meshes[0];
  for (const m of meshes) {
    const s = shownAt(m, order);
    const k = s ? order.get(s) : -1;
    if (k > topAt) { top = s; topAt = k; sample = m; }
  }
  return { top, topAt, sample };
}

/** A mesh and up to nine of its ancestors, as diagnose prints them. */
function ancestry(mesh) {
  const chain = [];
  for (let o = mesh; o && chain.length < 10; o = o.parent) chain.push(flagsOf(o));
  return chain;
}

/** The child of `parent` that holds `o`, or null when `o` is in another group. */
function holderIn(parent, o) {
  let holder = o;
  while (holder && holder.parent !== parent) holder = holder.parent;
  return holder;
}

function aboveArt(root, stage) {
  const meshes = (canvas.tokens?.placeables ?? []).map(t => t?.mesh).filter(m => m && !m.destroyed);
  if (!meshes.length) return { tokens: 0 };
  const order = renderOrder(stage);
  const { top, topAt, sample } = topArt(meshes, order);
  const info = { tokens: meshes.length, mesh: ancestry(sample), shownBy: top ? flagsOf(top) : null };
  if (!top) return { ...info, above: null, moved: false, why: "token art not found in the stage's render order" };
  if (topAt < (order.get(root) ?? -1)) return { ...info, above: true };
  const holder = holderIn(root.parent, top);
  if (!holder) return { ...info, above: false, moved: false, why: "token art shown outside the interface group" };
  moveAfter(root, holder);
  return { ...info, above: true, moved: true, after: nameOf(holder) };
}

export function placeAboveTokens(root) {
  due = false;
  const stage = canvas.stage ?? canvas.app?.stage;
  if (!root?.parent || !stage) return;
  const layer = canvas.tokens;
  const whole = layer && layer.parent === root.parent && layer.renderable !== false;
  found = whole ? aboveLayer(root, layer) : aboveArt(root, stage);
}
