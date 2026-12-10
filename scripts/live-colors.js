/**
 * Live colour pickers (0.52.1), everywhere in Foundry.
 *
 * A browser's colour swatch (<input type="color">) sends "input" while its picker is open and "change" only when the
 * picker closes. Foundry (its <color-picker> element, sheets that save or preview on change) listens for "change", so
 * a colour updated only after clicking outside the picker. Here every "input" from a swatch is followed by a "change"
 * on it (at most every THROTTLE_MS while dragging, the last one always sent), so colours update with each click.
 */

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

/** A swatch's "input": a "change" now, or once THROTTLE_MS has passed since the last one. */
export function onColorInput(ev) {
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
export function init() {
  if (installed || typeof document === "undefined") return;
  installed = true;
  document.addEventListener("input", onColorInput, true);
}
