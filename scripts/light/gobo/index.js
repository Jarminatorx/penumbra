import { FLAGS } from "../../core/flag-schema.js";
import { errorOnce } from "../../core/report.js";
import { applyFilterLevel } from "../../host/render/brightness.js";
import { compileAhead } from "../../host/render/compile-ahead.js";
import { defineFeature } from "../../host/lifecycle/feature.js";
import { flagChanged } from "../../host/scene/flags.js";
import { typeInForce } from "../../host/scene/lights.js";
import { ensurePatched, layerShaders, patchedShader } from "../../host/render/shader-patch.js";
import { goboConfig } from "./config.js";
import { setGoboUniforms } from "./shader.js";
import { animate, forgetMotion } from "./motion.js";
import { releaseImages } from "./textures.js";
import { pointGoboValues } from "./values.js";

const lightDocOf = src => {
  const doc = src?.object?.document;
  return doc?.documentName === "AmbientLight" ? doc : null;
};
const isPointLight = src => { const doc = lightDocOf(src); return Boolean(doc) && typeInForce(doc) === "point"; };

// The gobo's code takes ten times as long to compile as the rest of a light's shader, so only a light with a gobo carries it.
// A light whose gobo is taken off keeps the code, switched off, until its shaders are next built.
const showsGobo = src => { const doc = lightDocOf(src); return Boolean(doc && goboConfig(doc)); };

function giveGobo(source, layerId, mesh) {
  if (!ensurePatched(source, layerId, mesh, ["gobo"])) return;
  applyFilterLevel(source, [mesh.shader]);
}

// Compiles in the background what a light's shaders become with a gobo, before one is chosen.
function prepareGobo(light) {
  const programs = layerShaders(light?.lightSource).map(shader => patchedShader(shader.constructor, ["gobo"]).create().program);
  compileAhead(programs);
}

// Every type of light gets the gobo's code here; Spot and Directional write its values from their classes.
// Also starts the per-frame spin and drift work.
function installGobos(host) {
  const P = "foundry.canvas.sources.PointLightSource.prototype";
  const NO_GOBO = "a light shows no gobo";
  host.wrap(`${P}._configureShaders`, function (wrapped, ...args) {
    const shaders = wrapped(...args);
    if (showsGobo(this)) for (const k of Object.keys(shaders ?? {})) shaders[k] = patchedShader(shaders[k], ["gobo"]);
    return shaders;
  }, NO_GOBO);
  // v14 creates layer shaders as it draws the meshes, so each is patched here to take a gobo.
  host.wrap(`${P}._drawMesh`, function (wrapped, layerId, ...args) {
    const mesh = wrapped(layerId, ...args);
    try {
      if (showsGobo(this)) giveGobo(this, layerId, mesh);
      if (isPointLight(this) && mesh?.shader?.uniforms && "pnGoboOn" in mesh.shader.uniforms) setGoboUniforms(mesh.shader.uniforms, pointGoboValues(this.object.document, this));
    } catch (err) { errorOnce("gobo.mesh", `gobo | light mesh`, err); }
    return mesh;
  }, NO_GOBO);
  host.wrap(`${P}._updateCommonUniforms`, function (wrapped, shader, ...args) {
    const out = wrapped(shader, ...args);
    try { if (isPointLight(this) && shader?.uniforms && "pnGoboOn" in shader.uniforms) setGoboUniforms(shader.uniforms, pointGoboValues(this.object.document, this)); }
    catch (err) { errorOnce("gobo.uniforms", `gobo | point light uniforms`, err); }
    // Spotlights and directional lights call this too: the background layer's gobo follows Brightness.
    try { if (shader?.uniforms && "pnGoboCut" in shader.uniforms) applyFilterLevel(this, [shader]); }
    catch (err) { errorOnce("gobo.level", `gobo | level`, err); }
    return out;
  }, NO_GOBO);
  // A flag change alone skips the light's re-initialization, so its gobo uniforms are written again here.
  host.onLightEvent("updateAmbientLight", "gobo.settings", (doc, changes) => {
    // Its blur follows the bulb, a setting of the light's shadows.
    if (flagChanged(changes, FLAGS.gobo) || flagChanged(changes, FLAGS.shadows)) refreshGobo(doc);
  });
  host.on("renderAmbientLightConfig", app => {
    try { prepareGobo(app.document?.object); }
    catch (err) { errorOnce("gobo.prepare", "a gobo's shaders couldn't be prepared; the first gobo may freeze the page for a moment", err); }
  });
  host.onTearDown("gobo", () => { forgetMotion(); releaseImages(); });
  host.everyFrame("update", "gobo.animate", animate).start();
}

export const feature = defineFeature({ id: "gobo", init: installGobos });

// Goes through Foundry's uniform update: a rebuild on every slider step makes the image flicker. A light with no shaders is rebuilt.
export function refreshGobo(doc) {
  const light = doc?.object, src = light?.lightSource;
  if (showsGobo(src)) for (const [layerId, layer] of Object.entries(src.layers ?? {})) giveGobo(src, layerId, layer.mesh);
  const shaders = layerShaders(src);
  if (!src || !shaders.length || typeof src._updateCommonUniforms !== "function") { light?.initializeLightSource?.(); return; }
  try { for (const sh of shaders) src._updateCommonUniforms(sh); }
  catch (err) { errorOnce("gobo.refresh", `gobo | refresh`, err); light.initializeLightSource?.(); }
}
