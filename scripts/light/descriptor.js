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

const POINT = Object.freeze({ kind: "point", hardShape: null, cutBy: 0, reach: null, lowShadows: null, segments: null, goboBase: null });

/** The one object Penumbra keeps on a light source, made on first use with every field present. */
export function descriptorOf(source) {
  return (source.penumbra ??= { ...POINT });
}

/**
 * What the effects read of a light source. A source no kind has claimed is a point light.
 * - kind: "point" or a registered kind's id; sizeUnit: "px" or "deg", the unit of the bulb size
 * - state: the kind's state for the source's placeable, as it stands now
 * - hardShape: the polygon Foundry's walls cut, whether or not a wider one is drawn in its place
 * - cutBy: how many door panels cut the hard shape (light/hard-cut.js)
 * - floor: the elevation the kind's shadows fall on, or null for the light's own floor
 * - reach, segments, goboBase: what the kind's shape and uniforms left for other readers
 * - lowShadows: `{ count, test(x, y[, z]) }` for the kind's short-wall shadows, or null
 * - softSpec(base, cfg), clipShape(points), pool(), potential, potentialUniforms(): null when the kind has none
 */
export function describeLight(source) {
  const own = source.penumbra ?? POINT;
  const kind = definitions.get(own.kind);
  if (!kind && own.kind !== "point") throw new Error(`${MODULE_ID} | a light source names the kind "${own.kind}", which is not registered`);
  return {
    kind: own.kind,
    sizeUnit: kind?.sizeUnit ?? "px",
    state: kind ? kindState(source.object, kind.id) : null,
    hardShape: own.hardShape ?? source.shape ?? null,
    cutBy: own.cutBy,
    floor: kind?.floor ? kind.floor(source) : null,
    reach: own.reach,
    lowShadows: own.lowShadows,
    segments: own.segments,
    goboBase: own.goboBase,
    softSpec: kind?.softSpec ? (base, cfg) => kind.softSpec(source, base, cfg) : null,
    clipShape: kind?.clipShape ? points => kind.clipShape(source, points) : null,
    pool: kind?.pool ? () => kind.pool(source) : null,
    potential: kind?.potential ?? null,
    potentialUniforms: kind?.potentialUniforms ? () => kind.potentialUniforms(source) : null
  };
}
