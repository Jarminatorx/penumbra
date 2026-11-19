/**
 * Elevated point lights (a cheap 3D): a point light is a sphere of light
 * round the bulb, and the floor only gets the part of it that reaches down.
 * A light h above its floor with radii R (dim) and Rb (bright) lights a disc
 * of √(R² − h²) on the floor, bright out to √(Rb² − h²): a 50 ft light hung
 * 150 ft up lights nothing, the same light 30 ft up a 40 ft disc.
 *
 * The cheat: no shader work. The light's data (AmbientLight#_getLightSourceData)
 * gets the floor radii instead of the sphere's, so everything downstream (its
 * shape, Foundry's falloff, animations, Soft Shadows, Bounce, Volumetrics,
 * what's in light for vision) follows, and an elevated light is cheaper, not
 * dearer. The falloff in between stays Foundry's (by floor distance), with
 * the light's Attenuation raised as it rises (ELEVATED_FALLOFF): the edges of
 * a high lamp's pool are dimmer.
 *
 * Point lights placed by the GM only: spotlights and directional lights have
 * their own 3D; token lights are carried at the token's own height (a torch
 * at hand), so they're left alone. Lights on the floor are unchanged; lights
 * below it work the same as above (walls run down forever).
 */
import { MODULE_ID, wrapPath, lightKind } from "./shared.js";
import { floorOf } from "./compat/enhanced-wall-height.js";

/** How far an elevated light's Attenuation moves towards 1 as it rises (its edges dimmer, loosely as a lamp's). */
export const ELEVATED_FALLOFF = 0.6;

/** A light's floor radii from its sphere radii and its height above the floor. */
export function floorRadii({ dim = 0, bright = 0 }, h) {
  if (!(h > 0)) return { dim, bright };
  const reach = r => (r > h ? Math.sqrt(r * r - h * h) : 0);
  return { dim: reach(dim), bright: reach(bright) };
}

/** A level's floor (Enhanced Wall Height's rule: its base elevation), null for no level. */
const bottomOf = l => (l ? floorOf(l) : null);

/**
 * The floor a light shines on: the floor of its listed levels (the lowest;
 * each by compat/enhanced-wall-height.js floorOf);
 * a light on every level, the scene's lowest level (the same answer whichever
 * level is in view); no levels, 0.
 */
export function floorElevation(doc) {
  const lowest = list => {
    let base = null;
    for (const l of list) { const b = bottomOf(l); if (b != null) base = base == null ? b : Math.min(base, b); }
    return base;
  };
  const ids = doc?.levels, levels = canvas?.scene?.levels;
  let base = null;
  if (ids && (ids.size ?? ids.length ?? 0) > 0) base = lowest([...ids].map(id => levels?.get?.(id)));
  if (base == null && levels) base = lowest(typeof levels.values === "function" ? [...levels.values()] : []);
  return base ?? 0;
}

/** Grid distance units → pixels. */
const pxPerUnit = () => (canvas?.dimensions?.size ?? 100) / (canvas?.dimensions?.distance || 5);

/** The data rewrite (exported for tests): `data` radii are in pixels, elevations in grid units. */
export function elevatedData(doc, data, floor = floorElevation(doc)) {
  if (!doc || !data || doc.config?.negative || lightKind(doc) !== "point") return data;
  const elev = Number(doc.elevation) || 0;
  // Below the floor too (walls run down forever): the floor gets what reaches up to it.
  const h = Math.abs(elev - floor) * pxPerUnit();
  if (!(h > 0)) return data;
  const r = floorRadii({ dim: Number(data.dim) || 0, bright: Number(data.bright) || 0 }, h);
  const out = { ...data, dim: r.dim, bright: Math.min(r.bright, r.dim) };
  // Its edges dimmer the higher it hangs (light reaching them comes in at a slant, from further away): its own
  // Attenuation (Advanced Options, now Light Grading) moved towards 1 by up to ELEVATED_FALLOFF of the way, as the
  // height nears the sphere's radius. On the floor, unchanged.
  const att = Number(data.attenuation);
  if (Number.isFinite(att) && Number(data.dim) > 0) {
    const s = ELEVATED_FALLOFF * Math.min(1, h / Number(data.dim));
    out.attenuation = att + (1 - att) * s;
  }
  // Out of the floor's reach: nothing to light.
  if (!(r.dim > 0)) out.disabled = true;
  return out;
}

let active = false;
export const isActive = () => active;

export function init() {
  const P = "foundry.canvas.placeables.AmbientLight.prototype";
  active = wrapPath(`${P}._getLightSourceData`, function (wrapped, ...args) {
    const data = wrapped(...args);
    try { return elevatedData(this.document, data); }
    catch (err) { console.error(`${MODULE_ID} | elevated lights | kept the light flat`, err); return data; }
  }, path => console.error(`${MODULE_ID} | elevated lights | can't patch ${path}: not found`));
}
