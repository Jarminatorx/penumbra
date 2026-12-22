import { errorOnce } from "../../../core/report.js";
import { gridSize } from "../../../host/scene/canvas.js";
import { peelLight, placeIcon, removeIcon } from "../../marker/control-icon.js";
import { swept, targetPosition } from "./aim.js";
import { isTarget, spotFlags } from "./flags.js";

// A pie slice: its tip at (x, y), its far side an arc; `half` is in radians.
export function beamPoints(x, y, angle, len, half, steps = 12) {
  const pts = [x, y];
  for (let i = 0; i <= steps; i++) {
    const t = angle - half + (2 * half * i) / steps;
    pts.push(x + len * Math.cos(t), y + len * Math.sin(t));
  }
  return pts;
}

// Hides the radius circle and resize handle; a target gets a crosshair, a source its cone icon turned to the target.
export function peelAmbientLight(light) {
  try {
    const g = gridSize();
    const r = g * 0.3;
    const doc = light.document;
    let draw, beamGrab = null, spin = 0;
    if (isTarget(doc)) {
      draw = (m, cx, cy) => {
        m.lineStyle(Math.max(2, r / 8), 0x00d0ff, 1).drawCircle(cx, cy, r * 0.7)
          .moveTo(cx - r * 1.3, cy).lineTo(cx - r * 0.35, cy).moveTo(cx + r * 0.35, cy).lineTo(cx + r * 1.3, cy)
          .moveTo(cx, cy - r * 1.3).lineTo(cx, cy - r * 0.35).moveTo(cx, cy + r * 0.35).lineTo(cx, cy + r * 1.3);
      };
    } else {
      const t0 = targetPosition(spotFlags(doc).targetId), sw = spotFlags(doc).sweep;
      const t = t0 && sw ? swept(doc, t0, sw) : t0;
      const dx = t ? t.x - doc.x : 0, dy = t ? t.y - doc.y : 0, d = Math.hypot(dx, dy);
      // The whole cone grabs the light, with a little slack: the icon's cone is about 0.85 grid long and 0.7 wide at its end.
      if (d >= g * 0.05) beamGrab = beamPoints(doc.x, doc.y, Math.atan2(dy, dx), g * 1.05, Math.atan2(0.42, 0.85));
      // The cone is the light's icon; the marker draws nothing and keeps the grab.
      draw = () => {};
      // Unturned, the icon's cone points down.
      spin = d >= g * 0.05 ? Math.atan2(dy, dx) - Math.PI / 2 : 0;
    }
    // The whole marker grabs the light; follow.js moves a linked target's document locally, so the marker sits on the target.
    const grab = isTarget(doc) ? r * 1.3 : beamGrab ? { radius: g * 0.3, polygon: beamGrab } : g * 0.3;
    peelLight(light, draw, { grab });
    if (isTarget(doc)) removeIcon(light);
    else placeIcon(light, "spot", { rotation: spin });
  } catch (err) {
    errorOnce("spot.controls", `spot | failed to tidy a spotlight's light controls`, err);
  }
}
