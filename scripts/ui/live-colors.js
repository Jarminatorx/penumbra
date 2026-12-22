import { defineFeature } from "../host/lifecycle/feature.js";

const THROTTLE_MS = 80;
const pending = new WeakMap();   // swatch → { timer, last }
const OURS = Symbol("penumbra.liveColor");

function fire(el) {
  const p = pending.get(el);
  if (p) { p.timer = null; p.last = performance.now(); }
  const ev = new Event("change", { bubbles: true });
  ev[OURS] = true;
  el.dispatchEvent(ev);
}

// A browser swatch sends "change" only when its picker closes, and Foundry listens for "change": each "input" is followed by one.
function onColorInput(ev) {
  const el = ev.target;
  if (!(el instanceof HTMLInputElement) || el.type !== "color" || ev[OURS]) return;
  let p = pending.get(el);
  if (!p) pending.set(el, p = { timer: null, last: -Infinity });
  if (p.timer) return;
  const wait = THROTTLE_MS - (performance.now() - p.last);
  if (wait <= 0) fire(el);
  else p.timer = setTimeout(() => fire(el), wait);
}

let installed = false;
export function setOn(on) {
  if (typeof document === "undefined" || !!on === installed) return;
  installed = !!on;
  if (installed) document.addEventListener("input", onColorInput, true);
  else document.removeEventListener("input", onColorInput, true);
}
function init(host) {
  setOn(host.setting("general.liveColors"));
  host.on("penumbraLiveColors", setOn);
}

export const feature = defineFeature({ id: "liveColors", init });
