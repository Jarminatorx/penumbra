import { MAX_BULB_DEG } from "../core/directional-geometry.js";
import { defineFeature } from "../host/lifecycle/feature.js";
import { isGlobalLight, sourceRadius } from "../host/scene/lights.js";
import { lightHeights } from "../host/walls/heights.js";
import { describeLight } from "./descriptor.js";
import { maskService } from "./shape/mask-service.js";

function bulbElevation(light, heights) {
  if (light.direction) return null;
  if (light.floor === null) return heights.z;
  return heights.elev > light.floor + heights.raised ? heights.elev : null;
}

// What another module needs to cast its own shadow from a light. x, y, radius and bulb.px are scene px; z and floor are elevations.
// z is null for a bulb at or below its floor, whose walls count as full height, and for a directional light.
// bulb is { px } or { deg }, a radius, and null while the light's shadows are hard. Null for Foundry's scene-wide light.
export function readLight(source) {
  if (isGlobalLight(source)) return null;
  const light = describeLight(source), heights = lightHeights(source), bulb = maskService().bulbOf(source, { still: false });
  return {
    type: light.lightType,
    x: source.data.x,
    y: source.data.y,
    z: bulbElevation(light, heights),
    floor: light.floor === null ? heights.floor : light.floor + heights.raised,
    radius: sourceRadius(source),
    direction: light.direction && { toLight: light.direction.toLight, altitude: light.direction.altitude },
    bulb: bulb && ("deg" in bulb ? { deg: Math.min(MAX_BULB_DEG, bulb.deg) } : { px: bulb.px })
  };
}

export const feature = defineFeature({ id: "lightReading", api: { readLight } });
