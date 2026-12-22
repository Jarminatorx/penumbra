import { defineFeature } from "../../host/lifecycle/feature.js";
import { errorOnce } from "../../core/report.js";

// Core still lights a light's area at Luminosity 0, so a light at Brightness 0 is switched off the way a disabled one is.
export function offAtZero(doc, data) {
  const lum = Number(data?.luminosity ?? doc?.config?.luminosity);
  if (!Number.isFinite(lum) || lum > 0) return false;
  if (data?.negative || doc?.config?.negative || doc?.isDarknessSource || doc?.config?.isDarkness) return false;
  return true;
}

let active = false;
const isActive = () => active;

function init(host) {
  const P = "foundry.canvas.placeables.AmbientLight.prototype";
  active = host.wrap(`${P}._getLightSourceData`, function (wrapped, ...args) {
    const data = wrapped(...args);
    try { return offAtZero(this.document, data) ? { ...data, disabled: true } : data; }
    catch (err) { errorOnce("brightnessOff.data", `brightness 0 | left the light on`, err); return data; }
  }, "a light at Brightness 0 stays on");
}

export const feature = defineFeature({ id: "brightnessOff", init, isActive });
