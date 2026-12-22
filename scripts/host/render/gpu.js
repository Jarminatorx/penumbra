// A PIXI Mesh throws on a second destroy.
export function destroyOnce(obj, options) {
  if (!obj.destroyed) obj.destroy(options);
}

const alive = texture => !!texture && !texture.destroyed && !!texture.baseTexture && !texture.baseTexture.destroyed;

export function targetFits(rt, width, height) {
  return alive(rt) && rt.width === width && rt.height === height;
}

// `rt` itself, resized where its size differs.
// PIXI fixes a texture's pixel density and type at creation, so a mismatch gets a new texture.
export function sizedTarget(rt, width, height, { resolution = 1, type } = {}) {
  if (alive(rt) && rt.resolution === resolution && (type === undefined || rt.baseTexture.type === type)) {
    if (rt.width !== width || rt.height !== height) rt.resize(width, height);
    return rt;
  }
  dropTarget(rt);
  return PIXI.RenderTexture.create({ width, height, resolution, ...(type === undefined ? {} : { type }) });
}

// Returns null, for the field that held it.
export function dropTarget(rt) {
  if (rt && !rt.destroyed) rt.destroy(true);
  return null;
}

// WebGL 2 with EXT_color_buffer_float.
export function halfFloatTargets(renderer) {
  return renderer.context.webGLVersion === 2 && !!(renderer.context.extensions.colorBufferFloat || renderer.gl.getExtension("EXT_color_buffer_float"));
}

// Rebinds the render target bound before `draw`, or the screen when that target was destroyed meanwhile.
export function restoreTargetAfter(renderer, draw) {
  const system = renderer.renderTexture;
  const was = system.current, source = system.sourceFrame.clone(), destination = system.destinationFrame.clone();
  try { return draw(); }
  finally {
    if (alive(was)) system.bind(was, source, destination);
    else system.bind(null);
  }
}

// Foundry empties or sorts its containers on a refresh, so callers re-place their parts; each function moves only a misplaced child.

function moveTo(box, child, index) {
  if (child.parent) child.parent.removeChild(child);
  box.addChildAt(child, index(box.children));
}

function indexOfSibling(children, sibling) {
  const at = children.indexOf(sibling);
  if (at < 0) throw new Error("the sibling a part is placed by is not in the container");
  return at;
}

export function keepFirst(box, child) {
  if (box.children[0] !== child) moveTo(box, child, () => 0);
}

export function keepLast(box, child) {
  if (box.children.at(-1) !== child) box.addChild(child);
}

export function keepBefore(box, child, sibling) {
  const at = indexOfSibling(box.children, sibling);
  if (at === 0 || box.children[at - 1] !== child) moveTo(box, child, children => indexOfSibling(children, sibling));
}

export function keepAfter(box, child, sibling) {
  if (box.children[indexOfSibling(box.children, sibling) + 1] !== child) moveTo(box, child, children => indexOfSibling(children, sibling) + 1);
}

const SORT_KEYS = ["zIndex", "sort", "elevation", "sortLayer"];

// A matching key stays unwritten: PIXI marks the container for a sort on every write.
export function copySortKeys(object, from) {
  for (const key of SORT_KEYS) if (typeof from[key] === "number" && object[key] !== from[key]) object[key] = from[key];
}

export function setSortKeys(object, value) {
  for (const key of SORT_KEYS) object[key] = value;
}
