import { MODULE_ID } from "../core/ids.js";

/** What the light layer and the effects ask of the feature that draws shadow masks, with no such feature started. */
const FALLBACK = Object.freeze({
  /** Whether the source's shadows are soft. */
  isSoft: () => false,
  /** A softened source's bulb: `{ px, h }` or `{ deg }`; null when its shadows are hard. */
  bulbOf: () => null,
  /** The source's Shadow Tint as a colour string; "" for none. */
  shadowTintOf: () => "",
  /** The source's short-wall shadow test `(x, y[, z]) → boolean`; null when it has none. */
  lowShadowTest: () => null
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

/** The provider, or the fallback: hard shadows, no bulb, no Shadow Tint, no short-wall shadows. */
export const maskService = () => provider ?? FALLBACK;
