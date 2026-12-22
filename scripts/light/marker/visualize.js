/**
 * Ids of the Ambient Lights whose workings are drawn on the canvas (each
 * feature draws its own: spot pool and aim, directional parallel shape and
 * walls, soft-shadow shapes and bulb). Not saved; GM only.
 */
export const visualized = new Set();

/** Switch a light's visualization on or off; features redraw on the "penumbraVisualize" hook. */
export function setVisualized(id, on) {
  if (!id) return;
  if (on) visualized.add(id); else visualized.delete(id);
  Hooks.callAll("penumbraVisualize", id, !!on);
}
