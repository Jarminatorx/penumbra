// host/light-events.js — one listener per Foundry hook for a light, token or wall change; the features subscribe to it.

import { MODULE_ID } from "../core/ids.js";

const EVENTS = ["preUpdate", "update", "create", "delete", "draw", "refresh", "destroy", "control"];
const HOOKS = new Set(["AmbientLight", "Token", "Wall"].flatMap(document => EVENTS.map(event => `${event}${document}`)));

const subscribers = new Map();

/**
 * Calls `fn` with the hook's arguments each time Foundry fires `hook`, after the subscribers that came before it.
 * `id` names the subscriber in a failure report. A subscriber's return value is dropped, so none cancels a
 * `preUpdate` hook.
 */
export function onLightEvent(hook, id, fn) {
  if (!HOOKS.has(hook)) throw new Error(`${MODULE_ID} | light events: "${hook}" is no hook for a light, token or wall`);
  if (typeof fn !== "function") throw new Error(`${MODULE_ID} | light events: "${id}" gave no function for ${hook}`);
  if (!subscribers.has(hook)) {
    subscribers.set(hook, []);
    Hooks.on(hook, (...args) => { notify(hook, args); });
  }
  const list = subscribers.get(hook);
  if (list.some(subscriber => subscriber.id === id)) throw new Error(`${MODULE_ID} | light events: "${id}" already listens for ${hook}`);
  list.push({ id, fn });
}

// Foundry reports a failed hook listener and calls the next one; a subscriber gets the same.
function notify(hook, args) {
  for (const { id, fn } of subscribers.get(hook)) {
    try { fn(...args); }
    catch (err) { Hooks.onError(`${MODULE_ID}.${id}`, err, { msg: `${MODULE_ID} | ${id} failed on ${hook}`, hook, log: "error" }); }
  }
}

/** Each hook's subscribers by id, in the order they are called. */
export const lightEventSubscribers = () => Object.fromEntries([...subscribers].map(([hook, list]) => [hook, list.map(subscriber => subscriber.id)]));
