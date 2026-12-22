import { MODULE_ID } from "../../core/ids.js";
import { setSortKeys } from "../../host/gpu.js";
import { destroyEntry } from "./entries.js";
import { forgetProxies } from "./lights.js";
import { forgetSheets } from "./sheets.js";
import { disposeSight } from "./sight.js";
import { qualityKey, state } from "./state.js";
import { disposeTokens } from "./tokens.js";

export function drawRoot() {
  // Foundry fires canvasTearDown only for a canvas that was ready: after a failed draw the disposer never ran.
  tearDown();
  const parent = canvas.interface;
  if (!parent) return;
  const root = new PIXI.Container();
  root.eventMode = "none";
  root.name = `${MODULE_ID}-volumes`;
  // Under everything else in the interface group (grid, drawings, rulers); placeAboveTokens moves it past the tokens.
  setSortKeys(root, -1000);
  parent.addChildAt(root, 0);
  state.root = root;
  state.orderDue = true;
  state.order = null;
  state.t0 = performance.now();
  state.dirty = true;
  state.quality = qualityKey();
  state.frames.start();
}

export function tearDown() {
  state.frames.stop();
  for (const e of state.entries.values()) destroyEntry(e);
  state.entries.clear();
  if (state.root) {
    state.root.filters = null;
    state.root.mask = null;
    state.root.parent?.removeChild(state.root);
    state.root.destroy({ children: true });
  }
  state.root = null;
  state.failed = false;
  disposeSight();
  disposeTokens();
}

/** The scene is gone: what was drawn, and what open sheets and dragged lights had said of it. */
export function leaveScene() {
  tearDown();
  forgetSheets();
  forgetProxies();
}
