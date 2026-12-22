import { MODULE_ID } from "../../core/ids.js";
import { errorOnce } from "../../core/report.js";

const chains = new Map();

// libWrapper allows one wrapper per method per package, so each path gets one wrapper that runs every handler, first registered outermost.
// `fn(wrapped, ...args)` must call `wrapped` unless `type` is "MIXED"; `consequence` says what the user sees without the method.
export function wrapPath(path, fn, consequence, type = "WRAPPER") {
  if (typeof consequence !== "string" || !consequence) throw new Error(`${MODULE_ID} | a wrap of ${path} says nothing of what happens without it`);
  const known = chains.get(path);
  if (known) { known.push(fn); return true; }
  const parts = path.split(".");
  const method = parts.pop();
  const owner = parts.reduce((o, k) => o?.[k], globalThis);
  if (typeof owner?.[method] !== "function") {
    errorOnce(`wrap.${path}.${consequence}`, `${path} not found; ${consequence}`, new Error(path));
    return false;
  }
  const chain = [fn];
  chains.set(path, chain);
  const dispatch = function (wrapped, ...args) {
    const self = this;
    const step = (i, ...a) => (i < chain.length ? chain[i].call(self, (...b) => step(i + 1, ...b), ...a) : wrapped(...a));
    return step(0, ...args);
  };
  if (globalThis.libWrapper) {
    libWrapper.register(MODULE_ID, path, dispatch, type);
    return true;
  }
  const original = owner[method];
  owner[method] = function (...args) {
    return dispatch.call(this, original.bind(this), ...args);
  };
  return true;
}
