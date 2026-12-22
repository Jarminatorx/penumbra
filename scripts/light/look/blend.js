import { BLEND_PATCH } from "../../core/light-mix.js";
import { errorOnce } from "../../core/report.js";
import { defineFeature } from "../../host/lifecycle/feature.js";
import { lightBlend, brightnessScale, applyFilterLevel, luminosityOf } from "../../host/render/brightness.js";
import { makeCompanion, placeCompanion } from "../../host/render/companion.js";
import { registerPatch, patchedShader, ensurePatched } from "../../host/render/shader-patch.js";
import { isGlobalLight, lightSources } from "../../host/scene/lights.js";

registerPatch({ ...BLEND_PATCH, uniforms: () => ({ penumbraAdd: 0, penumbraExpo: 0, penumbraLevelCut: 0, penumbraTintCut: 0 }) });

const companions = new WeakMap();

// Scales a light's illumination (penumbraLevelCut) and coloration tint (penumbraTintCut) by its Brightness.
// The global light keeps Foundry's brightness; an illumination shader without the hook takes the tint.
function applyBrightness(source, shaders) {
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
function syncCompanions() {
  const box = canvas?.effects?.illumination?.lights;
  if (!box?.children) return;
  const on = lightBlend() > 0;
  for (const c of [...box.children]) if (c?._pnCompanion && c._pnLight && (!on || c.target?.parent !== box || c.target?.destroyed)) box.removeChild(c);
  if (!on) return;
  for (const src of lightSources()) {
    if (!src || isGlobalLight(src)) continue;
    const mesh = src.layers?.illumination?.mesh;
    if (!mesh || mesh.parent !== box || !String(mesh.shader?.program?.fragmentSrc ?? "").includes("penumbraMix(")) continue;
    let companion = companions.get(src);
    if (companion?.target !== mesh || companion.destroyed) { companion = makeCompanion(mesh, "penumbraAdd"); companion._pnLight = true; companions.set(src, companion); }
    placeCompanion(companion);
  }
}

// The way lights combine changed: every light's uniforms and blend are set again.
function reblend() {
  syncCompanions();
  for (const src of lightSources()) {
    try { applyBrightness(src); }
    catch (err) { errorOnce("blend.reblend", "a light's brightness couldn't be blended again; it keeps the last blend", err); }
  }
  if (canvas?.ready) canvas.perception.update({ refreshLighting: true });
}

const BLEND_SETTINGS = ["general.lightBlend", "general.brightnessAt"];

const missing = "lights keep core's brightness and core's blend";

function init(host) {
  const P = "foundry.canvas.sources.PointLightSource.prototype";
  host.wrap(`${P}._configureShaders`, function (wrapped, ...args) {
    const shaders = wrapped(...args);
    for (const k of Object.keys(shaders ?? {})) shaders[k] = patchedShader(shaders[k], ["blend"]);
    return shaders;
  }, missing);
  // Foundry creates a layer's shader when it draws the mesh, after initialize.
  host.wrap(`${P}._drawMesh`, function (wrapped, layerId, ...args) {
    const mesh = wrapped(layerId, ...args);
    try {
      if (mesh?.shader?.uniforms) { ensurePatched(this, layerId, mesh, ["blend"]); applyBrightness(this, [mesh.shader]); }
    } catch (err) { errorOnce("blend.patchMesh", "a light's mesh couldn't take the blend; it draws as core's", err); }
    return mesh;
  }, missing);
  host.wrap(`${P}._updateCommonUniforms`, function (wrapped, shader, ...args) {
    const result = wrapped(shader, ...args);
    try { if (shader?.uniforms && "penumbraTintCut" in shader.uniforms) applyBrightness(this, [shader]); }
    catch (err) { errorOnce("blend.uniforms", "a light's brightness couldn't be set; it keeps the last one", err); }
    return result;
  }, missing);

  host.on("penumbraLightBlend", reblend);
  host.on("lightingRefresh", () => { try { syncCompanions(); } catch (err) { errorOnce("blend.companions", "lights couldn't be added up; they draw as core's", err); } });
  // key: the settings window changed an unsaved value; dropped: it closed and dropped those it held.
  host.on("penumbraSettingsPreview", (key, dropped) => { if ((key ? [key] : dropped).some(k => BLEND_SETTINGS.includes(k))) reblend(); });
}

export const feature = defineFeature({ id: "lightBlend", init });
