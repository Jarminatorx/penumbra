import { LEGACY_IDS } from "./ids.js";

function deepFreeze(value) {
  if (value === null || typeof value !== "object") return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

// Density is the count and scale the size.
const VOLUME_ELEMENTS = {
  rays: { brightness: 1, density: 0.5, scale: 1, drift: 1 },
  motes: { brightness: 0.8, density: 0.5, scale: 1, drift: 1 },
  mist: { brightness: 0.7, density: 0.5, scale: 1, drift: 1 }
};

const ELEMENT_LIMITS = { brightness: [0, 5], density: [0, 3], scale: [0.1, 8], drift: [0, 10] };

/**
 * Every key under flags.penumbra: its name, the standalone module that held it before the merge, the defaults of
 * the object it stores, and the `[lowest, highest]` a reader holds a number to and a slider offers.
 */
export const FLAGS = deepFreeze({
  shadows: { key: "shadows", legacy: { id: LEGACY_IDS.softShadows, key: "shadows" } },
  spot: {
    key: "spot",
    legacy: { id: LEGACY_IDS.spot, key: "spot" },
    defaults: {
      cone: 30,          // full cone angle, degrees
      penumbra: 6,       // degrees outside (+) or inside (−) the cone edge
      dropoff: 2,        // cos^dropoff towards the edge (0 = flat)
      falloff: 0.5,      // 0 = even pool, 1 = physical (near side brighter)
      range: 300,        // scene units from the point below the light
      pool: "bright",    // legacy: "bright" | "dim" (read when `dim` isn't set)
      dim: null          // true: the pool counts as dim light (game rules: vision, stealth); null = from `pool`
    }
  },
  spotKept: { key: "spotKept" },
  directional: {
    key: "directional",
    defaults: {
      altitude: 45,          // degrees above the horizon
      orbit: "off",          // "off" | "realtime" | "worldtime"
      speed: 6,              // degrees per real minute (realtime)
      dayLength: 24,         // world-time hours per full turn (worldtime)
      epoch: 0,              // realtime: Date.now() when the Rotation was saved
      worldEpoch: 0          // worldtime: game.time.worldTime when the Rotation was saved
    },
    // 90° would cast no shadow at all, and tan 90° is infinite.
    limits: { altitude: [1, 89] }
  },
  directionalKept: { key: "directionalKept" },
  volumes: {
    key: "volumes",
    legacy: { id: LEGACY_IDS.volumes, key: "volume" },
    defaults: {
      enabled: null,          // null = the world default (setting defaultOn)
      brightness: 1,
      falloff: "quadratic",   // a key of FALLOFF in volume-geometry.js
      distance: null,         // scene units; null = auto (point: its radius; spotlight: twice the beam)
      sourceBlur: 0.5,        // grid units: rays soften to an even glow within this radius of the light
      sourceGlow: 0.5,        // a soft hot spot at the light (0 = off)
      fan: 2,                 // directional: degrees the rays spread across the scene (0 = parallel)
      ...VOLUME_ELEMENTS
    },
    limits: {
      brightness: [0, 5], sourceBlur: [0, 10], sourceGlow: [0, 5], fan: [0, 30],
      rays: ELEMENT_LIMITS, motes: ELEMENT_LIMITS, mist: { ...ELEMENT_LIMITS, scale: [0.02, 8] }
    }
  },
  volumesLook: { key: "volumesLook" },
  bounce: { key: "bounce", defaults: { on: false, strength: 0.5 } },
  gobo: {
    key: "gobo",
    defaults: {
      image: "none", path: "", scale: 6, zoom: 1, scaleX: null, scaleY: null, fit: "stretch", tile: false, blur: 0,
      bulbBlur: 1, coreOffset: 0, gain: 1, strength: 1, projection: "omni", copies: 6, spin: 0, drift: 0,
      driftAngle: 0, offsetX: 0, offsetY: 0, rotation: 0
    }
  },
  motion: {
    key: "motion",
    defaults: {
      search: { radius: 2, speed: 0.15 },
      scan: { arc: 90, speed: 30 },
      pendulum: { length: 5, swing: 15, direction: 0, ellipse: 0 },
      breathe: { period: 3, depth: 0.4 }
    }
  },
  follow: { key: "follow" },
  macro: { key: "macro" },
  preset: { key: "preset" },
  pointRadius: { key: "pointRadius" },
  pulseBefore: { key: "pulseBefore" },
  sun: { key: "sun" }
});

const stored = value => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));

/** A stored number within `[lowest, highest]`, or `fallback` where none is stored. */
export function within(value, [lowest, highest], fallback) {
  return stored(value) ? Math.min(highest, Math.max(lowest, Number(value))) : fallback;
}

/** A directional light's altitude in degrees above the horizon: the default where none is stored. */
export const normalAltitude = value => within(value, FLAGS.directional.limits.altitude, FLAGS.directional.defaults.altitude);
