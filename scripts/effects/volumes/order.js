import { copySortKeys, keepAfter } from "../../host/render/gpu.js";
import { keepSightMaskAfter } from "./sight.js";

// The air draws over token art. Foundry's place for a token mesh varies, so the layer moves after it, within its own parent
// only: elsewhere it could land under the lighting's darkening.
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
// Foundry can draw a group into a texture: the object showing that texture stands in for the mesh.
function shownAt(mesh, order) {
  if (order.has(mesh)) return mesh;
  for (let o = mesh; o; o = o.parent) {
    const rt = o.renderTexture ?? o._renderTexture ?? null;
    const base = rt?.baseTexture ?? null;
    if (base && order.shown.has(base)) return order.shown.get(base);
  }
  return null;
}
// The stage's tree, three levels down, for diagnose.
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

export function orderSoon() { due = true; }
export const orderDue = () => due;
// What placeAboveTokens last found, for diagnose.
export const orderFound = () => found;

export function resetOrder() {
  due = true;
  found = null;
}

// The sort keys go with it: a sorted parent keeps ties in array order.
function moveAfter(root, before) {
  const parent = root.parent;
  keepAfter(parent, root, before);
  copySortKeys(root, before);
  keepSightMaskAfter(parent, root);
}

// Foundry v14's token layer draws a token's own parts over its art: the air goes after the whole layer.
function aboveLayer(root, layer) {
  const parent = root.parent;
  if (parent.children.indexOf(layer) > parent.children.indexOf(root)) moveAfter(root, layer);
  return { tokens: layer.placeables?.length ?? 0, above: true, moved: true, after: nameOf(layer) };
}

// The token art drawn last, with its place in the render order and its mesh.
function topArt(meshes, order) {
  let top = null, topAt = -1, sample = meshes[0];
  for (const m of meshes) {
    const s = shownAt(m, order);
    const k = s ? order.get(s) : -1;
    if (k > topAt) { top = s; topAt = k; sample = m; }
  }
  return { top, topAt, sample };
}

// A mesh and up to nine of its ancestors, as diagnose prints them.
function ancestry(mesh) {
  const chain = [];
  for (let o = mesh; o && chain.length < 10; o = o.parent) chain.push(flagsOf(o));
  return chain;
}

// The child of `parent` that holds `o`, or null when `o` is in another group.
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
