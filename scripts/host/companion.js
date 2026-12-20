import { lightBlend } from "./brightness.js";

/*
 * Lights adding up (0.49). Core draws every light into the illumination layer brightest-wins (MAX). A light's
 * companion is drawn just before it: the light again, giving only its share above the darkness (× how much lights
 * add up, uniform `uniform`), blended dst + src × (1 − dst), so it adds what fits over what's there. The light
 * itself then draws as core does (MAX). A light alone looks as in core; over another, out = max(s, t + k·s·(1 − t))
 * (as shares of the room above the darkness): 0 core, 1 eased (two half lights: three quarters). Never darker.
 */
/**
 * Penumbra's own blend mode numbers, in one place (0.50.29: two features once picked the same number, and one
 * drew with the other's blend). exposureAdd uses the next number too.
 */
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

/** A companion for a light's mesh (drawn through the mesh's own draw, with its uniform and blend swapped meanwhile). */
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

/** Put a companion just before its target in the target's container (same sort keys); out if `on` is false. */
export function placeCompanion(c, on = true) {
  const t = c?.target, box = t?.parent;
  if (!on || !box || t.destroyed) { c?.parent?.removeChild(c); return; }
  for (const k of ["zIndex", "sort", "elevation", "sortLayer"]) if (k in t && c[k] !== t[k]) c[k] = t[k];
  const i = box.children.indexOf(t);
  if (box.children[i - 1] === c) return;
  if (c.parent) c.parent.removeChild(c);
  box.addChildAt(c, box.children.indexOf(t));
}
