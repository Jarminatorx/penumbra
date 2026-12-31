import { MIN_COVER, coverage } from "../../core/bounce/coverage.js";
import { litCells, tintLift } from "../../core/bounce/simple.js";
import { beamShare, lightLimit, lowestNearby, shaderAttenuation } from "../../core/bounce/tint.js";
import { parallelLitPolygon } from "../../core/directional-geometry.js";
import { airColor } from "../../core/light-color.js";
import { directionalLanding } from "../../core/bounce/roof-landing.js";
import { surfaceKey } from "../../core/soft-shadows/roofs.js";
import { brightnessScale, luminosityOf } from "../../host/render/brightness.js";
import { pxPerUnit } from "../../host/scene/canvas.js";
import { lightSurfaces } from "../../host/scene/surfaces.js";
import { floorOf } from "../../host/walls/heights.js";
import { emits, isGlobalLight, typeInForce, lightSources, sourceRadius } from "../../host/scene/lights.js";
import { shinesThrough } from "../../host/walls/occluders.js";
import { describeLight } from "../../light/descriptor.js";
import { maskService } from "../../light/shape/mask-service.js";
import { lightWalls } from "./areas.js";
import { bounceFlags, typeBounces } from "./config.js";
import { errorOnce } from "../../core/report.js";
import { normalAltitude } from "../../core/flag-schema.js";

export function colorOf(doc) {
  const c = doc?.config?.color ?? doc?.light?.color;
  if (c === null || c === undefined || c === "") return [1, 1, 1];
  const n = typeof c === "number" ? c : typeof c === "string" ? Number.parseInt(c.replace("#", ""), 16) : Number(c);
  if (!Number.isFinite(n)) return [1, 1, 1];
  // As the light shows it: Color Intensity tints it (0: white light; 0.5 and up: the full colour), as in Volumetrics.
  return airColor([(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255], Number(doc?.config?.alpha ?? doc?.light?.alpha ?? 0.5));
}

// One entry per light on the canvas: its preview (a drag, the sheet's live preview) stands in for it.
function lightsByKey() {
  const byKey = new Map();
  for (const source of lightSources()) {
    if (!source) continue;
    if (isGlobalLight(source)) continue;
    const light = source.object, doc = light?.document;
    if (!doc) continue;
    const key = `${doc.documentName}.${doc.id}`;
    if (!byKey.has(key) || light.isPreview) byKey.set(key, { key, doc, source, light });
  }
  return [...byKey.values()];
}

// The lights with a Shadow Tint on the viewed level, as emitters with `tint`: any light, Bounce on or off, its preview winning.
export function tintEmitters() {
  const out = [];
  for (const e of lightsByKey()) {
    const { doc, source, light } = e;
    if (!emits(source) || doc.hidden) continue;
    const t = tintLift(maskService().shadowTintOf(source));
    if (!t) continue;
    const lightType = doc.documentName === "Token" ? "token" : typeInForce(doc);
    if (lightType === "target" || (lightType === "directional" && !describeLight(source).direction)) continue;
    out.push({ ...e, lightType, tint: t, dim: maskService().tintIsDim(source) });
  }
  return out;
}

const levelsOf = source => {
  const v = Math.min(1, Math.max(0, Number(luminosityOf(source)) || 0));
  return { dim: canvas.environment.weights.dim, scale: Math.min(1, 2 * v), level: brightnessScale(v), dark: Math.max(...canvas.colors.ambientDarkness.rgb) };
};
// The most a light's Shadow Tint may show: the light's own light, by its zones, Attenuation and Brightness.
export function limitOf(source) {
  const d = source.data ?? {}, r = sourceRadius(source);
  return lightLimit({ ...levelsOf(source), ratio: r > 0 ? (Number(d.bright) || 0) / r : 1, attenuation: shaderAttenuation(d.attenuation) });
}

// The lights that bounce on the viewed level, as { key, lightType, doc, source, light }: Ambient lights with Bounce on, and
// token lights when the world's "Token lights bounce" is on. A dragged light counts as its copy: core hides the light itself.
export function emitters() {
  const tokens = typeBounces("token");
  // The preview stands in even when it says Bounce is off.
  const out = [];
  for (const e of lightsByKey()) {
    const { doc, source, light } = e;
    if (!emits(source)) continue;
    let lightType = null;
    if (doc.documentName === "Token") lightType = tokens && !doc.hidden ? "token" : null;
    else if (doc.documentName === "AmbientLight" && !doc.hidden && bounceFlags(doc).on) {
      const k = typeInForce(doc);
      lightType = k === "directional" ? (describeLight(source).direction ? "directional" : null) : k === "spot" ? "spot" : k === "point" ? "point" : null;
    }
    if (lightType) out.push({ ...e, lightType });
  }
  return out;
}

// A light's Brightness (Foundry's Luminosity) as a bounce factor: 0 → none, 0.5 (the default) → 1, 1 → 2.
export function brightnessGain(source) {
  const lum = Number(luminosityOf(source));
  if (!Number.isFinite(lum)) return brightnessScale(0.5);
  // The Brightness at 0.5 curve applies too: a light shown dimmer bounces as much less, so the fill stays under its light.
  return Math.min(2, Math.max(0, lum / 0.5)) * brightnessScale(lum);
}

export const levelBottom = () => floorOf(canvas.level ?? null);

// Where a directional light lands, every wall's height and roof counted, kept while nothing changes.
export const dirLitCache = new Map();
export function directionalLit(e, { stale = false, onKept = () => {} } = {}) {
  const dir = describeLight(e.source).direction, rect = canvas.dimensions?.sceneRect;
  if (!dir || !rect) return null;
  const floorElev = levelBottom();
  // A Limited wall stops a directional light's bounce like any wall, so parallelLitPolygon gets it as a plain one.
  const segs = lightWalls().filter(s => !shinesThrough(s.edge, { toward: dir.toLight })).map(s => ({ ...s, limited: false }));
  const altitude = normalAltitude(dir.altitude);
  const surfaces = lightSurfaces(e.source.level ?? canvas.level).filter(s => s.elevation > floorElev);
  let h = 0;
  for (const s of segs) h = (h * 31 + s.ax * 7 + s.ay * 13 + s.bx * 17 + s.by * 19 + (Number.isFinite(s.bottom) ? s.bottom : -1) * 23 + (Number.isFinite(s.top) ? s.top : -2) * 29) % 1e9;
  const key = `${dir.toLight}|${altitude}|${floorElev}|${segs.length}|${h}|${surfaceKey(surfaces.map(s => ({ ...s, z: s.elevation })))}`;
  const hit = dirLitCache.get(e.key);
  if (hit?.key === key) return hit.polys;
  // While walls still move, a slow landing keeps its last result until they settle, as long as the light keeps its direction.
  if (stale && hit?.polys && hit.ms > 40 && hit.dir === `${dir.toLight}|${altitude}`) { onKept(); return hit.polys; }
  let polys = null;
  const tLit = performance.now();
  try {
    polys = directionalLanding({ surfaces, rect, toLight: dir.toLight, altitude, floor: floorElev, pxPerUnit: pxPerUnit(), segments: segs, parallelLit: parallelLitPolygon, Clipper: globalThis.ClipperLib })
      .filter(p => p?.length >= 6);
  } catch (err) { errorOnce("bounce.litArea", `bounce | directional lit area failed`, err); polys = null; }
  if (dirLitCache.size > 16) dirLitCache.clear();
  dirLitCache.set(e.key, { key, polys, dir: `${dir.toLight}|${altitude}`, ms: performance.now() - tLit });
  return polys;
}

// How much of its limit a spotlight's Shadow Tint may show in each grid cell, by the beam's strength there (0 past r of the lamp), or null.
export function poolMask(grid, source, x, y, r) {
  const at = describeLight(source).pool();
  if (!at) return null;
  const n = grid.w * grid.h, out = new Float32Array(n), c = grid.cell, { dim, scale, dark } = levelsOf(source), z = source.data.bright > 0 ? 1 : dim;
  const i0 = Math.max(0, Math.floor((x - r - grid.rect.x) / c)), i1 = Math.min(grid.w - 1, Math.ceil((x + r - grid.rect.x) / c));
  const j0 = Math.max(0, Math.floor((y - r - grid.rect.y) / c)), j1 = Math.min(grid.h - 1, Math.ceil((y + r - grid.rect.y) / c));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const v = at(grid.rect.x + (i + 0.5) * c, grid.rect.y + (j + 0.5) * c);
    out[j * grid.w + i] = Number.isFinite(v) ? beamShare(v, { scale, dark, z }) : 0;
  }
  return lowestNearby(out, grid.w, grid.h);
}

