// host/lifetime.js — the one path by which Penumbra lets go of a canvas: Foundry tears it down before it draws a scene.

import { MODULE_ID } from "../core/ids.js";

const disposers = [];

/**
 * Calls `dispose` each time Foundry tears the canvas down, after the disposers registered before it. `id` names it
 * in a failure report.
 */
export function onTearDown(id, dispose) {
  if (typeof dispose !== "function") throw new Error(`${MODULE_ID} | lifetime: "${id}" gave no function`);
  if (disposers.some(disposer => disposer.id === id)) throw new Error(`${MODULE_ID} | lifetime: "${id}" is already registered`);
  if (!disposers.length) Hooks.on("canvasTearDown", () => { tearDown(); });
  disposers.push({ id, dispose });
}

// Foundry reports a failed hook listener and calls the next one; a disposer gets the same.
function tearDown() {
  for (const { id, dispose } of disposers) {
    try { dispose(); }
    catch (err) { Hooks.onError(`${MODULE_ID}.${id}`, err, { msg: `${MODULE_ID} | ${id} failed at canvas teardown`, hook: "canvasTearDown", log: "error" }); }
  }
}

/** The disposers by id, in the order a teardown calls them. */
export const tearDownOrder = () => disposers.map(disposer => disposer.id);
