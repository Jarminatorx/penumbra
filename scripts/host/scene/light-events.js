import { MODULE_ID } from "../../core/ids.js";
import { errorOnce } from "../../core/report.js";

const EVENTS = ["preUpdate", "update", "create", "delete", "draw", "refresh", "destroy", "control"];
const HOOKS = new Set(["AmbientLight", "Token", "Wall"].flatMap(document => EVENTS.map(event => `${event}${document}`)));

const subscribers = new Map();

/**
 * Calls `fn` with the hook's arguments each time Foundry fires `hook` for the scene on the canvas, after the
 * subscribers that came before it. `id` names the subscriber in a failure report. A subscriber's return value is
 * dropped, so none cancels a `preUpdate` hook. A subscriber that keeps documents right (it writes one, or rewrites
 * the change) passes `everyScene`: a change in a scene nobody views still needs it. One that draws leaves it out.
 */
export function onLightEvent(hook, id, fn, { everyScene = false } = {}) {
  if (!HOOKS.has(hook)) throw new Error(`${MODULE_ID} | light events: "${hook}" is no hook for a light, token or wall`);
  if (typeof fn !== "function") throw new Error(`${MODULE_ID} | light events: "${id}" gave no function for ${hook}`);
  if (!subscribers.has(hook)) {
    subscribers.set(hook, []);
    Hooks.on(hook, (...args) => { notify(hook, args); });
  }
  const list = subscribers.get(hook);
  if (list.some(subscriber => subscriber.id === id)) throw new Error(`${MODULE_ID} | light events: "${id}" already listens for ${hook}`);
  list.push({ id, fn, everyScene });
}

const flattened = new WeakMap();

/** An update's change with its keys flattened to paths and `_id` left out, worked out once for every subscriber. */
export function flatChange(changes) {
  let flat = flattened.get(changes);
  if (!flat) {
    flat = foundry.utils.flattenObject(changes);
    delete flat._id;
    flattened.set(changes, flat);
  }
  return flat;
}

let rebuilt = null;

/**
 * Rebuilds a light after a change Foundry leaves alone (flags only). Within one event a light is rebuilt once,
 * whichever subscribers ask.
 */
export function rebuildLight(placeable) {
  if (rebuilt?.has(placeable)) return;
  rebuilt?.add(placeable);
  placeable.initializeLightSource();
  canvas.perception.update(REFRESH);
}

const REFRESH = { refreshLighting: true, refreshVision: true };

/**
 * Rebuilds each light, calls `after(light)` for it, and asks for one refresh of lighting and vision when any was
 * rebuilt. A light that fails is reported under `label` ("spot.sweep") and the rest go on. Returns the number rebuilt.
 */
export function rebuildLights(lights, label, after) {
  let count = 0;
  for (const light of lights) {
    try {
      light.initializeLightSource();
      if (after) after(light);
      count++;
    } catch (err) { errorOnce(label, `${label} | failed to rebuild light ${light.id}`, err); }
  }
  if (count) canvas.perception.update(REFRESH);
  return count;
}

const sceneOf = subject => (subject?.document ?? subject)?.parent;

// Foundry reports a failed hook listener and calls the next one; a subscriber gets the same.
function notify(hook, args) {
  const scene = sceneOf(args[0]);
  const elsewhere = !!scene && scene !== canvas.scene;
  const outer = rebuilt;
  rebuilt = new Set();
  try {
    for (const { id, fn, everyScene } of subscribers.get(hook)) {
      if (elsewhere && !everyScene) continue;
      try { fn(...args); }
      catch (err) { Hooks.onError(`${MODULE_ID}.${id}`, err, { msg: `${MODULE_ID} | ${id} failed on ${hook}`, hook, log: "error" }); }
    }
  } finally { rebuilt = outer; }
}

/** The subscribers that hear of a change in every scene, as `hook: id`. */
export const everySceneSubscribers = () => [...subscribers].flatMap(([hook, list]) => list.filter(subscriber => subscriber.everyScene).map(subscriber => `${hook}: ${subscriber.id}`));

/** Each hook's subscribers by id, in the order they are called. */
export const lightEventSubscribers = () => Object.fromEntries([...subscribers].map(([hook, list]) => [hook, list.map(subscriber => subscriber.id)]));
