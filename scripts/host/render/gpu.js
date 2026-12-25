import { alive } from "../../../node_modules/panel-kit/foundry/render.js";

export { dropTarget, keepAfter, keepBefore, keepFirst, keepLast, restoreTargetAfter, sizedTarget } from "../../../node_modules/panel-kit/foundry/render.js";

// A PIXI Mesh throws on a second destroy.
export function destroyOnce(obj, options) {
  if (!obj.destroyed) obj.destroy(options);
}

export function targetFits(rt, width, height) {
  return alive(rt) && rt.width === width && rt.height === height;
}

// WebGL 2 with EXT_color_buffer_float.
export function halfFloatTargets(renderer) {
  return renderer.context.webGLVersion === 2 && !!(renderer.context.extensions.colorBufferFloat || renderer.gl.getExtension("EXT_color_buffer_float"));
}

const SORT_KEYS = ["zIndex", "sort", "elevation", "sortLayer"];

// A matching key stays unwritten: PIXI marks the container for a sort on every write.
export function copySortKeys(object, from) {
  for (const key of SORT_KEYS) if (typeof from[key] === "number" && object[key] !== from[key]) object[key] = from[key];
}

export function setSortKeys(object, value) {
  for (const key of SORT_KEYS) object[key] = value;
}
