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
 * dearer. The falloff in between stays Foundry's (by floor distance), which
 * is close enough.
 *
 * Point lights placed by the GM only: spotlights and directional lights have
 * their own 3D; token lights are carried at the token's own height (a torch
 * at hand), so they're left alone. Lights on the floor (elevation at or below
 * their level's bottom) are unchanged.
 */
import { MODULE_ID, wrapPath, lightKind } from "./shared.js";

/** A light's floor radii from its sphere radii and its height above the floor. */
export function floorRadii({ dim = 0, bright = 0 }, h) {
  if (!(h > 0)) return { dim, bright };
  const reach = r => (r > h ? Math.sqrt(r * r - h * h) : 0);
  return { dim: reach(dim), bright: reach(bright) };
}

const bottomOf = l => {
  const v = Number(l?.elevation?.bottom ?? l?.bottom ?? (typeof l?.elevation === "number" ? l.elevation : NaN));
  return Number.isFinite(v) ? v : null;
};

/** The bottom of the level a light sits on: its listed levels (the lowest), else the level in view, else 0. */
export function floorElevation(doc) {
  let base = null;
  const ids = doc?.levels;
  if (ids && (ids.size ?? ids.length ?? 0) > 0) {
    for (const id of ids) {
      const b = bottomOf(canvas?.scene?.levels?.get?.(id));
      if (b != null) base = base == null ? b : Math.min(base, b);
    }
  }
  if (base == null) base = bottomOf(canvas?.level) ?? 0;
  return base;
}

/** Grid distance units → pixels. */
const pxPerUnit = () => (canvas?.dimensions?.size ?? 100) / (canvas?.dimensions?.distance || 5);

/** The data rewrite (exported for tests): `data` radii are in pixels, elevations in grid units. */
export function elevatedData(doc, data, floor = floorElevation(doc)) {
  if (!doc || !data || doc.config?.negative || lightKind(doc) !== "point") return data;
  const elev = Number(doc.elevation) || 0;
  const h = (elev - Math.min(elev, floor)) * pxPerUnit();
  if (!(h > 0)) return data;
  const r = floorRadii({ dim: Number(data.dim) || 0, bright: Number(data.bright) || 0 }, h);
  const out = { ...data, dim: r.dim, bright: Math.min(r.bright, r.dim) };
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
