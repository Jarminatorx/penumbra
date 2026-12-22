import { errorOnce } from "../../core/report.js";
import { pxPerUnit, gridSize } from "../../host/scene/canvas.js";
import { lightHeights } from "../../host/walls/heights.js";
import { sourceRadius } from "../../host/scene/lights.js";
import { shouldSoften, lightConfig, angularSize } from "./config.js";
import { litTest } from "./detection.js";
import { onMaskDrawn } from "./mask.js";
import { KEY } from "./state.js";

export const MASK_SERVICE = {
  // For Directional: is this light softened (else it counts door panels with heights itself)?
  isSoft(source) {
    try { return shouldSoften(source); }
    catch (err) { errorOnce("soft.isSoft", "Soft Shadows couldn't say whether a light is softened; Directional counts its door panels itself", err); return false; }
  },
  // For gobos: a softened light's bulb, as set (no Breathe): { px } (a radius) for lamps and spotlights,
  // { deg } (an angular radius) for directional lights. Null when its shadows aren't soft.
  bulbOf(source) {
    try {
      if (!source?.data || !shouldSoften(source)) return null;
      const cfg = lightConfig(source, { still: true });
      if (angularSize(source)) return { deg: cfg.size };
      // And its height above its floor (px; null without one), for how a gobo softens with distance.
      const hz = lightHeights(source);
      const h = hz?.z != null ? (hz.z - hz.floor) * pxPerUnit() : null;
      return { px: Math.min(cfg.size * gridSize(), 0.95 * sourceRadius(source)), h: h > 0 ? h : null };
    } catch (err) { errorOnce("soft.bulbOf", "Soft Shadows couldn't give a light's bulb; its gobo stays sharp", err); return null; }
  },
  // For Bounce: a light's Shadow Tint, the sheet's live preview first ("" none).
  shadowTintOf(source) {
    try { return lightConfig(source).tint ?? ""; }
    catch (err) { errorOnce("soft.shadowTintOf", "Soft Shadows couldn't give a light's Shadow Tint; Bounce uses none", err); return ""; }
  },
  litTest: source => litTest(source),
  // For Volumetrics: the mask where the light's own layers read it (uvRect: the rect it was last drawn at).
  maskOf(source) {
    try {
      const st = source?.[KEY];
      if (!st?.on || !st.rt || st.rt.destroyed) return null;
      const r = sourceRadius(source), [u, v, w, h] = st.uvRect ?? [0, 0, 1, 1];
      return { texture: st.rt, rect: [source.data.x - r + u * 2 * r, source.data.y - r + v * 2 * r, w * 2 * r, h * 2 * r], darkness: lightConfig(source).darkness };
    } catch (err) { errorOnce("soft.maskOf", "Soft Shadows couldn't give a light's mask; its air keeps a hard edge", err); return null; }
  },
  // A listener outside Soft Shadows that throws must leave the draw of the next mask alone.
  onMaskDrawn(listener) {
    if (typeof listener !== "function") throw new Error("Soft Shadows | onMaskDrawn needs a function");
    return onMaskDrawn(source => {
      try { listener(source); }
      catch (err) { errorOnce("soft.onMaskDrawn", "a listener for a drawn mask failed; the mask itself was drawn", err); }
    });
  }
};
