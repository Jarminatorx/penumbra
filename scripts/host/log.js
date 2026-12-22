import { MODULE_ID } from "../core/ids.js";

// Prints one plain line while `isOn()` holds, so the feature controls its debug switch.
export function makeLogger(tag, isOn) {
  const log = (...parts) => {
    if (!isOn()) return;
    console.log(`${MODULE_ID} | ${tag} | ${parts.join(" ")}`);
  };
  return { log };
}
