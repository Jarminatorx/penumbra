/**
 * Brightness 0 is no light (0.50.19). Penumbra's Brightness drives core's Luminosity, and core still lights a
 * light's area at Luminosity 0 (its dim / bright levels, the map in its background layer, other modules' shaders on
 * it: Wall Murals' glass), so a light at 0 showed its pool. An Ambient Light at Brightness 0 or below (not a darkness
 * source) is switched off, as Foundry switches off a disabled light: no pool, no gobo, no mural, no bounce, no air.
 *
 * Targets Foundry v14 only.
 */
import { defineFeature } from "./host/feature.js";
import { MODULE_ID, wrapPath } from "./shared.js";

/** Is a light with this source data off for being at Brightness 0? */
export function offAtZero(doc, data) {
  const lum = Number(data?.luminosity ?? doc?.config?.luminosity);
  if (!Number.isFinite(lum) || lum > 0) return false;
  if (data?.negative || doc?.config?.negative || doc?.isDarknessSource || doc?.config?.isDarkness) return false;
  return true;
}

let active = false;
const isActive = () => active;

function init() {
  const P = "foundry.canvas.placeables.AmbientLight.prototype";
  active = wrapPath(`${P}._getLightSourceData`, function (wrapped, ...args) {
    const data = wrapped(...args);
    try { return offAtZero(this.document, data) ? { ...data, disabled: true } : data; }
    catch (err) { console.error(`${MODULE_ID} | brightness 0 | left the light on`, err); return data; }
  }, path => console.error(`${MODULE_ID} | brightness 0 | can't patch ${path}: not found`));
}

export const feature = defineFeature({ id: "brightnessOff", init, isActive });
