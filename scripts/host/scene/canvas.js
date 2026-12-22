// Pixels per scene distance unit; 20 (100 px per 5 ft) before a canvas exists.
export function pxPerUnit() {
  const d = globalThis.canvas?.dimensions;
  if (!d) return 20;
  return d.distancePixels ?? ((d.size ?? 100) / (d.distance || 5));
}

export function gridSize() {
  return globalThis.canvas?.dimensions?.size ?? 100;
}

// screen = world × (a, d) + (tx, ty), read from the stage itself: stage.worldTransform lags a frame behind a pan.
export function viewTransform() {
  const st = globalThis.canvas?.stage;
  if (!st?.scale?.x) return null;
  const a = st.scale.x, d = st.scale.y;
  return { a, d, tx: st.position.x - (st.pivot?.x ?? 0) * a, ty: st.position.y - (st.pivot?.y ?? 0) * d };
}

const wallIdOf = edge => (typeof edge?.id === "string" ? edge.id.replace(/^wall\./, "") : null);

const wallById = id => canvas.walls?.get?.(id)?.document ?? canvas.scene?.walls?.get?.(id) ?? null;

// A v14 wall edge may carry no Wall placeable as `object`; its id is then "wall.<Wall id>".
export function wallDocumentOf(edge) {
  const direct = (edge?.object ?? edge?.wall)?.document;
  if (direct) return direct;
  const id = wallIdOf(edge);
  return id ? wallById(id) : null;
}
