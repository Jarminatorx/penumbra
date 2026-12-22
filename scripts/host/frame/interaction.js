import { defineFeature } from "../lifecycle/feature.js";
import { errorOnce } from "../../core/report.js";

// While something rebuilds lights many times a second (a dragged slider), Penumbra works cheaper.
// INTERACT_MS after the last step, the settle listeners redraw at full quality.
const INTERACT_MS = 350;

const interaction = { until: 0, timer: null, settle: new Set() };

export const isInteracting = (now = Date.now()) => now < interaction.until;

// While `fn` runs, a light's rebuild changes only its look, so Bounce skips its replan.
let lookOnly = 0;

export const isLookOnly = () => lookOnly > 0;

export function lookOnlyChange(fn) {
  lookOnly++;
  try { return fn(); } finally { lookOnly--; }
}

// An interaction ends with the canvas: its settle work would redraw a scene that is gone.
function installInteraction(host) {
  host.onTearDown("interaction", () => {
    clearTimeout(interaction.timer);
    interaction.timer = null;
    interaction.settle.clear();
    interaction.until = 0;
  });
}

export const feature = defineFeature({ id: "interaction", init: installInteraction });

// `onSettle` runs once the interaction is over.
export function markInteracting(onSettle) {
  interaction.until = Date.now() + INTERACT_MS;
  if (onSettle) interaction.settle.add(onSettle);
  clearTimeout(interaction.timer);
  interaction.timer = setTimeout(() => {
    interaction.timer = null;
    const fns = [...interaction.settle];
    interaction.settle.clear();
    for (const fn of fns) { try { fn(); } catch (err) { errorOnce("interaction.settle", `interaction settle`, err); } }
  }, INTERACT_MS + 10);
}
