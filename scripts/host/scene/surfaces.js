import { later, nextFrame } from "../frame/schedule.js";

const ringsOf = region => (region?.polygons ?? []).map(p => p.points).filter(points => points?.length >= 6);

// Region id → the copy Foundry draws while that region is dragged or its sheet is open.
const previews = new Map();
// The copy goes a moment before the saved change arrives, and the old roof would flash in between.
const DROP_WAIT_MS = 150;

// Foundry's list holds saved regions only, so a surface of a region being edited takes its copy's shape and height.
function asEdited(surface) {
  const saved = surface.region, edited = previews.get(saved?.id)?.document;
  if (!edited) return surface;
  const side = surface.elevation === saved.elevation?.top ? "top" : "bottom";
  return { key: surface.key, elevation: edited.elevation?.[side], region: edited };
}

const foundrySurfaces = options => (canvas?.scene?.getSurfaces?.({ type: "light", ...options }) ?? []).map(asEdited);

// The surfaces that stop light, from Foundry's own list of what Define Surface regions make: { key, elevation, rings }.
// With a level, those that level includes.
export function lightSurfaces(level) {
  const out = [];
  for (const { key, elevation, region } of foundrySurfaces(level ? { level } : {})) {
    const rings = ringsOf(region);
    if (Number.isFinite(elevation) && rings.length) out.push({ key, elevation, rings });
  }
  return out;
}

const REGION_HOOKS = ["createRegion", "updateRegion", "deleteRegion", "createRegionBehavior", "updateRegionBehavior", "deleteRegionBehavior"];

const allSurfaces = () => JSON.stringify(foundrySurfaces()
  .map(({ key, elevation, region }) => [key, elevation, [...(region?.levels ?? [])], ringsOf(region)]));

// Calls the listener when the viewed scene's light surfaces changed, while a region is edited too. Regions also change for reasons of their own, such
// as an aura that moves with its token, so the surfaces are compared.
export function onLightSurfacesChanged(id, listener) {
  let known = null;
  Hooks.on("canvasReady", () => { previews.clear(); known = allSurfaces(); });
  const compare = () => {
    const now = allSurfaces();
    if (now === known) return;
    known = now;
    listener();
  };
  // Foundry brings its list up to date after the hooks.
  for (const hook of REGION_HOOKS) Hooks.on(hook, () => nextFrame(id, compare));
  Hooks.on("refreshRegion", region => {
    if (!region.isPreview) return;
    previews.set(region.document.id, region);
    nextFrame(id, compare);
  });
  Hooks.on("destroyRegion", region => {
    if (previews.get(region.document?.id) !== region) return;
    previews.delete(region.document.id);
    later(id, DROP_WAIT_MS, () => { if (canvas?.ready) compare(); });
  });
}
