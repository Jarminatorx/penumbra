import { MODULE_ID } from "../core/ids.js";

const definitions = new Map();

// The type base calls this, which makes a type's definition known to describeLight().
export function recordLightType(definition) {
  definitions.set(definition.id, definition);
}

// Kept per placeable: Volumetrics draws a dragged preview whose source Foundry has switched off.
const states = new WeakMap();

// A null state marks a light of another type.
export function setTypeState(light, lightType, state) {
  if (!states.has(light)) states.set(light, {});
  states.get(light)[lightType] = state;
}

export const typeState = (light, lightType) => states.get(light)?.[lightType] ?? null;

// A drag's stand-in takes its light's states: each type's from the first of `from` that holds one.
export function borrowTypeStates(light, from) {
  for (const id of definitions.keys()) setTypeState(light, id, from.map(other => typeState(other, id)).find(Boolean) ?? null);
}

// direction is for a light that shines from a direction, beam for one that aims at a target; each is null when the type has none.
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

// The one object Penumbra keeps on a light source, made on first use with every field present.
export function descriptorOf(source) {
  return (source.penumbra ??= { ...POINT });
}

// What the effects read of a light source; a source no type has claimed is a point light. sizeUnit is "px" or "deg".
// hardShape is the polygon Foundry's walls cut, even when a finisher draws a wider one; a null floor means the light's own floor.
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
