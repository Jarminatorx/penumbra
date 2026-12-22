import { MODULE_ID } from "../../core/ids.js";
import { errorOnce } from "../../core/report.js";

/** Handlers per wrapped path: one real wrapper per method, however many features hook it. */
const chains = new Map();

/**
 * Wrap a method by dotted path (libWrapper when available, a plain wrapper
 * otherwise). `fn(wrapped, ...args)` must always call `wrapped`, unless `type`
 * is "MIXED" (libWrapper's type for wrappers that may replace the call).
 *
 * libWrapper allows one wrapper per method per package, and Spot and
 * Directional both wrap AmbientLight#initializeLightSource and
 * #_getLightSourceData. So each path gets a single wrapper that runs every
 * handler registered for it in turn (first registered = outermost), the last
 * one calling the original.
 *
 * A method Foundry lacks is reported here, with `consequence`: the caller's sentence on what the user sees without it.
 * @returns {boolean} whether the method was found and wrapped.
 */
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
