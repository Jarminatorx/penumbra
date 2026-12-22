import { MODULE_ID } from "../core/ids.js";

const definitions = new Map();

/** Make a type's definition known to describeLight(). The type base calls this. */
export function recordLightType(definition) {
  definitions.set(definition.id, definition);
}

// Kept per placeable: Volumetrics draws a dragged preview whose source Foundry has switched off.
const states = new WeakMap();

/** Keep a type's state for a light placeable; null when the light is not of that type. */
export function setTypeState(light, lightType, state) {
  if (!states.has(light)) states.set(light, {});
  states.get(light)[lightType] = state;
}

/** The state a type keeps for a light placeable, or null. */
export const typeState = (light, lightType) => states.get(light)?.[lightType] ?? null;

/** Give a placeable each type's state from the first of `from` that holds one: a drag's stand-in takes its light's. */
export function borrowTypeStates(light, from) {
  for (const id of definitions.keys()) setTypeState(light, id, from.map(other => typeState(other, id)).find(Boolean) ?? null);
}

/**
 * Where a light placeable points, from its type's state: `direction` for a light that shines from a direction, `beam`
 * for one that aims at a target. Each is null for a light whose type has none.
 */
export function aimOf(light) {
  const aim = { direction: null, beam: null };
  for (const definition of definitions.values()) {
    const state = typeState(light, definition.id);
    if (!state) continue;
    if (definition.direction) aim.direction = definition.direction(state);
    if (definition.beam) aim.beam = definition.beam(state);
  }
  return aim;
}

const POINT = Object.freeze({ lightType: "point", hardShape: null, cutBy: 0, reach: null, segments: null, goboBase: null });

const POINT_TYPE = Object.freeze({ sizeUnit: "px" });

const bound = (fn, source) => (fn ? (...args) => fn(source, ...args) : null);

/** The one object Penumbra keeps on a light source, made on first use with every field present. */
export function descriptorOf(source) {
  return (source.penumbra ??= { ...POINT });
}

/**
 * What the effects read of a light source. A source no type has claimed is a point light.
 * - lightType: "point" or a registered type's id; sizeUnit: "px" or "deg", the unit of the bulb size
 * - hardShape: the polygon Foundry's walls cut, whether or not a wider one is drawn in its place
 * - cutBy: how many door panels cut the hard shape (light/shape/hard-cut.js)
 * - floor: the elevation the type's shadows fall on, or null for the light's own floor
 * - reach, segments, goboBase: what the type's shape and uniforms left for other readers
 * - direction: { rotation, toLight, altitude } in degrees, or null; beam: { target, lamp, frameHeight, inner, outer,
 *   dropoff }, lengths in px, or null. aimOf(light) gives the two for a placeable with no source of its own.
 * - softSpec(base, cfg), clipShape(points), pool(), potential, potentialUniforms(): null when the type has none
 */
export function describeLight(source) {
  const own = source.penumbra ?? POINT;
  const definition = own.lightType === "point" ? POINT_TYPE : definitions.get(own.lightType);
  if (!definition) throw new Error(`${MODULE_ID} | a light source names the light type "${own.lightType}", which is not registered`);
  return {
    lightType: own.lightType,
    sizeUnit: definition.sizeUnit,
    hardShape: own.hardShape ?? source.shape ?? null,
    cutBy: own.cutBy,
    floor: definition.floor ? definition.floor(source) : null,
    reach: own.reach,
    segments: own.segments,
    goboBase: own.goboBase,
    ...aimOf(source.object),
    softSpec: bound(definition.softSpec, source),
    clipShape: bound(definition.clipShape, source),
    pool: bound(definition.pool, source),
    potential: definition.potential ?? null,
    potentialUniforms: bound(definition.potentialUniforms, source)
  };
}
