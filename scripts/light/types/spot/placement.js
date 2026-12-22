import { reportError } from "../../../core/report.js";
import { gridSize } from "../../../host/scene/canvas.js";
import { createSpotlight } from "./create.js";
import { L } from "./setup.js";
import { beamPoints } from "./marker.js";

/*
 * After the Add spotlight tool: press on the canvas where the light goes,
 * drag to where it points, release (target there). A click without a drag
 * aims it four squares east. Escape or right click cancels. Pointer events
 * are caught (capture phase, on window) before the canvas sees them, so core
 * doesn't start its own light drag.
 */
const placing = { armed: false, start: null, preview: null, abort: null };

function clientToCanvas(ev) {
  if (typeof canvas.canvasCoordinatesFromClient === "function") return canvas.canvasCoordinatesFromClient({ x: ev.clientX, y: ev.clientY });
  const view = canvas.app.view, r = view.getBoundingClientRect();
  const p = { x: (ev.clientX - r.left) * (canvas.app.renderer.screen.width / r.width), y: (ev.clientY - r.top) * (canvas.app.renderer.screen.height / r.height) };
  return canvas.stage.worldTransform.applyInverse(p);
}

function drawPlacement(a, b) {
  let g = placing.preview;
  if (!g || g.destroyed) {
    g = placing.preview = new PIXI.Graphics();
    g.eventMode = "none";
    canvas.interface?.addChild(g);
  }
  const size = gridSize(), w = Math.max(2, size / 25);
  g.clear();
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  if (d > size * 0.25) {
    const ux = (b.x - a.x) / d, uy = (b.y - a.y) / d, len = size * 0.75, half = size * 0.3;
    g.lineStyle(w * 0.6, 0x00d0ff, 0.9).moveTo(a.x, a.y).lineTo(b.x, b.y);
    g.lineStyle(w * 0.6, 0x000000, 0.85).beginFill(0xffffff, 0.9)
      .drawPolygon(beamPoints(a.x, a.y, Math.atan2(uy, ux), len, Math.atan2(half, len))).endFill();
    g.lineStyle(w * 0.75, 0x00d0ff, 1).drawCircle(b.x, b.y, size * 0.2);
  } else {
    g.lineStyle(w * 0.6, 0x000000, 0.85).beginFill(0xffffff, 0.9).drawCircle(a.x, a.y, size * 0.2).endFill();
  }
}

export function endPlacement() {
  placing.abort?.abort();
  placing.preview?.parent?.removeChild(placing.preview);
  placing.preview?.destroy();
  Object.assign(placing, { armed: false, start: null, preview: null, abort: null });
}

/** Arm click-drag-release placement (GM, Lighting layer). */
export function armPlacement() {
  if (!game.user.isGM || !canvas?.ready) return;
  endPlacement();
  if (canvas.lighting && !canvas.lighting.active) canvas.lighting.activate();
  placing.armed = true;
  const abort = placing.abort = new AbortController();
  const opts = { capture: true, signal: abort.signal };
  const onCanvas = ev => ev.target === canvas.app?.view;
  const swallow = ev => { ev.preventDefault(); ev.stopImmediatePropagation(); };
  globalThis.addEventListener("pointerdown", ev => {
    if (!onCanvas(ev)) return;
    swallow(ev);
    if (ev.button !== 0) { endPlacement(); return; }
    placing.start = clientToCanvas(ev);
    drawPlacement(placing.start, placing.start);
  }, opts);
  globalThis.addEventListener("pointermove", ev => {
    if (!placing.start) return;
    swallow(ev);
    drawPlacement(placing.start, clientToCanvas(ev));
  }, opts);
  globalThis.addEventListener("pointerup", ev => {
    if (!placing.start) return;
    swallow(ev);
    const a = placing.start, b = clientToCanvas(ev);
    endPlacement();
    const g = gridSize();
    const dragged = Math.hypot(b.x - a.x, b.y - a.y) > g * 0.25;
    const target = dragged ? b : { x: a.x + 4 * g, y: a.y };
    createSpotlight({ x: a.x, y: a.y, targetX: target.x, targetY: target.y }).catch(err => {
      reportError(`spot | failed to create a spotlight`, err);
      ui.notifications.error(L("Error"));
    });
  }, opts);
  globalThis.addEventListener("keydown", ev => { if (ev.key === "Escape") { swallow(ev); endPlacement(); } }, opts);
  globalThis.addEventListener("contextmenu", ev => { if (onCanvas(ev)) { swallow(ev); endPlacement(); } }, opts);
  ui.notifications?.info(L("PlaceHint"));
}
