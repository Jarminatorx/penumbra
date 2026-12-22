import { errorOnce } from "../../../core/report.js";
import { gridSize } from "../../../host/scene/canvas.js";
import { peelLight, placeIcon, removeIcon } from "../../marker/control-icon.js";
import { swept, targetPosition } from "./aim.js";
import { isTarget, spotFlags } from "./flags.js";

/**
 * Spotlight parts don't use the light's radius: hide its field (the radius
 * circle) and the resize handle (light/marker/control-icon.js). Targets get a crosshair; a
 * source gets a triangle in its tint, its tip at the light and its wide side
 * towards the target (a disc when the target is straight below it).
 */
/** A pie slice: tip at (x, y), pointing at `angle`, `len` long, ±`half` radians, its far side an arc. */
export function beamPoints(x, y, angle, len, half, steps = 12) {
  const pts = [x, y];
  for (let i = 0; i <= steps; i++) {
    const t = angle - half + (2 * half * i) / steps;
    pts.push(x + len * Math.cos(t), y + len * Math.sin(t));
  }
  return pts;
}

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
      // The whole cone grabs the light (world coordinates), with a little slack: the icon's cone (1.7 squares across,
      // 0.39) is about 0.85 grid long from its tip and 0.7 wide at its end.
      if (d >= g * 0.05) beamGrab = beamPoints(doc.x, doc.y, Math.atan2(dy, dx), g * 1.05, Math.atan2(0.42, 0.85));
      // The cone is the light's icon (0.38); the marker itself draws nothing (it keeps the grab).
      draw = () => {};
      // Unturned, the icon's cone points down; turned to the target (straight below it: pointing down).
      spin = d >= g * 0.05 ? Math.atan2(dy, dx) - Math.PI / 2 : 0;
    }
    // The whole marker grabs the light, not just its centre dot. (A linked target moves its document locally
    // while its token moves, follow.js, so the marker is simply where the target is.)
    const grab = isTarget(doc) ? r * 1.3 : beamGrab ? { radius: g * 0.3, polygon: beamGrab } : g * 0.3;
    peelLight(light, draw, { grab });
    if (isTarget(doc)) removeIcon(light);
    else placeIcon(light, "spot", { rotation: spin });
  } catch (err) {
    errorOnce("spot.controls", `spot | failed to tidy a spotlight's light controls`, err);
  }
}
