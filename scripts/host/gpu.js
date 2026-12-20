/** Destroy a display object unless its container or the canvas already has (a PIXI Mesh throws on a second destroy). */
export function destroyOnce(obj, options) {
  if (!obj.destroyed) obj.destroy(options);
}