// The share of each cell a directional light lands on, from its landing area: a narrowing beam dims bit by bit.
// `shade`: the share that the ground keeps from each cell, or null.
export function landingCells(grid, polys, shade = null) {
  const cover = coverage(grid, polys, litCells(grid, polys));
  return shade ? cover.map((v, c) => { const left = v * (1 - shade[c]); return left < MIN_COVER ? 0 : left; }) : cover;
}

// A cell is lit ground when its middle sees at least this share of the light's bulb.
const LIT_SHARE = 0.5;

// The cells of a lamp's or spotlight's hard shape that the mask service counts as lit; null for a light with no shape.
// A softened light's hard shape runs over short walls and through a door's panels, which only its mask draws.
// `shade`: the share of the light that the ground keeps from each cell, or null.
export function lampLitCells(grid, source, shade = null) {
  const hard = describeLight(source).hardShape?.points;
  if (!(hard?.length >= 6)) return null;
  const inShape = litCells(grid, [[...hard]]), litC = shade ? inShape.map((v, c) => (1 - shade[c] >= LIT_SHARE ? v : 0)) : inShape;
  const lit = maskService().litTest(source);
  if (!lit) return litC;
  const { rect, cell, w } = grid;
  const atMiddle = (test, c) => test(rect.x + (c % w + 0.5) * cell, rect.y + (Math.floor(c / w) + 0.5) * cell);
  const patched = lit.patches?.length ? litCells(grid, lit.patches) : null;
  const inReach = c => litC[c] || (patched?.[c] && atMiddle(lit.reaches, c));
  return litC.map((_, c) => (inReach(c) && atMiddle(lit, c) >= LIT_SHARE ? 1 : 0));
}
