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

/** Point patched shaders at the source's mask, or switch them off. */
export function applyMaskUniforms(source, shaders = layerShaders(source)) {
  const st = source?.[KEY];
  const on = !!(st?.on && st.rt && !st.rt.destroyed);
  for (const sh of shaders) {
    const u = sh?.uniforms;
    if (!u || !("penumbraEnabled" in u)) continue;
    // Encodes the shadow darkness too (see MASK_PATCH): 2 - darkness, 1 = fully dark.
    u.penumbraEnabled = on ? 2 - lightConfig(source).darkness : 0;
    u.penumbraMask = on ? st.rt : PIXI.Texture.WHITE;
    u.penumbraRect = on && st.uvRect ? st.uvRect : new Float32Array([0, 0, 1, 1]);
  }
  applyBrightness(source, shaders);
}

/**
 * A light's Brightness on its curve (0.50, general.brightnessAt): its illumination's part above the darkness
 * (penumbraLevelCut, in penumbraMix) and its coloration's tint (penumbraTintCut) × brightnessScale(its Brightness). The
 * background layer (the map brightened past 0.5) is left as core. Never the global light. An illumination shader
 * without the hook gets the tint instead (brightest-wins keeps the darkness under it).
 */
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
  // A gobo in the background layer by the same Brightness (0.50.13; also on each uniform update, light/gobo/index.js).
  if (!global) applyFilterLevel(source, shaders);
}

/**
 * Lights adding up (0.49, general.lightBlend): each light whose illumination shader took the hook (penumbraMix)
 * gets a companion drawn just before it in the illumination layer (host/render/companion.js makeCompanion). Never the global light
 * (the scene's daylight itself). Foundry empties and refills the layer on each lighting refresh: placed again then.
 */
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

/** Switch the mask on or off for a source. Returns "patched/layers" (for the log). */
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

/**
 * After Foundry draws a layer mesh: if its shader isn't mask-aware, swap in the
 * mask variant of the same class (copying uniform values), then set the mask.
 */
export function ensureMaskShader(source, layerId, mesh) {
  if (!mesh?.shader?.uniforms) return;
  ensurePatched(source, layerId, mesh, ["mask"]);
  applyMaskUniforms(source, [mesh.shader]);
}
