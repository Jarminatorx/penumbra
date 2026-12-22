import { lightBlend } from "./brightness.js";
import { keepBefore, copySortKeys } from "./gpu.js";

// Penumbra's blend mode ids live here so that each feature gets its own; exposureAdd also takes the next id.
export const BLEND_IDS = Object.freeze({ companion: 7181, exposureAdd: 7182 });

const COMPANION_BLEND = BLEND_IDS.companion;

function companionBlendMode(renderer) {
  const modes = renderer.state.blendModes;
  if (!modes[COMPANION_BLEND] || modes[COMPANION_BLEND]._pn !== "companion") {
    const gl = renderer.gl;
    modes[COMPANION_BLEND] = Object.assign([gl.ONE_MINUS_DST_COLOR, gl.ONE, gl.ZERO, gl.ONE], { _pn: "companion" });
    const pm = globalThis.PIXI?.utils?.premultiplyBlendMode;
    if (pm) { pm[0][COMPANION_BLEND] = COMPANION_BLEND; pm[1][COMPANION_BLEND] = COMPANION_BLEND; }
  }
  return COMPANION_BLEND;
}

let Companion = null;

// Core draws lights brightest-wins; a companion drawn just before each light adds its share with dst + src × (1 − dst).
// A light alone looks as in core, and an overlap only gets brighter.
export function makeCompanion(target, uniform) {
  Companion ??= class extends (globalThis.PIXI?.Container ?? class {}) {
    render(renderer) {
      const t = this.target, k = lightBlend(), u = t?.shader?.uniforms;
      if (!(k > 0) || !t || t.destroyed || !t.visible || !t.renderable || !(t.worldAlpha > 0) || !u || !(this.uniform in u)) return;
      const was = u[this.uniform], blend = t.blendMode;
      renderer.batch.flush();
      try { u[this.uniform] = k; t.blendMode = companionBlendMode(renderer); t._render(renderer); renderer.batch.flush(); }
      finally { u[this.uniform] = was; t.blendMode = blend; }
    }
  };
  const c = new Companion();
  c.target = target; c.uniform = uniform; c.eventMode = "none"; c._pnCompanion = true;
  return c;
}

// Just before its target in the target's container, with the same sort keys; removed when `on` is false.
export function placeCompanion(c, on = true) {
  const t = c?.target, box = t?.parent;
  if (!on || !box || t.destroyed) { c?.parent?.removeChild(c); return; }
  copySortKeys(c, t);
  keepBefore(box, c, t);
}
