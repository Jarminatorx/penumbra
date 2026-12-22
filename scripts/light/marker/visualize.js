// Ids of the Ambient Lights whose workings are drawn on the canvas; unsaved and GM only.
export const visualized = new Set();

// Features redraw on the "penumbraVisualize" hook.
export function setVisualized(id, on) {
  if (!id) return;
  if (on) visualized.add(id); else visualized.delete(id);
  Hooks.callAll("penumbraVisualize", id, !!on);
}
