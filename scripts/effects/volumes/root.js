import { MODULE_ID } from "../../core/ids.js";
import { setSortKeys } from "../../host/render/gpu.js";
import { clearEntries } from "./entries.js";
import { forgetProxies } from "./lights.js";
import { resetOrder } from "./order.js";
import { forgetSheets } from "./sheets.js";
import { disposeSight } from "./sight.js";
import { forgetFailure, startOver } from "./sync.js";
import { disposeTokens } from "./tokens.js";

let root = null;      // PIXI.Container in canvas.interface
let frames = null;    // the tick's place in the schedule
let drawnAt = 0;

export const volumeRoot = () => root;
/** Seconds since the root was drawn, for the air's drift. */
export const rootAge = () => (performance.now() - drawnAt) / 1000;
/** The tick's place in the schedule: it runs while a root is drawn. */
export function runsIn(schedule) { frames = schedule; }
export const framesRunning = () => frames.running;

export function drawRoot() {
  // Foundry fires canvasTearDown only for a canvas that was ready: after a failed draw the disposer never ran.
  tearDown();
  const parent = canvas.interface;
  if (!parent) return;
  root = new PIXI.Container();
  root.eventMode = "none";
  root.name = `${MODULE_ID}-volumes`;
  // Under everything else in the interface group (grid, drawings, rulers); placeAboveTokens moves it past the tokens.
  setSortKeys(root, -1000);
  parent.addChildAt(root, 0);
  resetOrder();
  drawnAt = performance.now();
  startOver();
  frames.start();
}

function tearDown() {
  frames.stop();
  clearEntries();
  if (root) {
    root.filters = null;
    root.mask = null;
    root.parent?.removeChild(root);
    root.destroy({ children: true });
  }
  root = null;
  forgetFailure();
  disposeSight();
  disposeTokens();
}

/** The scene is gone: what was drawn, and what open sheets and dragged lights had said of it. */
export function leaveScene() {
  tearDown();
  forgetSheets();
  forgetProxies();
}
