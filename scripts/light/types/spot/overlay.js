import { errorOnce } from "../../../core/report.js";
import { gridSize, pxPerUnit } from "../../../host/canvas.js";
import { visualized } from "../../../host/lights.js";
import { nextFrame } from "../../../host/schedule.js";
import { typeState } from "../../descriptor.js";
import { computeSpot, sourcesFor } from "./aim.js";
import { isSource, isTarget } from "./flags.js";
import { L } from "./log.js";
import { shaderState } from "./shader.js";

const overlay = { container: null };

export function clearOverlay() {
  if (!overlay.container) return;
  overlay.container.parent?.removeChild(overlay.container);
  overlay.container.destroy({ children: true });
  overlay.container = null;
}

export function scheduleOverlay() {
  nextFrame("spot.overlay", () => {
    try { drawOverlay(); } catch (err) { errorOnce("spot.overlay", `spot | overlay failed`, err); }
  });
}

function makeText(text, size, color) {
  const Precise = foundry.canvas?.containers?.PreciseText ?? globalThis.PreciseText;
  const style = Precise?.getTextStyle?.({ fontSize: size, fill: color, strokeThickness: Math.max(2, size / 6) })
    ?? { fontSize: size, fill: color, stroke: 0x000000, strokeThickness: Math.max(2, size / 6) };
  const t = Precise ? new Precise(text, style) : new PIXI.Text(text, style);
  t.anchor?.set?.(0.5, 0);
  return t;
}

/**
 * For each spotlight: orange = final lit shape (pool after walls), yellow =
 * outer pool, pale yellow = inner (full-strength) pool, cyan line = light to
 * target, elevations at both ends, and a readout under the target.
 */
function drawOverlay() {
  clearOverlay();
  if (!canvas?.ready || !game.user.isGM || !visualized.size) return;
  const layer = canvas.lighting;
  if (!layer) return;
  const root = new PIXI.Container();
  root.eventMode = "none";
  const g = new PIXI.Graphics();
  root.addChild(g);
  const size = gridSize();
  const w = Math.max(2, size / 25);
  const font = Math.max(12, size / 4);
  const units = canvas.scene.grid.units || "";
  const k = pxPerUnit();
  const fmt = v => `${Math.round(v * 10) / 10} ${units}`.trim();

  // Visualized sources (per light, from the sheet); a dragged preview follows its light.
  const sources = [...(layer.placeables ?? []), ...(layer.preview?.children ?? [])].filter(l => isSource(l.document) && visualized.has(l.document.id));
  for (const light of sources) {
    const doc = light.document;
    const spot = typeState(light, "spot") ?? computeSpot(doc);
    const a = { x: doc.x, y: doc.y };
    const alpha = light.isPreview ? 0.6 : 1;

    if (spot.geom) {
      const shape = light.lightSource?.shape?.points;
      if (shape?.length) g.lineStyle(w, 0xff8800, alpha).drawPolygon(shape);
      g.lineStyle(w * 0.75, 0xffe600, alpha).drawPolygon(spot.geom.outerPts.flat());
      if (spot.geom.innerPts.length) g.lineStyle(w * 0.5, 0xfff7a0, alpha).drawPolygon(spot.geom.innerPts.flat());
    }
    const t = spot.target;
    if (t) {
      const ok = !!spot.geom;
      g.lineStyle(w * 0.6, ok ? 0x00d0ff : 0xff3030, alpha).moveTo(a.x, a.y).lineTo(t.x, t.y);
      g.lineStyle(w * 0.75, ok ? 0x00d0ff : 0xff3030, alpha)
        .moveTo(t.x - w * 5, t.y).lineTo(t.x + w * 5, t.y)
        .moveTo(t.x, t.y - w * 5).lineTo(t.x, t.y + w * 5)
        .drawCircle(t.x, t.y, w * 3);
      const tLabel = makeText(fmt(t.elevation), font, 0x9be9ff);
      tLabel.position.set(t.x, t.y + size * 0.45);
      root.addChild(tLabel);
      let info;
      if (ok) {
        const tilt = (spot.geom.frame.tilt * 180 / Math.PI).toFixed(0);
        info = game.i18n.format("PENUMBRA.Spot.Readout", {
          tilt, length: (spot.geom.length / k).toFixed(0), width: (spot.geom.width / k).toFixed(0), units
        });
        const state = light.lightSource ? shaderState(light.lightSource) : "none";
        if (state !== "on") info += ` · ${game.i18n.format("PENUMBRA.Spot.ShaderState", { state })}`;
      } else info = L("ReadoutBelow");
      const infoLabel = makeText(info, font * 0.8, ok ? 0xffffff : 0xff8080);
      infoLabel.position.set(t.x, t.y + size * 0.45 + font * 1.2);
      root.addChild(infoLabel);
    } else {
      const label = makeText(L("ReadoutNoTarget"), font * 0.8, 0xff8080);
      label.position.set(a.x, a.y + size * 0.45 + font * 1.2);
      root.addChild(label);
    }
    const sLabel = makeText(fmt(Number(doc.elevation) || 0), font, 0xffe600);
    sLabel.position.set(a.x, a.y + size * 0.45);
    root.addChild(sLabel);
  }
  // Targets nobody points at.
  for (const light of layer.placeables ?? []) {
    if (!isTarget(light.document) || sourcesFor(light.id).length) continue;
    const label = makeText(L("OrphanTarget"), font * 0.8, 0xff8080);
    label.position.set(light.document.x, light.document.y + size * 0.45);
    root.addChild(label);
  }
  canvas.interface.addChild(root);
  overlay.container = root;
}
