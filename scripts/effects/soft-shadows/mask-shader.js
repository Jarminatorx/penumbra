import { errorOnce } from "../../core/report.js";
import { MASK_PATCH } from "../../core/soft-shadows/mask-meshes.js";
import { registerPatch, ensurePatched, layerShaders } from "../../host/render/shader-patch.js";
import { lightConfig } from "./config.js";
import { KEY, lightState } from "./state.js";

const MASK_UNIFORMS = () => ({ penumbraMask: PIXI.Texture.WHITE, penumbraEnabled: 0, penumbraRect: new Float32Array([0, 0, 1, 1]) });
registerPatch({ ...MASK_PATCH, uniforms: MASK_UNIFORMS });

// Points patched shaders at the source's mask, or switches them off.
export function applyMaskUniforms(source, shaders = layerShaders(source)) {
  const st = source?.[KEY];
  const on = !!(st?.on && st.rt && !st.rt.destroyed);
  for (const sh of shaders) {
    const u = sh?.uniforms;
    if (!u || !("penumbraEnabled" in u)) continue;
    // penumbraEnabled carries the shadow darkness too: 2 - darkness, where 1 is fully dark.
    u.penumbraEnabled = on ? 2 - lightConfig(source).darkness : 0;
    u.penumbraMask = on ? st.rt : PIXI.Texture.WHITE;
    u.penumbraRect = on && st.uvRect ? st.uvRect : new Float32Array([0, 0, 1, 1]);
  }
}

// Returns "patched/layers" for the log.
export function setEnabled(source, on) {
  const st = lightState(source);
  st.on = on;
  const shaders = layerShaders(source);
  applyMaskUniforms(source, shaders);
  const patched = shaders.filter(sh => "penumbraEnabled" in sh.uniforms).length;
  if (on && shaders.length && patched < shaders.length) {
    errorOnce("soft.shaders", `${patched} of light ${source.sourceId}'s ${shaders.length} layer shaders read its shadow mask; the rest draw hard shadows`, new Error("layer shaders left unpatched"));
  }
  return `${patched}/${shaders.length}`;
}

// Swaps a mask-unaware shader for the mask variant of its class, then sets the mask.
export function ensureMaskShader(source, layerId, mesh) {
  if (!mesh?.shader?.uniforms) return;
  ensurePatched(source, layerId, mesh, ["mask"]);
  applyMaskUniforms(source, [mesh.shader]);
}
