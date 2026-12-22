import { errorOnce } from "../../core/report.js";
import { MASK_PATCH } from "../../core/soft-shadows/mask-meshes.js";
import { registerPatch, ensurePatched, layerShaders } from "../../host/render/shader-patch.js";
import { isGlobalLight, lightSources } from "../../host/scene/lights.js";
import { lightBlend, brightnessScale, applyFilterLevel, luminosityOf } from "../../host/render/brightness.js";
import { makeCompanion, placeCompanion } from "../../host/render/companion.js";
import { lightConfig } from "./config.js";
import { KEY, lightState } from "./state.js";

const MASK_UNIFORMS = () => ({ penumbraMask: PIXI.Texture.WHITE, penumbraEnabled: 0, penumbraRect: new Float32Array([0, 0, 1, 1]), penumbraAdd: 0, penumbraExpo: 0, penumbraLevelCut: 0, penumbraTintCut: 0 });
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
  applyBrightness(source, shaders);
}

// Scales a light's illumination (penumbraLevelCut) and coloration tint (penumbraTintCut) by its Brightness.
// The global light keeps Foundry's brightness; an illumination shader without the hook takes the tint.
export function applyBrightness(source, shaders) {
  const global = !source || isGlobalLight(source);
  const k = global ? 1 : brightnessScale(luminosityOf(source));
  for (const [id, layer] of Object.entries(source?.layers ?? {})) {
    const sh = layer?.shader ?? layer?.mesh?.shader;
    const u = sh?.uniforms;
    if (!u || !("penumbraLevelCut" in u) || (shaders && !shaders.includes(sh))) continue;
    const mixes = id === "illumination" && String(sh.program?.fragmentSrc ?? "").includes("penumbraMix(");
    u.penumbraLevelCut = mixes ? 1 - k : 0;
    u.penumbraTintCut = id === "coloration" || (id === "illumination" && !mixes) ? 1 - k : 0;
  }
  // A gobo in the background layer takes the same Brightness.
  if (!global) applyFilterLevel(source, shaders);
}

// Each light whose illumination shader took the hook gets a companion drawn just before it, so lights add up.
// Foundry empties and refills the illumination layer on each lighting refresh, so companions are placed again then.
export function syncCompanions() {
  const box = canvas?.effects?.illumination?.lights;
  if (!box?.children) return;
  const on = lightBlend() > 0;
  for (const c of [...box.children]) if (c?._pnCompanion && c._pnLight && (!on || c.target?.parent !== box || c.target?.destroyed)) box.removeChild(c);
  if (!on) return;
  for (const src of lightSources()) {
    if (!src || isGlobalLight(src)) continue;
    const mesh = src.layers?.illumination?.mesh;
    if (!mesh || mesh.parent !== box || !String(mesh.shader?.program?.fragmentSrc ?? "").includes("penumbraMix(")) continue;
    const st = lightState(src);
    if (st.companion?.target !== mesh || st.companion.destroyed) { st.companion = makeCompanion(mesh, "penumbraAdd"); st.companion._pnLight = true; }
    placeCompanion(st.companion);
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
