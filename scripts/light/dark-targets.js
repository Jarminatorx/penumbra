import { FLAGS } from "../core/flag-schema.js";
import { MODULE_ID } from "../core/ids.js";
import { defineFeature } from "../host/feature.js";
import { readFlag } from "../host/flags.js";

// A spotlight's target emits no light with Spotlights on or off: a world that switches them off keeps its targets dark.
function init(host) {
  host.wrap("foundry.canvas.placeables.AmbientLight.prototype._isLightSourceDisabled", function (wrapped, ...args) {
    const disabled = wrapped(...args);
    return readFlag(this.document, FLAGS.spot)?.role === "target" || disabled;
  }, path => console.error(`${MODULE_ID} | ${path} not found; a spotlight's target shines as a dim lamp`));
}

export const feature = defineFeature({ id: "darkTargets", init });
