import { MODULE_ID } from "../../core/ids.js";
import { errorOnce, reportError } from "../../core/report.js";
import { defineFeature } from "../../host/lifecycle/feature.js";
import { flatChange } from "../../host/scene/light-events.js";
import { documentOf } from "../../host/scene/lights.js";

export const LIVE_MS = 50;
const CHANNEL = `module.${MODULE_ID}`;

// Keyed by scene id + light id: { before: flat key → value before live changes, timer }.
const state = new Map();
const outbox = new Map();   // key → { scene, id, changes (flat), clear, timer }

const flat = o => foundry.utils.flattenObject(o ?? {});
const keyOf = (scene, id) => `${scene}.${id}`;

function docFor(scene, id) {
  if (canvas?.scene?.id !== scene) return null;
  return canvas.scene.lights?.get(id) ?? null;
}

function rebuild(doc) {
  const light = doc?.object;
  if (!light) return;
  try {
    light.initializeLightSource?.();
    light.renderFlags?.set?.({ refresh: true });
    canvas.perception.update({ refreshLighting: true, refreshVision: true });
  } catch (err) { errorOnce("live.rebuild", `live | failed to rebuild ${doc.id}`, err); }
  Hooks.callAll("penumbraLive", doc);
}

function applyLocal(doc, changes) {
  if (!doc || !changes) return;
  const k = keyOf(doc.parent?.id, doc.id);
  const st = state.get(k) ?? { before: {} };
  state.set(k, st);
  const src = doc._source ?? doc;
  for (const key of Object.keys(changes)) if (!(key in st.before)) st.before[key] = foundry.utils.deepClone(foundry.utils.getProperty(src, key) ?? null);
  doc.updateSource(foundry.utils.expandObject(changes));
  rebuild(doc);
}

function clearLocal(doc) {
  if (!doc) return;
  const k = keyOf(doc.parent?.id, doc.id);
  const st = state.get(k);
  if (!st) return;
  state.delete(k);
  clearTimeout(st.timer);
  if (Object.keys(st.before).length) doc.updateSource(foundry.utils.expandObject(st.before));
  rebuild(doc);
}

function send(k) {
  const o = outbox.get(k);
  if (!o) return;
  outbox.delete(k);
  lastSent.set(k, Date.now());
  try { game.socket.emit(CHANNEL, { type: "live", scene: o.scene, id: o.id, changes: o.changes, clear: o.clear, from: game.user.id }); }
  catch (err) { reportError(`live | couldn't send`, err); }
}
const lastSent = new Map();

// At most one message per light per LIVE_MS; calls in between merge and go out with the latest values.
function queue(doc, msg) {
  const k = keyOf(doc.parent?.id, doc.id);
  let o = outbox.get(k);
  if (!o) { o = { scene: doc.parent?.id, id: doc.id, changes: {}, clear: false }; outbox.set(k, o); }
  if (msg.clear) { o.changes = {}; o.clear = true; }
  if (msg.changes) { o.clear = false; Object.assign(o.changes, msg.changes); }
  if (o.timer) return;
  const wait = Math.max(0, LIVE_MS - (Date.now() - (lastSent.get(k) ?? 0)));
  if (wait === 0) send(k);
  else o.timer = setTimeout(() => send(k), wait);
}

const asList = l => (Array.isArray(l) ? l : [l]).map(documentOf).filter(d => d?.documentName === "AmbientLight" || d?.updateSource);

// Changes lights on every client for the moment with no database write, undo history or update hooks; a reload drops them.
// `changes` has a document update's shape; { duration } clears after that many ms.
export function live(lights, changes, { duration } = {}) {
  if (!game.user?.isGM) { ui.notifications?.warn?.(game.i18n.localize("PENUMBRA.Live.GMOnly")); return; }
  const f = flat(changes);
  for (const doc of asList(lights)) {
    applyLocal(doc, f);
    queue(doc, { changes: f });
    if (duration > 0) {
      const st = state.get(keyOf(doc.parent?.id, doc.id));
      clearTimeout(st.timer);
      st.timer = setTimeout(() => clear(doc), duration);
    }
  }
}

export function clear(lights) {
  if (!game.user?.isGM) return;
  for (const doc of asList(lights)) {
    clearLocal(doc);
    queue(doc, { clear: true });
  }
}

export const isLive = light => state.has(keyOf(documentOf(light)?.parent?.id, documentOf(light)?.id));

function onMessage(msg, userId) {
  if (msg?.type !== "live") return;
  const sender = game.users?.get(userId ?? msg.from);
  if (!sender?.isGM) return;
  const doc = docFor(msg.scene, msg.id);
  if (!doc) return;
  if (msg.clear) clearLocal(doc);
  else applyLocal(doc, msg.changes);
}

function init(host) {
  host.once("ready", () => {
    if (!game.socket) {
      errorOnce("live.socket", "no socket at ready; live changes from the GM don't reach this client", new Error("game.socket is missing"));
      return;
    }
    game.socket.on(CHANNEL, onMessage);
  });
  // A real save makes the saved fields the light's own, so a clear leaves them alone.
  host.onLightEvent("updateAmbientLight", "live.saved", (doc, changes) => {
    const st = state.get(keyOf(doc.parent?.id, doc.id));
    if (!st) return;
    for (const key of Object.keys(flatChange(changes))) for (const b of Object.keys(st.before)) if (b === key || b.startsWith(`${key}.`) || key.startsWith(`${b}.`)) delete st.before[b];
  }, { everyScene: true });
  host.onTearDown("live", () => { for (const st of state.values()) clearTimeout(st.timer); state.clear(); });
}

live.clear = clear;
live.isLive = isLive;
export const api = live;

export const feature = defineFeature({ id: "live", init, ready: () => api });
