import { MODULE_ID } from "../core/ids.js";

/**
 * A logger for one feature. `log(...)` prints one plain line when that
 * feature's debug setting is on; `logOnce(key, ...)` once per session.
 * `debug` is read through `isOn`, so the feature controls it.
 */
export function makeLogger(tag, isOn) {
  const once = new Set();
  const log = (...parts) => {
    if (!isOn()) return;
    console.log(`${MODULE_ID} | ${tag} | ${parts.join(" ")}`);
  };
  const logOnce = (key, ...parts) => {
    if (once.has(key)) return;
    once.add(key);
    log(...parts);
  };
  return { log, logOnce };
}
