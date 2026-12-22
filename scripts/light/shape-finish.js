import { MODULE_ID } from "../core/ids.js";
import { errorOnce } from "../core/report.js";
import { defineFeature } from "../host/feature.js";
import { descriptorOf } from "./descriptor.js";
import { cutHardShape } from "./hard-cut.js";
import { maskService } from "./mask-service.js";

const finishers = [];

/**
 * Run `fn(source, soft)` each time a light source's hard shape has been built; `soft` is the mask service's answer
 * for the source. Returns a function that takes `fn` out.
 */
export function onShapesFinished(fn) {
  finishers.push(fn);
  return () => {
    const i = finishers.indexOf(fn);
    if (i >= 0) finishers.splice(i, 1);
  };
}

/**
 * The last step of a light source's `_createShapes`. A light drawn without a shadow mask is first cut by the door
 * panels it stops at, unless its type's own shape already stops at them. `source.shape` is then the hard shape; a
 * finisher that puts a wider shape in its place keeps the hard one in `source.penumbra.hardShape`.
 */
export function finishShapes(source, { stopsAtLightEdges = false } = {}) {
  const own = descriptorOf(source);
  own.hardShape = null;
  own.cutBy = 0;
  const soft = Boolean(source.shape) && maskService().isSoft(source);
  if (!soft && !stopsAtLightEdges && source.shape?.points?.length >= 6) {
    try { own.cutBy = cutHardShape(source); }
    catch (err) { errorOnce("light.hardCut", "a light's shape couldn't be cut by door panels; it shines through them", err); }
  }
  for (const fn of finishers) fn(source, soft);
}

// Finishes every ordinary light source's shapes. A type's class calls finishShapes itself, after its own shape.
function init(host) {
  host.wrap("foundry.canvas.sources.PointLightSource.prototype._createShapes", function (wrapped, ...args) {
    const result = wrapped(...args);
    if (descriptorOf(this).lightType === "point") finishShapes(this);
    return result;
  }, path => console.error(`${MODULE_ID} | ${path} not found; lights shine through door panels and keep hard shadows`));
}

export const feature = defineFeature({ id: "shapeFinish", init });
