import { MODULE_ID } from "../../core/ids.js";

/** What the light layer and the effects ask of the feature that draws shadow masks, with no such feature started. */
const FALLBACK = Object.freeze({
  /** Whether the source's shadows are soft. */
  isSoft: () => false,
  /** A softened source's bulb: `{ px, h }` or `{ deg }`; null when its shadows are hard. */
  bulbOf: () => null,
  /** The source's Shadow Tint as a colour string; "" for none. */
  shadowTintOf: () => "",
  /**
   * How lit a point is for the source: `(x, y[, z]) → 0 to 1`, the share of its bulb the point sees, read from the
   * walls its mask is drawn from. z is an elevation; without it the point is on the light's floor. Null when the
   * source has no mask.
   */
  litTest: () => null,
  /**
   * The source's shadow mask as its light shows it now: `{ texture, rect, darkness }`, rect `[x, y, w, h]` in scene
   * px, darkness the light's shadow darkness. A shader decodes a texel with MASK_DECODE_GLSL (core/soft-shadows/mask-meshes.js).
   * Null when the source has no mask.
   */
  maskOf: () => null,
  /**
   * Calls `listener(source)` each time the source's mask has been drawn, which happens in the schedule's draw slot;
   * maskOf then gives what was drawn. Returns a function that ends the subscription. With no feature started no mask
   * is drawn and the listener is never called, so an effect subscribes after the features have started.
   */
  onMaskDrawn: () => () => {}
});

let provider = null;

/**
 * Soft Shadows provides the service when it starts. A provider that lacks a function of the interface is refused.
 * Returns a function that withdraws it.
 */
export function provideMaskService(service) {
  for (const name of Object.keys(FALLBACK)) {
    if (typeof service?.[name] !== "function") throw new Error(`${MODULE_ID} | mask service: the provider lacks "${name}"`);
  }
  if (provider) throw new Error(`${MODULE_ID} | mask service: a provider is already registered`);
  provider = service;
  return () => { if (provider === service) provider = null; };
}

/** The provider, or the fallback: hard shadows, no bulb, no Shadow Tint, no lit test, no mask, no draw to hear of. */
export const maskService = () => provider ?? FALLBACK;

const shadeSources = new Map();

/**
 * The seam for a module outside Penumbra that shades a light with a texture of its own (Wall Murals). `shadeOf(source)`
 * answers null, or `{ texture, rect, format }`: rect `[x, y, w, h]` in scene px as maskOf's, format the name of the
 * texel layout, which the module sets. No effect reads these yet, and Penumbra's API does not offer the function yet.
 * Returns a function that withdraws the source.
 */
export function provideShade(id, shadeOf) {
  const refusal = shadeRefusal(id, shadeOf);
  if (refusal) throw new Error(`${MODULE_ID} | mask service: ${refusal}`);
  shadeSources.set(id, shadeOf);
  return () => { if (shadeSources.get(id) === shadeOf) shadeSources.delete(id); };
}

function shadeRefusal(id, shadeOf) {
  if (typeof id !== "string" || !id) return "a shade source needs an id";
  if (typeof shadeOf !== "function") return `the shade source "${id}" gave no function`;
  return shadeSources.has(id) ? `the shade source "${id}" is already registered` : null;
}

/** Every registered module's shade for the source, `{ id, texture, rect, format }` each. An error in a module surfaces. */
export function shadesOf(source) {
  const shades = [];
  for (const [id, shadeOf] of shadeSources) {
    const shade = shadeOf(source);
    if (shade) shades.push({ id, ...shade });
  }
  return shades;
}
