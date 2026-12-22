/** Pixels per scene distance unit (e.g. per foot); 20 (100 px per 5 ft) before a canvas exists. */
export function pxPerUnit() {
  const d = globalThis.canvas?.dimensions;
  if (!d) return 20;
  return d.distancePixels ?? ((d.size ?? 100) / (d.distance || 5));
}

/** A grid square's side in px; 100 before a canvas exists. */
export function gridSize() {
  return globalThis.canvas?.dimensions?.size ?? 100;
}

/**
 * The view as it is right now: canvas.stage's position, scale and pivot (the
 * same reading as Slow Doors' viewTransform). Not stage.worldTransform, which
 * is only brought up to date when the canvas renders, so it lags a frame
 * behind a pan. { a, d, tx, ty }: screen = world × (a, d) + (tx, ty); null
 * without a stage.
 */
export function viewTransform() {
  const st = globalThis.canvas?.stage;
  if (!st?.scale?.x) return null;
  const a = st.scale.x, d = st.scale.y;
  return { a, d, tx: st.position.x - (st.pivot?.x ?? 0) * a, ty: st.position.y - (st.pivot?.y ?? 0) * d };
}

const wallIdOf = edge => (typeof edge?.id === "string" ? edge.id.replace(/^wall\./, "") : null);

const wallById = id => canvas.walls?.get?.(id)?.document ?? canvas.scene?.walls?.get?.(id) ?? null;

/**
 * The WallDocument behind an edge, or null. A v14 wall edge may carry no Wall
 * placeable as `object`; its id is then "wall.<Wall id>".
 */
export function wallDocumentOf(edge) {
  const direct = (edge?.object ?? edge?.wall)?.document;
  if (direct) return direct;
  const id = wallIdOf(edge);
  return id ? wallById(id) : null;
}
