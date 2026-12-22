import { onWallsChanged } from "./walls/edge-clock.js";
import { onDefaultWallHeightChanged, onEdgesChanged } from "./walls/heights.js";
import { onLightEvent } from "./scene/light-events.js";
import { onTearDown } from "./lifecycle/lifetime.js";
import { everyFrame, nextFrame } from "./frame/schedule.js";
import { debugOn, getSetting, liveSwitch } from "./settings/values.js";
import { wrapPath } from "./lifecycle/wrap.js";

// What a feature's `init` receives. Listeners, wraps and frame work run in the order they were added.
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
  onEdgesChanged,
  setting: getSetting,
  debugOn,
  liveSwitch
});
