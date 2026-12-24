import { MODULE_ID } from "../../core/ids.js";

// The mask service's interface, answered here for when no feature draws shadow masks.
const FALLBACK = Object.freeze({
  isSoft: () => false,
  // The softened source's bulb: `{ px, h }` or `{ deg }`; null when its shadows are hard.
  bulbOf: () => null,
  // Shadow Tint as a colour string; "" for none.
  shadowTintOf: () => "",
  // Whether that tint counts as dim light for the rules.
  tintIsDim: () => false,
  // `(x, y[, z]) → 0 to 1`, the share of the bulb the point sees; z is an elevation, default the light's floor. Null without a mask.
  // Its `patches`, flat polygons, are the floor it may light through roofs' holes, which its hard shape may leave out;
  // `reaches(x, y)` says whether a point lies in its radius or pool.
  litTest: () => null,
  // `{ texture, rect, darkness }`, rect `[x, y, w, h]` in scene px; a shader decodes a texel with MASK_DECODE_GLSL. Null without a mask.
  maskOf: () => null,
  // Calls listener(source) after each draw of the source's mask; returns a function that ends the subscription.
  // With no provider the listener is never called, so an effect subscribes after the features have started.
  onMaskDrawn: () => () => {}
});

let provider = null;

// Soft Shadows provides the service when it starts; returns a function that withdraws it.
export function provideMaskService(service) {
  for (const name of Object.keys(FALLBACK)) {
    if (typeof service?.[name] !== "function") throw new Error(`${MODULE_ID} | mask service: the provider lacks "${name}"`);
  }
  if (provider) throw new Error(`${MODULE_ID} | mask service: a provider is already registered`);
  provider = service;
  return () => { if (provider === service) provider = null; };
}

export const maskService = () => provider ?? FALLBACK;

const shadeSources = new Map();

// For a module outside Penumbra that shades a light with its own texture (Wall Murals); no effect reads these yet.
// shadeOf(source) answers null or `{ texture, rect, format }`, rect `[x, y, w, h]` in scene px.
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

export function shadesOf(source) {
  const shades = [];
  for (const [id, shadeOf] of shadeSources) {
    const shade = shadeOf(source);
    if (shade) shades.push({ id, ...shade });
  }
  return shades;
}
