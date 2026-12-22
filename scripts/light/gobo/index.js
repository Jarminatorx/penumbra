/**
 * Gobos: an image the light shines through (a stained-glass window, a window's
 * panes, leaves), multiplied into the light where it lands.
 *
 * flags.penumbra.gobo = {
 *   image: "none" | "stained" | "window" | "leaves" | "dots" | "grid" | "custom",
 *   path:  a custom image (any web image Foundry can load; downsized to GOBO_MAX),
 *   scaleX, scaleY: Scale (0.50.26, kit rows.placement): a spotlight's image × its pool (1 fills it); other lights'
 *          grid squares one copy covers (6 by default). Negative flips it. Blank: the old Size (`zoom` for a
 *          spotlight, `scale` for the others), read in their place, so older lights and presets look the same.
 *   fit:   "stretch" (the image stretched to its frame) | "fit" (its own shape, inside the frame) | "cover" (its own
 *          shape, covering the frame): only a custom image that isn't square looks different,
 *   tile:  "off" | "repeat" | "mirror" (kit fx.js; directional and Omni always tile: their Off reads as Repeat),
 *   blur:  0–1, out of focus: a box blur baked into the image (up to 30% of its width), not taps per pixel,
 *   gain:  Brightness of the image (0–4: past 1 it washes towards white, all white at 4),
 *   strength: 0–1, how much of the gobo applies at all (0 none, whatever the Brightness; 1 the image as it is),
 *   projection: point lights: "omni" (the image round the light, `copies` times; was "around") |
 *               "flat" (an overhead lamp through a grille: the image `scale` squares wide, repeating, centred on it),
 *   copies: round the light (Omni),
 *   spin:  degrees per second (turns the image: round the light, or the frame round its middle),
 *   drift: grid squares per second the image slides along itself (driftAngle: towards, degrees; Omni: outwards),
 * }
 * The light's Saturation and Contrast (Advanced Options) are baked into the image too.
 *
 * - Directional light: the image repeats over the scene, its copies `scale`
 *   squares wide, stretched along the light's direction as the light gets
 *   lower (a window's pattern lengthens with a low light), turning round the
 *   light's arrow. The light only reaches the floor through openings, so each
 *   patch of light shows it.
 * - Spotlight: one image across the pool (a slide in a projector), turned and
 *   stretched with the beam; outside the image, dark.
 * - Point light: Omni (round it, `copies` times, stretched towards the edge as
 *   light thrown from its height; its mean colour right at the bulb) or flat
 *   (repeating, centred on it). Its shaders get the gobo here
 *   (installPointGobos), as Spot and Directional do in their own classes.
 * - Spin and drift: every client moves the image from its own clock (no
 *   updates while it moves), one uniform write per moving light per frame.
 *   Drift needs a repeating image (a single slide stays put).
 * - Built-ins are drawn at start-up in a canvas (seamless, the same on every
 *   client): no image files to ship or load. Each light gets a prepared copy
 *   (blurred, saturation, contrast), made once on the CPU and shared by every
 *   light with the same settings: one texture read per pixel in the shader.
 *
 * Shader side: glsl.js (the gobo patch). config.js reads the settings, textures.js prepares the image,
 * values.js picks the texture and the map, motion.js moves it. The image and frame maths are
 * core/gobo/image.js and core/gobo/frame.js.
 */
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

/**
 * Point lights' shaders get the gobo (off unless the light has one: one
 * uniform test per pixel), and their uniforms from pointGoboValues. Spot and
 * Directional set their own (their classes inject it already). Also starts
 * the spin / drift work in every frame.
 */
function installPointGobos(host) {
  const P = "foundry.canvas.sources.PointLightSource.prototype";
  const NO_POINT_GOBO = "a point light shows no gobo";
  host.wrap(`${P}._configureShaders`, function (wrapped, ...args) {
    const shaders = wrapped(...args);
    for (const k of Object.keys(shaders ?? {})) shaders[k] = patchedShader(shaders[k], ["gobo"]);
    return shaders;
  }, NO_POINT_GOBO);
  // v14 creates layer shaders when it draws the meshes: make sure each can take a gobo.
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
    // Every type of light (spotlights and directional lights call this first): the background layer's gobo by Brightness.
    try { if (shader?.uniforms && "pnGoboCut" in shader.uniforms) applyFilterLevel(this, [shader]); }
    catch (err) { errorOnce("gobo.level", `gobo | level`, err); }
    return out;
  }, NO_POINT_GOBO);
  // Flag changes don't re-initialize a light on their own: its gobo uniforms are written again (no rebuild).
  host.onLightEvent("updateAmbientLight", "gobo.settings", (doc, changes) => {
    if (flagChanged(changes, FLAGS.gobo)) refreshGobo(doc);
  });
  host.onTearDown("gobo", () => { forgetMotion(); releaseImages(); });
  host.everyFrame("update", "gobo.animate", animate).start();
}

export const feature = defineFeature({ id: "gobo", init: installPointGobos });

/**
 * A light's gobo changed (its sheet, a flag): write its shaders' uniforms again
 * through Foundry's own uniform update (which every type of light hooks), with
 * no rebuild of the light. Rebuilding on every slider step (shape, masks, Bounce
 * planning) made the image flicker before it settled. Falls back to a rebuild
 * if the light has no shaders yet.
 */
export function refreshGobo(doc) {
  const light = doc?.object, src = light?.lightSource;
  const shaders = layerShaders(src);
  if (!src || !shaders.length || typeof src._updateCommonUniforms !== "function") { light?.initializeLightSource?.(); return; }
  try { for (const sh of shaders) src._updateCommonUniforms(sh); }
  catch (err) { errorOnce("gobo.refresh", `gobo | refresh`, err); light.initializeLightSource?.(); }
}
