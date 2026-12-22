import { pxPerUnit } from "../../../host/scene/canvas.js";
import { lightType } from "../../../host/scene/lights.js";
import { defineFeature } from "../../../host/lifecycle/feature.js";
import { floorElevation } from "../../../host/walls/heights.js";
import { errorOnce } from "../../../core/report.js";

// The share of the way an elevated light's Attenuation moves towards 1 as it rises.
const ELEVATED_FALLOFF = 0.6;

// A light h above its floor with sphere radius R lights a floor disc of radius √(R² − h²).
export function floorRadii({ dim = 0, bright = 0 }, h) {
  if (!(h > 0)) return { dim, bright };
  const reach = r => (r > h ? Math.sqrt(r * r - h * h) : 0);
  return { dim: reach(dim), bright: reach(bright) };
}

// A raised light's own radius in px, by document: its source carries the floor disc's.
const sphereRadius = new WeakMap();

// `data` radii are in pixels; elevations are in grid units.
export function elevatedData(doc, data, floor = floorElevation(doc)) {
  if (!doc || !data || doc.config?.negative || lightType(doc) !== "point") return data;
  const elev = Number(doc.elevation) || 0;
  // A light below the floor lights it the same way: walls run down forever.
  const h = Math.abs(elev - floor) * pxPerUnit();
  if (!(h > 0)) return data;
  const r = floorRadii({ dim: Number(data.dim) || 0, bright: Number(data.bright) || 0 }, h);
  sphereRadius.set(doc, Math.max(Number(data.dim) || 0, Number(data.bright) || 0));
  const out = { ...data, dim: r.dim, bright: Math.min(r.bright, r.dim) };
  // Light reaches a high lamp's edges at a slant and from further away, so its Attenuation rises with its height.
  const att = Number(data.attenuation);
  if (Number.isFinite(att) && Number(data.dim) > 0) {
    const s = ELEVATED_FALLOFF * Math.min(1, h / Number(data.dim));
    out.attenuation = att + (1 - att) * s;
  }
  // Out of the floor's reach: nothing to light.
  if (!(r.dim > 0)) out.disabled = true;
  return out;
}

let active = false;
const isActive = () => active;

function init(host) {
  const P = "foundry.canvas.placeables.AmbientLight.prototype";
  active = host.wrap(`${P}._getLightSourceData`, function (wrapped, ...args) {
    const data = wrapped(...args);
    try { return elevatedData(this.document, data); }
    catch (err) { errorOnce("elevated.data", `elevated lights | kept the light flat`, err); return data; }
  }, "a raised light lights the floor as one lying on it");
  // Foundry asks whether a point's height lies within the source's radius of it. The floor disc's radius is less than the lamp's height
  // once the lamp is higher than 0.7 of its reach, so the test gets the sphere's radius for its duration.
  host.wrap("foundry.canvas.sources.PointLightSource.prototype.testPoint", function (wrapped, ...args) {
    const sphere = sphereRadius.get(this.object?.document), disc = this.data.radius;
    if (!(sphere > disc)) return wrapped(...args);
    this.data.radius = sphere;
    try { return wrapped(...args); }
    finally { this.data.radius = disc; }
  }, "a token on the floor under a high lamp isn't counted as lit");
}

export const feature = defineFeature({ id: "elevated", init, isActive });
