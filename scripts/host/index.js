import { onWallsChanged } from "./walls/edge-clock.js";
import { onDefaultWallHeightChanged } from "./walls/heights.js";
import { onLightEvent } from "./scene/light-events.js";
import { onTearDown } from "./lifecycle/lifetime.js";
import { everyFrame, nextFrame } from "./frame/schedule.js";
import { debugOn, getSetting, liveSwitch } from "./settings/values.js";
import { wrapPath } from "./lifecycle/wrap.js";

/**
 * What a part installs itself with: the argument of a feature's `init` (docs/architecture.md, "Feature contract").
 * Listeners, wraps and frame work run in the order they were added, so the order of the list in penumbra.js is the
 * order of every chain. A test hands `init` a stand-in with these names.
 */
export const host = Object.freeze({
  wrap: wrapPath,
  on: (hook, fn) => Hooks.on(hook, fn),
  once: (hook, fn) => Hooks.once(hook, fn),
  onLightEvent,
  onTearDown,
  everyFrame,
  nextFrame,
  onWallsChanged,
  onDefaultWallHeightChanged,
  setting: getSetting,
  debugOn,
  liveSwitch
});
