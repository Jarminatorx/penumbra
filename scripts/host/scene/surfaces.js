import { nextFrame } from "../frame/schedule.js";

const ringsOf = region => (region?.polygons ?? []).map(p => p.points).filter(points => points?.length >= 6);

// The surfaces that stop light, from Foundry's own list of what Define Surface regions make: { key, elevation, rings }.
// With a level, those that level includes.
export function lightSurfaces(level) {
  const found = canvas?.scene?.getSurfaces?.({ type: "light", ...(level ? { level } : {}) }) ?? [];
  const out = [];
  for (const { key, elevation, region } of found) {
    const rings = ringsOf(region);
    if (Number.isFinite(elevation) && rings.length) out.push({ key, elevation, rings });
  }
  return out;
}

const REGION_HOOKS = ["createRegion", "updateRegion", "deleteRegion", "createRegionBehavior", "updateRegionBehavior", "deleteRegionBehavior"];

const allSurfaces = () => JSON.stringify((canvas?.scene?.getSurfaces?.({ type: "light" }) ?? [])
  .map(({ key, elevation, region }) => [key, elevation, [...(region?.levels ?? [])], ringsOf(region)]));

// Calls the listener when the viewed scene's light surfaces changed. Regions also change for reasons of their own, such
// as an aura that moves with its token, so the surfaces are compared.
export function onLightSurfacesChanged(id, listener) {
  let known = null;
  Hooks.on("canvasReady", () => { known = allSurfaces(); });
  const compare = () => {
    const now = allSurfaces();
    if (now === known) return;
    known = now;
    listener();
  };
  // Foundry brings its list up to date after the hooks.
  for (const hook of REGION_HOOKS) Hooks.on(hook, () => nextFrame(id, compare));
}
