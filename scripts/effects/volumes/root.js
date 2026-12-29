import { MODULE_ID } from "../../core/ids.js";
import { keepBefore } from "../../host/render/gpu.js";
import { clearEntries } from "./entries.js";
import { forgetProxies } from "./lights.js";
import { forgetSheets } from "./sheets.js";
import { disposeSight } from "./sight.js";
import { forgetFailure, startOver } from "./sync.js";
import { disposeTokens } from "./tokens.js";

let root = null;      // PIXI.Container in Foundry's rendered group
let frames = null;    // the tick's place in the schedule
let drawnAt = 0;

export const volumeRoot = () => root;
// Seconds since the root was drawn, for the air's drift.
export const rootAge = () => (performance.now() - drawnAt) / 1000;
export function runsIn(schedule) { frames = schedule; }
export const framesRunning = () => frames.running;

// Over the map, the tokens' art and the fog, and right under Foundry's interface group, whose names, bars, icons and borders stay
// clear. Not inside that group: a token cuts what lies under it there out of its own square. Another module may add a layer later.
export function placeRoot() {
  const { interface: labels } = canvas;
  // Foundry sorts this group, and the order holds at an equal zIndex.
  if (root.zIndex !== labels.zIndex) root.zIndex = labels.zIndex;
  keepBefore(labels.parent, root, labels);
}

export function drawRoot() {
  // Foundry fires canvasTearDown only for a canvas that was ready: after a failed draw the disposer never ran.
  tearDown();
  if (!canvas.interface?.parent) return;
  root = new PIXI.Container();
  root.eventMode = "none";
  root.name = `${MODULE_ID}-volumes`;
  placeRoot();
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

// The scene is gone, and with it what open sheets and dragged lights said of it.
export function leaveScene() {
  tearDown();
  forgetSheets();
  forgetProxies();
}
