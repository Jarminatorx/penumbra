import { FLAGS } from "../../core/flag-schema.js";
import { errorOnce } from "../../core/report.js";
import { applyFilterLevel } from "../../host/render/brightness.js";
import { defineFeature } from "../../host/lifecycle/feature.js";
import { flagChanged } from "../../host/scene/flags.js";
import { typeInForce } from "../../host/scene/lights.js";
import { ensurePatched, layerShaders, patchedShader } from "../../host/render/shader-patch.js";
import { setGoboUniforms } from "./shader.js";
import { animate, forgetMotion } from "./motion.js";
import { releaseImages } from "./textures.js";
import { pointGoboValues } from "./values.js";

const isPointLight = src => {
  const doc = src?.object?.document;
  return doc?.documentName === "AmbientLight" && typeInForce(doc) === "point";
};

// Point lights' shaders get the gobo here; Spot and Directional patch their own in their classes.
// Also starts the per-frame spin and drift work.
function installPointGobos(host) {
  const P = "foundry.canvas.sources.PointLightSource.prototype";
  const NO_POINT_GOBO = "a point light shows no gobo";
  host.wrap(`${P}._configureShaders`, function (wrapped, ...args) {
    const shaders = wrapped(...args);
    for (const k of Object.keys(shaders ?? {})) shaders[k] = patchedShader(shaders[k], ["gobo"]);
    return shaders;
  }, NO_POINT_GOBO);
  // v14 creates layer shaders as it draws the meshes, so each is patched here to take a gobo.
  host.wrap(`${P}._drawMesh`, function (wrapped, layerId, ...args) {
    const mesh = wrapped(layerId, ...args);
    try {
      ensurePatched(this, layerId, mesh, ["gobo"]);
      if (isPointLight(this) && mesh?.shader?.uniforms) setGoboUniforms(mesh.shader.uniforms, pointGoboValues(this.object.document, this));
    } catch (err) { errorOnce("gobo.mesh", `gobo | point light mesh`, err); }
    return mesh;
  }, NO_POINT_GOBO);
  host.wrap(`${P}._updateCommonUniforms`, function (wrapped, shader, ...args) {
    const out = wrapped(shader, ...args);
    try { if (isPointLight(this) && shader?.uniforms && "pnGoboOn" in shader.uniforms) setGoboUniforms(shader.uniforms, pointGoboValues(this.object.document, this)); }
    catch (err) { errorOnce("gobo.uniforms", `gobo | point light uniforms`, err); }
    // Spotlights and directional lights call this too: the background layer's gobo follows Brightness.
    try { if (shader?.uniforms && "pnGoboCut" in shader.uniforms) applyFilterLevel(this, [shader]); }
    catch (err) { errorOnce("gobo.level", `gobo | level`, err); }
    return out;
  }, NO_POINT_GOBO);
  // A flag change alone skips the light's re-initialization, so its gobo uniforms are written again here.
  host.onLightEvent("updateAmbientLight", "gobo.settings", (doc, changes) => {
    if (flagChanged(changes, FLAGS.gobo)) refreshGobo(doc);
  });
  host.onTearDown("gobo", () => { forgetMotion(); releaseImages(); });
  host.everyFrame("update", "gobo.animate", animate).start();
}

export const feature = defineFeature({ id: "gobo", init: installPointGobos });

// Goes through Foundry's uniform update: a rebuild on every slider step makes the image flicker. A light with no shaders is rebuilt.
export function refreshGobo(doc) {
  const light = doc?.object, src = light?.lightSource;
  const shaders = layerShaders(src);
  if (!src || !shaders.length || typeof src._updateCommonUniforms !== "function") { light?.initializeLightSource?.(); return; }
  try { for (const sh of shaders) src._updateCommonUniforms(sh); }
  catch (err) { errorOnce("gobo.refresh", `gobo | refresh`, err); light.initializeLightSource?.(); }
}
