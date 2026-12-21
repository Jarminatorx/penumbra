import { MODULE_ID } from "../core/ids.js";
import { defineFeature } from "./feature.js";
import { onTearDown } from "./lifetime.js";

/*
 * Interacting: while the GM drags a light sheet slider (or anything else that
 * rebuilds lights many times a second), Penumbra works cheaper: soft-shadow
 * masks coarser with fewer finite-height strips. INTERACT_MS after the last step, everything is redrawn at full
 * quality once (settle listeners).
 */
const INTERACT_MS = 350;

const interaction = { until: 0, timer: null, settle: new Set() };

export const isInteracting = (now = Date.now()) => now < interaction.until;

/**
 * A change that only alters how a light looks (its colour, brightness, grading,
 * animation), not where it reaches or what shadows it: while `fn` runs, the
 * light's rebuild is that (isLookOnly): Bounce doesn't replan for it (its save
 * still does, once).
 */
let lookOnly = 0;

export const isLookOnly = () => lookOnly > 0;

export function lookOnlyChange(fn) {
  lookOnly++;
  try { return fn(); } finally { lookOnly--; }
}

/** An interaction under way when the canvas goes ends there: its settle work would redraw a scene that is gone. */
function installInteraction() {
  onTearDown("interaction", () => {
    clearTimeout(interaction.timer);
    interaction.timer = null;
    interaction.settle.clear();
    interaction.until = 0;
  });
}

export const feature = defineFeature({ id: "interaction", init: installInteraction });

/** Mark a step of an interaction; `onSettle` runs once it's over (deduplicated by identity). */
export function markInteracting(onSettle) {
  interaction.until = Date.now() + INTERACT_MS;
  if (onSettle) interaction.settle.add(onSettle);
  clearTimeout(interaction.timer);
  interaction.timer = setTimeout(() => {
    interaction.timer = null;
    const fns = [...interaction.settle];
    interaction.settle.clear();
    for (const fn of fns) { try { fn(); } catch (err) { console.error(`${MODULE_ID} | interaction settle`, err); } }
    Hooks.callAll("penumbraInteractionEnd");
  }, INTERACT_MS + 10);
}
