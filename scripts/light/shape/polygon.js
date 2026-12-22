// A real instance of the hard shape's class, so its private state is initialised.
export function shapeLike(hard, points) {
  const Backend = hard.constructor;
  const shape = new Backend(points);
  for (const [k, v] of Object.entries(hard)) {
    if (k === "points" || k === "bounds" || k === "_isPositive") continue;
    shape[k] = v;
  }
  shape.points = points;
  if (Object.hasOwn(hard, "bounds")) shape.bounds = shape.getBounds();
  return shape;
}

// Keeps the polygon's class, origin and config.
export function replaceShapePoints(shape, points) {
  shape.points = points;
  if ("_isPositive" in shape) shape._isPositive = undefined;
  if ("bounds" in shape) shape.bounds = shape.getBounds();
}
