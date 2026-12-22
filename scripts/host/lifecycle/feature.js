import { MODULE_ID } from "../../core/ids.js";

const defined = new Map();

export function isRunning(id) {
  const feature = defined.get(id);
  if (!feature) throw new Error(`${MODULE_ID} | no feature named "${id}" is defined`);
  return feature.isActive();
}

const FUNCTIONS = ["registerSettings", "init", "ready", "isActive", "diagnose"];
const MEMBERS = new Set(["id", "toggle", "api", ...FUNCTIONS]);

// `toggle` is the world setting that switches a part on; a part without one always runs.
// A part with no `isActive` counts as active once its `init` has returned.
export function defineFeature(spec) {
  const id = spec.id;
  if (typeof id !== "string" || !id) throw new Error(`${MODULE_ID} | a feature needs an id`);
  for (const key of Object.keys(spec)) if (!MEMBERS.has(key)) throw new Error(`${MODULE_ID} | feature "${id}" has an unknown member "${key}"`);
  for (const key of FUNCTIONS) if (key in spec && typeof spec[key] !== "function") throw new Error(`${MODULE_ID} | feature "${id}": ${key} is no function`);
  if ("toggle" in spec && typeof spec.toggle !== "string") throw new Error(`${MODULE_ID} | feature "${id}": toggle is no setting key`);
  let started = false;
  const feature = Object.freeze({
    id,
    toggle: spec.toggle ?? null,
    api: Object.freeze({ ...spec.api }),
    registerSettings: spec.registerSettings ?? (() => {}),
    init(host) {
      if (spec.init) spec.init(host);
      started = true;
    },
    ready: spec.ready ?? (() => undefined),
    isActive: spec.isActive ?? (() => started),
    diagnose: spec.diagnose ?? (() => null)
  });
  defined.set(id, feature);
  return feature;
}
