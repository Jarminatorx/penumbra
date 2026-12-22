import { copySortKeys, keepAfter } from "../../host/render/gpu.js";
import { keepSightMaskAfter } from "./sight.js";
import { state } from "./state.js";

/**
 * Draw the air over token art (0.50.18). Where Foundry draws a token's mesh isn't fixed (the user's v14 scene drew
 * it after the bottom of the interface group, so the beam showed under the token): walk the stage in render order,
 * and if a token mesh comes after the Volumetrics layer, move the layer to just after the part of its own parent
 * that holds that mesh. Only within its own parent (the interface group): a move elsewhere could put the air under
 * the lighting's darkening, so then it's only reported (diagnose `order`). Checked once per scene and when tokens
 * are created, not per frame.
 */
function renderOrder(stage) {
  const idx = new Map(), shown = new Map();   // shown: a render texture's base → the last object drawing it
  let i = 0;
  const walk = o => {
    if (!o || o.visible === false || o.renderable === false) return;
    idx.set(o, i++);
    const base = o.texture?.baseTexture ?? o.shader?.uniforms?.uSampler?.baseTexture ?? null;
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
export function placeAboveTokens() {
  state.orderDue = false;
  const root = state.root, stage = canvas.stage ?? canvas.app?.stage;
  if (!root?.parent || !stage) return;
  // Foundry v14's token layer (in the interface group) draws a token's own parts over its art, the art's opaque
  // pixels included: the air goes after the whole layer (0.50.20). Borders, bars and names get the air's light too.
  const layer = canvas.tokens;
  if (layer && layer.parent === root.parent && layer.renderable !== false) {
    const parent = root.parent;
    if (parent.children.indexOf(layer) > parent.children.indexOf(root)) {
      keepAfter(parent, root, layer);
      copySortKeys(root, layer);
      keepSightMaskAfter(parent, root);
    }
    state.order = { tokens: layer.placeables?.length ?? 0, above: true, moved: true, after: nameOf(layer) };
    return;
  }
  const meshes = (canvas.tokens?.placeables ?? []).map(t => t?.mesh).filter(m => m && !m.destroyed);
  if (!meshes.length) { state.order = { tokens: 0 }; return; }
  const order = renderOrder(stage);
  const at = order.get(root) ?? -1;
  let top = null, topAt = -1, sample = meshes[0];
  for (const m of meshes) {
    const s = shownAt(m, order);
    const k = s ? order.get(s) : -1;
    if (k > topAt) { top = s; topAt = k; sample = m; }
  }
  const chain = []; for (let o = sample; o && chain.length < 10; o = o.parent) chain.push(flagsOf(o));
  const info = { tokens: meshes.length, mesh: chain, shownBy: top ? flagsOf(top) : null };
  if (!top) { state.order = { ...info, above: null, moved: false, why: "token art not found in the stage's render order" }; return; }
  if (topAt < at) { state.order = { ...info, above: true }; return; }
  // The part of the layer's own parent that holds what shows the token art (or none: it's in another group).
  let holder = top;
  while (holder && holder.parent !== root.parent) holder = holder.parent;
  if (!holder) { state.order = { ...info, above: false, moved: false, why: "token art shown outside the interface group" }; return; }
  const parent = root.parent;
  keepAfter(parent, root, holder);
  // A sorted parent keeps it there: the same sort keys as the holder (ties keep array order).
  copySortKeys(root, holder);
  keepSightMaskAfter(parent, root);
  state.order = { ...info, above: true, moved: true, after: nameOf(holder) };
}
