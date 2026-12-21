import { MODULE_ID } from "../core/ids.js";

const definitions = new Map();

/** Make a kind's definition known to describeLight(). The kind base calls this. */
export function recordKind(definition) {
  definitions.set(definition.id, definition);
}

// Kept per placeable: Volumetrics draws a dragged preview whose source Foundry has switched off.
const states = new WeakMap();

/** Keep a kind's state for a light placeable; null when the light is not of that kind. */
export function setKindState(light, kind, state) {
  if (!states.has(light)) states.set(light, {});
  states.get(light)[kind] = state;
}

/** The state a kind keeps for a light placeable, or null. */
export const kindState = (light, kind) => states.get(light)?.[kind] ?? null;

/** Give a placeable each kind's state from the first of `from` that holds one: a drag's stand-in takes its light's. */
export function borrowKindStates(light, from) {
  for (const id of definitions.keys()) setKindState(light, id, from.map(other => kindState(other, id)).find(Boolean) ?? null);
}

/**
 * Where a light placeable points, from its kind's state: `direction` for a light that shines from a direction, `beam`
 * for one that aims at a target. Each is null for a light whose kind has none.
 */
export function aimOf(light) {
  const aim = { direction: null, beam: null };
  for (const kind of definitions.values()) {
    const state = kindState(light, kind.id);
    if (!state) continue;
    if (kind.direction) aim.direction = kind.direction(state);
    if (kind.beam) aim.beam = kind.beam(state);
  }
  return aim;
}

const POINT = Object.freeze({ kind: "point", hardShape: null, cutBy: 0, reach: null, segments: null, goboBase: null });

const POINT_KIND = Object.freeze({ sizeUnit: "px" });

const bound = (fn, source) => (fn ? (...args) => fn(source, ...args) : null);

/** The one object Penumbra keeps on a light source, made on first use with every field present. */
export function descriptorOf(source) {
  return (source.penumbra ??= { ...POINT });
}

/**
 * What the effects read of a light source. A source no kind has claimed is a point light.
 * - kind: "point" or a registered kind's id; sizeUnit: "px" or "deg", the unit of the bulb size
 * - hardShape: the polygon Foundry's walls cut, whether or not a wider one is drawn in its place
 * - cutBy: how many door panels cut the hard shape (light/hard-cut.js)
 * - floor: the elevation the kind's shadows fall on, or null for the light's own floor
 * - reach, segments, goboBase: what the kind's shape and uniforms left for other readers
 * - direction: { rotation, toLight, altitude } in degrees, or null; beam: { target, lamp, frameHeight, inner, outer,
 *   dropoff }, lengths in px, or null. aimOf(light) gives the two for a placeable with no source of its own.
 * - softSpec(base, cfg), clipShape(points), pool(), potential, potentialUniforms(): null when the kind has none
 */
export function describeLight(source) {
  const own = source.penumbra ?? POINT;
  const kind = own.kind === "point" ? POINT_KIND : definitions.get(own.kind);
  if (!kind) throw new Error(`${MODULE_ID} | a light source names the kind "${own.kind}", which is not registered`);
  return {
    kind: own.kind,
    sizeUnit: kind.sizeUnit,
    hardShape: own.hardShape ?? source.shape ?? null,
    cutBy: own.cutBy,
    floor: kind.floor ? kind.floor(source) : null,
    reach: own.reach,
    segments: own.segments,
    goboBase: own.goboBase,
    ...aimOf(source.object),
    softSpec: bound(kind.softSpec, source),
    clipShape: bound(kind.clipShape, source),
    pool: bound(kind.pool, source),
    potential: kind.potential ?? null,
    potentialUniforms: bound(kind.potentialUniforms, source)
  };
}
