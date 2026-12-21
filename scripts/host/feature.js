import { MODULE_ID } from "../core/ids.js";

const FUNCTIONS = ["registerSettings", "init", "ready", "isActive", "diagnose"];
const MEMBERS = new Set(["id", "toggle", "api", ...FUNCTIONS]);

/**
 * A part that installs itself (docs/architecture.md, "Feature contract"). `id` names it in the status, in a failure
 * report and, for a part whose `ready` answers an object, in the API. `toggle` is the world setting that switches it
 * on; a part without one always runs. `api` holds names for the top of the API, there from init. `init(host)`
 * installs the part with the services in host/index.js. A part that gives no `isActive` counts as active once its
 * `init` has returned. Throws for a member the contract lacks or one of the wrong type.
 */
export function defineFeature(spec) {
  const id = spec.id;
  if (typeof id !== "string" || !id) throw new Error(`${MODULE_ID} | a feature needs an id`);
  for (const key of Object.keys(spec)) if (!MEMBERS.has(key)) throw new Error(`${MODULE_ID} | feature "${id}" has an unknown member "${key}"`);
  for (const key of FUNCTIONS) if (key in spec && typeof spec[key] !== "function") throw new Error(`${MODULE_ID} | feature "${id}": ${key} is no function`);
  if ("toggle" in spec && typeof spec.toggle !== "string") throw new Error(`${MODULE_ID} | feature "${id}": toggle is no setting key`);
  let started = false;
  return Object.freeze({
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
}
