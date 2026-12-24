import { MODULE_ID } from "../../core/ids.js";
import { errorOnce } from "../../core/report.js";
import { SHADE_FORMAT, SHADE_PATCH, glowGain } from "../../core/shade-patch.js";
import { defineFeature } from "../../host/lifecycle/feature.js";
import { filterLevel, lightAppears, luminosityOf } from "../../host/render/brightness.js";
import { ensurePatched, patchedShader, registerPatch } from "../../host/render/shader-patch.js";
import { isGlobalLight, lightSources, sourceRadius } from "../../host/scene/lights.js";

registerPatch({
  ...SHADE_PATCH,
  uniforms: () => ({
    pnShade: PIXI.Texture.WHITE, pnShadeRect: new Float32Array([0, 0, 1, 1]), pnShadeOn: 0, pnShadeGain: 1, pnShadeLevel: 1,
    pnShadeFloorOn: 0, pnShadeFloor: new Float32Array(3)
  })
});

let provider = null;

// For one module outside Penumbra that shades lights with a texture of its own (Wall Murals).
// shadeOf(source) answers null or { texture, rect, format, glow }: rect [x, y, w, h] in scene px, format SHADE_FORMAT, glow 1 by default.
// changed(source) says a light's answer is new; a light that moves or refreshes asks again by itself.
export function provideShade(id, shadeOf) {
  const refusal = refusalOf(id, shadeOf);
  if (refusal) throw new Error(`${MODULE_ID} | shade: ${refusal}`);
  const own = provider = { id, shadeOf };
  shadeAll();
  return {
    changed: source => { if (provider === own) shadeLight(source); },
    withdraw: () => { if (provider === own) { provider = null; shadeAll(); } }
  };
}

function refusalOf(id, shadeOf) {
  if (typeof id !== "string" || !id) return "a provider needs an id";
  if (typeof shadeOf !== "function") return `"${id}" gave no function`;
  return provider ? `"${id}" came second; "${provider.id}" shades the lights already` : null;
}

export function shadeOf(source) {
  if (!provider) return null;
  try {
    const shade = provider.shadeOf(source);
    if (shade && shade.format !== SHADE_FORMAT) throw new Error(`its format is "${shade.format}"; Penumbra reads "${SHADE_FORMAT}"`);
    return shade ?? null;
  } catch (err) {
    errorOnce(`shade.${provider.id}`, `${provider.id} couldn't give a light's shade; the light draws without it`, err);
    return null;
  }
}

function rectInLight(source, [x, y, w, h]) {
  const r = sourceRadius(source), side = 2 * r;
  return new Float32Array([(x - source.data.x + r) / side, (y - source.data.y + r) / side, w / side, h / side]);
}

function writeShade(source, layerId, shader) {
  const u = shader?.uniforms;
  if (!u || !("pnShadeOn" in u)) return;
  const shade = shadeOf(source);
  u.pnShadeOn = shade ? 1 : 0;
  u.pnShade = shade ? shade.texture : PIXI.Texture.WHITE;
  if (!shade) return;
  const luminosity = luminosityOf(source), background = layerId === "background";
  u.pnShadeRect = rectInLight(source, shade.rect);
  // The background layer draws the map itself, so the shade fades out there with the light's Brightness, and Glow leaves it alone.
  u.pnShadeLevel = background ? filterLevel(luminosity) : 1;
  u.pnShadeGain = background ? 1 : glowGain(lightAppears(luminosity), shade.glow ?? 1);
  u.pnShadeFloorOn = layerId === "illumination" ? 1 : 0;
  u.pnShadeFloor = new Float32Array(canvas.colors.background.rgb);
}

function shadeMesh(source, layerId, mesh) {
  if (provider) ensurePatched(source, layerId, mesh, ["shade"]);
  writeShade(source, layerId, mesh?.shader);
}

function shadeLight(source) {
  try { for (const [layerId, layer] of Object.entries(source.layers ?? {})) shadeMesh(source, layerId, layer.mesh); }
  catch (err) { errorOnce("shade.light", "a light couldn't take its new shade; it keeps the last one", err); }
}

function shadeAll() {
  for (const source of lightSources()) if (!isGlobalLight(source)) shadeLight(source);
}

const layerWith = (source, shader) => Object.keys(source.layers).find(id => source.layers[id].shader === shader || source.layers[id].mesh?.shader === shader);

const missing = "a mural casts no shadow in a light";

function init(host) {
  const P = "foundry.canvas.sources.PointLightSource.prototype";
  // Shaders take the patch only while a module provides shades.
  host.wrap(`${P}._configureShaders`, function (wrapped, ...args) {
    const shaders = wrapped(...args);
    if (provider) for (const k of Object.keys(shaders ?? {})) shaders[k] = patchedShader(shaders[k], ["shade"]);
    return shaders;
  }, missing);
  host.wrap(`${P}._drawMesh`, function (wrapped, layerId, ...args) {
    const mesh = wrapped(layerId, ...args);
    try { shadeMesh(this, layerId, mesh); }
    catch (err) { errorOnce("shade.mesh", "a light's mesh couldn't take its shade; it draws without it", err); }
    return mesh;
  }, missing);
  host.wrap(`${P}._updateCommonUniforms`, function (wrapped, shader, ...args) {
    const result = wrapped(shader, ...args);
    try { writeShade(this, layerWith(this, shader), shader); }
    catch (err) { errorOnce("shade.uniforms", "a light's shade couldn't be set; it keeps the last one", err); }
    return result;
  }, missing);
  // Glow and the background's share follow the Lighting Multiplier.
  host.on("penumbraLightBlend", shadeAll);
  host.on("penumbraSettingsPreview", (key, dropped) => { if ((key ? [key] : dropped).includes("general.brightnessAt")) shadeAll(); });
}

export const feature = defineFeature({ id: "shade", api: { provideShade }, init });
