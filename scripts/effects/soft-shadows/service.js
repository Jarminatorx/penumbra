import { errorOnce } from "../../core/report.js";
import { pxPerUnit, gridSize } from "../../host/scene/canvas.js";
import { lightHeights } from "../../host/walls/heights.js";
import { sourceRadius } from "../../host/scene/lights.js";
import { shouldSoften, lightConfig, angularSize } from "./config.js";
import { litTest } from "./detection.js";
import { groundShade } from "./ground-shade.js";
import { onMaskDrawn } from "./mask.js";
import { KEY } from "./state.js";

export const MASK_SERVICE = {
  // For Directional: an unsoftened light counts its door panels with heights itself.
  isSoft(source) {
    try { return shouldSoften(source); }
    catch (err) { errorOnce("soft.isSoft", "Soft Shadows couldn't say whether a light is softened; Directional counts its door panels itself", err); return false; }
  },
  // { px } is a radius, { deg } an angular radius. Null for hard shadows. Gobos take the bulb as set; still: false adds Breathe, as the mask draws it.
  bulbOf(source, { still = true } = {}) {
    try {
      if (!source?.data || !shouldSoften(source)) return null;
      const cfg = lightConfig(source, { still });
      if (angularSize(source)) return { deg: cfg.size };
      // h is the bulb's height above its floor in px, for a gobo's softening with distance.
      const hz = lightHeights(source);
      const h = hz?.z != null ? (hz.z - hz.floor) * pxPerUnit() : null;
      return { px: Math.min(cfg.size * gridSize(), 0.95 * sourceRadius(source)), h: h > 0 ? h : null };
    } catch (err) { errorOnce("soft.bulbOf", "Soft Shadows couldn't give a light's bulb; its gobo stays sharp", err); return null; }
  },
  // For Bounce: a light's Shadow Tint, the sheet's live preview first; "" for none.
  shadowTintOf(source) {
    try { return lightConfig(source).tint ?? ""; }
    catch (err) { errorOnce("soft.shadowTintOf", "Soft Shadows couldn't give a light's Shadow Tint; Bounce uses none", err); return ""; }
  },
  tintIsDim(source) {
    try { return lightConfig(source).tintDim; }
    catch (err) { errorOnce("soft.tintIsDim", "Soft Shadows couldn't say whether a Shadow Tint is dim light; it reveals no token", err); return false; }
  },
  litTest: source => litTest(source),
  groundShade(source) {
    try { return groundShade(source); }
    catch (err) { errorOnce("soft.groundShade", "Soft Shadows couldn't say what hills shade; Bounce counts the ground there as lit", err); return null; }
  },
  // For Volumetrics: uvRect is the rect the mask was last drawn at.
  maskOf(source) {
    try {
      const st = source?.[KEY];
      if (!st?.on || !st.rt || st.rt.destroyed) return null;
      const r = sourceRadius(source), [u, v, w, h] = st.uvRect ?? [0, 0, 1, 1];
      return { texture: st.rt, rect: [source.data.x - r + u * 2 * r, source.data.y - r + v * 2 * r, w * 2 * r, h * 2 * r], darkness: lightConfig(source).darkness };
    } catch (err) { errorOnce("soft.maskOf", "Soft Shadows couldn't give a light's mask; its air keeps a hard edge", err); return null; }
  },
  // A throwing listener from outside must leave the next mask's draw alone.
  onMaskDrawn(listener) {
    if (typeof listener !== "function") throw new Error("Soft Shadows | onMaskDrawn needs a function");
    return onMaskDrawn(source => {
      try { listener(source); }
      catch (err) { errorOnce("soft.onMaskDrawn", "a listener for a drawn mask failed; the mask itself was drawn", err); }
    });
  }
};
