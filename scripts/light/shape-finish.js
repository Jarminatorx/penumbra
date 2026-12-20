import { wrapPath } from "../host/wrap.js";
import { descriptorOf } from "./descriptor.js";

const finishers = [];

/** Run `fn(source)` each time a light source's hard shape has been built. Returns a function that takes `fn` out. */
export function onShapesFinished(fn) {
  finishers.push(fn);
  return () => {
    const i = finishers.indexOf(fn);
    if (i >= 0) finishers.splice(i, 1);
  };
}

/**
 * The last step of a light source's `_createShapes`. `source.shape` is the hard shape here; a finisher that puts a
 * wider shape in its place keeps the hard one in `source.penumbra.hardShape`.
 */
export function finishShapes(source) {
  descriptorOf(source).hardShape = null;
  for (const fn of finishers) fn(source);
}

let installed = false;

/** Finish every ordinary light source's shapes. A kind's class calls finishShapes itself, after its own shape. */
export function installShapeFinish(onMissing) {
  if (installed) return;
  installed = wrapPath("foundry.canvas.sources.PointLightSource.prototype._createShapes", function (wrapped, ...args) {
    const result = wrapped(...args);
    if (descriptorOf(this).kind === "point") finishShapes(this);
    return result;
  }, onMissing);
}
