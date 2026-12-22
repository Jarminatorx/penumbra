import { errorOnce } from "../../../core/report.js";
import { gridSize } from "../../../host/scene/canvas.js";
import { describeLight, typeState } from "../../descriptor.js";
import { peelLight, placeIcon } from "../../marker/control-icon.js";
import { visualized } from "../../marker/visualize.js";
import { lightsWhere } from "../scaffold.js";
import { altitudeOf, altitudeText, currentRotation, isDirectional } from "./flags.js";
import { debugging } from "./setup.js";

export function directionalLights() {
  return lightsWhere(isDirectional);
}

// Hides the radius circle and resize handle and draws the arrow; with debug on, also the parallel shape's outline and its walls.
export function markLight(light) {
  try {
    const doc = light.document;
    const rotation = typeState(light, "directional")?.rotation ?? currentRotation(doc);
    const g = gridSize();
    // The whole arrow and altitude arc grab the light.
    peelLight(light, (m, cx, cy) => {
      // The altitude draws as an arc: half a circle at 90°.
      const alt = altitudeOf(doc);
      m.lineStyle(Math.max(2, g / 25), 0xffe600, 0.9).arc(cx, cy, g * 0.55, -Math.PI / 2, -Math.PI / 2 + (alt / 90) * Math.PI);
      const segs = debugging() || visualized.has(doc.id) ? (light.lightSource ? describeLight(light.lightSource).segments : null) : null;
      if (segs && light.lightSource?.shape?.points) {
        const w = Math.max(2, g / 20);
        m.lineStyle(w, 0xff8800, 1).drawPolygon(light.lightSource.shape.points.map((v, i) => v - (i % 2 ? doc.y - cy : doc.x - cx)));
        for (const s of segs) m.lineStyle(s.limited ? w : w * 1.5, 0x00d0ff, 1)
          .moveTo(s.ax - doc.x + cx, s.ay - doc.y + cy).lineTo(s.bx - doc.x + cx, s.by - doc.y + cy);
      }
    }, { grab: g * 0.6 });
    // Unturned, the icon's arrows point down: rotation 0, south.
    placeIcon(light, "directional", { rotation: rotation * Math.PI / 180 });
    // Core's tooltip shows the light's elevation; the altitude takes its place.
    if (light.tooltip && !light.tooltip.destroyed) light.tooltip.text = altitudeText(doc);
  } catch (err) {
    errorOnce("directional.arrow", `directional | failed to draw a directional light's arrow`, err);
  }
}

export function refreshAllMarks() {
  for (const light of directionalLights()) markLight(light);
}
