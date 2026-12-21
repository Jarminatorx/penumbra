import * as geo from "../../core/bounce-geometry.js";
import { litCells, tintLift } from "../../core/bounce-simple.js";
import { parallelLitPolygon } from "../../core/directional-geometry.js";
import { MODULE_ID } from "../../core/ids.js";
import { brightnessScale } from "../../host/brightness.js";
import { pxPerUnit } from "../../host/canvas.js";
import { floorOf } from "../../host/heights.js";
import { emits, isGlobalLight, kindInForce } from "../../host/lights.js";
import { shinesThrough } from "../../host/occluders.js";
import { describeLight, kindState } from "../../light/descriptor.js";
import { maskService } from "../../light/mask-service.js";
import { airColor } from "../../volumes.js";
import { lightWalls } from "./areas.js";
import { bounceFlags, kindBounces } from "./config.js";
import { waitForWalls } from "./scheduling.js";

export function colorOf(doc) {
  const c = doc?.config?.color ?? doc?.light?.color;
  if (c === null || c === undefined || c === "") return [1, 1, 1];
  const n = typeof c === "number" ? c : typeof c === "string" ? Number.parseInt(c.replace("#", ""), 16) : Number(c);
  if (!Number.isFinite(n)) return [1, 1, 1];
  // As the light shows it (0.50.27): Color Intensity tints it (0: white light; 0.5 and up: the full colour), as Volumetrics.
  return airColor([(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255], Number(doc?.config?.alpha ?? doc?.light?.alpha ?? 0.5));
}

/**
 * The lights with a Shadow Tint (0.52.0), on the level being viewed, as emitters { key, kind, doc, source, light,
 * tint }: any light (Bounce on or off for it), its preview winning, as emitters().
 */
export function tintEmitters() {
  const byKey = new Map();
  for (const source of canvas.effects?.lightSources?.values?.() ?? []) {
    if (!source) continue;
    if (isGlobalLight(source)) continue;
    const light = source.object, doc = light?.document;
    if (!doc) continue;
    const key = `${doc.documentName}.${doc.id}`;
    if (!byKey.has(key) || light.isPreview) byKey.set(key, { key, doc, source, light });
  }
  const out = [];
  for (const e of byKey.values()) {
    const { doc, source, light } = e;
    if (!emits(source) || doc.hidden) continue;
    const t = tintLift(maskService().shadowTintOf(source));
    if (!t) continue;
    const kind = doc.documentName === "Token" ? "token" : kindInForce(doc);
    if (kind === "target" || (kind === "directional" && !kindState(light, "directional"))) continue;
    out.push({ ...e, kind, tint: t });
  }
  return out;
}

/**
 * The lights that bounce, on the level being viewed, as emitters:
 * { key, kind, doc, source, light } (kind "directional" | "spot" | "point" | "token").
 * - Ambient lights with Bounce on (their own flag): directional ones (their
 *   parallel lit area), spotlights (their pool), point lights.
 * - Token lights, when the world's "Token lights bounce" is on.
 * A dragged light counts as its copy (core hides the light itself meanwhile).
 */
export function emitters() {
  const tokens = kindBounces("token");
  // One source per light: its preview (a drag, the sheet's live preview) wins, even when the preview says off.
  const byKey = new Map();
  for (const source of canvas.effects?.lightSources?.values?.() ?? []) {
    if (!source) continue;
    if (isGlobalLight(source)) continue;
    const light = source.object, doc = light?.document;
    if (!doc) continue;
    const key = `${doc.documentName}.${doc.id}`;
    if (!byKey.has(key) || light.isPreview) byKey.set(key, { key, doc, source, light });
  }
  const out = [];
  for (const e of byKey.values()) {
    const { doc, source, light } = e;
    if (!emits(source)) continue;
    let kind = null;
    if (doc.documentName === "Token") kind = tokens && !doc.hidden ? "token" : null;
    else if (doc.documentName === "AmbientLight" && !doc.hidden && bounceFlags(doc).on) {
      const k = kindInForce(doc);
      kind = k === "directional" ? (kindState(light, "directional") ? "directional" : null) : k === "spot" ? "spot" : k === "point" ? "point" : null;
    }
    if (kind) out.push({ ...e, kind });
  }
  return out;
}

/** A light's Brightness (Foundry's Luminosity) as a bounce factor: 0 → none, 0.5 (the default) → 1, 1 → 2. */
export function brightnessGain(doc) {
  const lum = Number(doc?.config?.luminosity ?? doc?.light?.luminosity ?? 0.5);
  if (!Number.isFinite(lum)) return brightnessScale(0.5);
  // On Brightness at 0.5's curve too (0.50.11): a light shown dimmer bounces as much less. Without it the fill
  // outshone the light it came from (Brightness at 0.5 below 1), and a mural's light under it was lost.
  return Math.min(2, Math.max(0, lum / 0.5)) * brightnessScale(lum);
}

/** The viewed level's floor. */
export const levelBottom = () => floorOf(canvas.level ?? null);

/** Where a directional light lands, every wall's height counted (geo.directionalLitArea), kept while nothing changes. */
export const dirLitCache = new Map();
export function directionalLit(e, { stale = false } = {}) {
  const dir = kindState(e.light, "directional"), rect = canvas.dimensions?.sceneRect;
  if (!dir || !rect) return null;
  const floorElev = levelBottom();
  // A Limited wall stops a directional light's bounce like any wall: parallelLitPolygon is not told of it.
  const segs = lightWalls().filter(s => !shinesThrough(s.edge, { toward: dir.toLight })).map(s => ({ ...s, limited: false }));
  const altitude = Number(dir.altitude) || 45;
  let h = 0;
  for (const s of segs) h = (h * 31 + s.ax * 7 + s.ay * 13 + s.bx * 17 + s.by * 19 + (Number.isFinite(s.bottom) ? s.bottom : -1) * 23 + (Number.isFinite(s.top) ? s.top : -2) * 29) % 1e9;
  const key = `${dir.toLight}|${altitude}|${floorElev}|${segs.length}|${h}`;
  const hit = dirLitCache.get(e.key ?? e.source?.sourceId);
  if (hit?.key === key) return hit.polys;
  // Walls still moving (0.51.9): the last one meanwhile (with thousands of walls this takes a fifth of a
  // second), worked out again once they settle, as long as the light itself hasn't turned.
  if (stale && hit?.polys && hit.ms > 40 && hit.dir === `${dir.toLight}|${altitude}`) { waitForWalls(); return hit.polys; }
  let polys = null;
  const tLit = performance.now();
  try {
    polys = geo.directionalLitArea({ rect, toLight: dir.toLight, altitude, floor: floorElev, pxPerUnit: pxPerUnit(), segments: segs, parallelLit: parallelLitPolygon, Clipper: globalThis.ClipperLib })
      .filter(p => p?.length >= 6);
  } catch (err) { console.warn(`${MODULE_ID} | bounce | directional lit area failed`, err); polys = null; }
  if (dirLitCache.size > 16) dirLitCache.clear();
  dirLitCache.set(e.key ?? e.source?.sourceId, { key, polys, dir: `${dir.toLight}|${altitude}`, ms: performance.now() - tLit });
  return polys;
}

/** A spotlight's pool per grid cell (0–1, at the cells' middles; only those within r of the lamp), or null. */
export function poolMask(grid, source, x, y, r) {
  const at = describeLight(source).pool();
  if (!at) return null;
  const n = grid.w * grid.h, out = new Float32Array(n), c = grid.cell;
  const i0 = Math.max(0, Math.floor((x - r - grid.rect.x) / c)), i1 = Math.min(grid.w - 1, Math.ceil((x + r - grid.rect.x) / c));
  const j0 = Math.max(0, Math.floor((y - r - grid.rect.y) / c)), j1 = Math.min(grid.h - 1, Math.ceil((y + r - grid.rect.y) / c));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const v = at(grid.rect.x + (i + 0.5) * c, grid.rect.y + (j + 0.5) * c);
    out[j * grid.w + i] = Number.isFinite(v) ? v : 0;
  }
  return out;
}

/** A cell is lit ground when its middle sees at least this share of the light's bulb. */
const LIT_SHARE = 0.5;

/**
 * The grid cells a lamp or spotlight lights, or null for a light with no shape: the cells of its hard shape that the
 * mask service counts as lit. A softened light's hard shape runs over short walls and through a door's panels, which
 * its mask alone draws. A light with no mask has its hard shape whole.
 */
export function lampLitCells(grid, source) {
  const hard = describeLight(source).hardShape?.points;
  if (!(hard?.length >= 6)) return null;
  const litC = litCells(grid, [[...hard]]);
  const lit = maskService().litTest(source);
  if (!lit) return litC;
  const { rect, cell, w } = grid;
  const unlit = c => lit(rect.x + (c % w + 0.5) * cell, rect.y + (Math.floor(c / w) + 0.5) * cell) < LIT_SHARE;
  return litC.map((on, c) => (on && unlit(c) ? 0 : on));
}
