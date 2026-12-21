/** Destroy a display object unless its container or the canvas already has (a PIXI Mesh throws on a second destroy). */
export function destroyOnce(obj, options) {
  if (!obj.destroyed) obj.destroy(options);
}

const alive = texture => !!texture && !texture.destroyed && !!texture.baseTexture && !texture.baseTexture.destroyed;

/** Whether `rt` is a live render texture of this size. */
export function targetFits(rt, width, height) {
  return alive(rt) && rt.width === width && rt.height === height;
}

/**
 * A render texture of this size: `rt` itself, resized where its size differs. PIXI fixes a texture's pixel density
 * and type when it makes it, so a null or destroyed `rt`, or one of another density or type, is replaced by a new
 * texture and destroyed.
 */
export function sizedTarget(rt, width, height, { resolution = 1, type } = {}) {
  if (alive(rt) && rt.resolution === resolution && (type === undefined || rt.baseTexture.type === type)) {
    if (rt.width !== width || rt.height !== height) rt.resize(width, height);
    return rt;
  }
  dropTarget(rt);
  return PIXI.RenderTexture.create({ width, height, resolution, ...(type === undefined ? {} : { type }) });
}

/** Destroy a render texture with its base texture. Returns null, for the field that held it. */
export function dropTarget(rt) {
  if (rt && !rt.destroyed) rt.destroy(true);
  return null;
}

/** Whether the renderer can draw into a half-float texture: WebGL 2 with EXT_color_buffer_float. */
export function halfFloatTargets(renderer) {
  return renderer.context.webGLVersion === 2 && !!(renderer.context.extensions.colorBufferFloat || renderer.gl.getExtension("EXT_color_buffer_float"));
}

/**
 * Run `draw`, then bind the render target that was bound before it, with its frames. The screen is bound when it was
 * bound before, or when that target was destroyed meanwhile.
 */
export function keepTarget(renderer, draw) {
  const system = renderer.renderTexture;
  const was = system.current, source = system.sourceFrame.clone(), destination = system.destinationFrame.clone();
  try { return draw(); }
  finally {
    if (alive(was)) system.bind(was, source, destination);
    else system.bind(null);
  }
}
