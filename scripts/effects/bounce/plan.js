import * as geo from "../../core/bounce/geometry.js";
import { edgeSeed } from "../../core/bounce/coverage.js";
import { SIMPLE, REACH, areaCells, doorGap, doorGlows, halving, nearness, planByCells, simpleAreas, simpleGrid, simpleLift, strengthCurve, tintMapRadius, withinMap } from "../../core/bounce/simple.js";
import { lowWalls, overDirectional, overLamp, spillOver } from "../../core/bounce/spill.js";
import { NO_LIMIT, heldTint, shaderAttenuation } from "../../core/bounce/tint.js";
import { FLAGS, normalAltitude } from "../../core/flag-schema.js";
import { errorOnce } from "../../core/report.js";
import { HEIGHT_EPS, spanCover } from "../../core/span-cover.js";
import { typeInForce, sourceRadius } from "../../host/scene/lights.js";
import { lightSurfaces } from "../../host/scene/surfaces.js";
import { lightHeights } from "../../host/walls/heights.js";
import { describeLight } from "../../light/descriptor.js";
import { goboConfig } from "../../light/gobo/config.js";
import { goboTint } from "../../light/gobo/textures.js";
import { maskService } from "../../light/shape/mask-service.js";
import { areaWalls, lightWalls, polySig, segInBox, standingWalls } from "./areas.js";
import { bounceFlags, sceneLook, spreadOf } from "./config.js";
import { setTargets } from "./draw.js";
import { brightnessGain, colorOf, directionalLit, emitters, lampLitCells, landingCells, levelBottom, limitOf, poolMask, tintEmitters } from "./emitters.js";
import { log, simpleState } from "./state.js";
import { gridSize, pxPerUnit } from "../../host/scene/canvas.js";
import { numberOr as num } from "../../../node_modules/panel-kit/lib/numbers.js";

// The areas, grid and area ids, worked out again only when the walls or the scene change.
function sceneAreas(aw, rect, g, Clipper) {
  const key = `${canvas.scene?.id}|${canvas.level?.id ?? ""}|${rect.width}x${rect.height}|${polySig(aw.walls.flatMap(w => [w.ax, w.ay, w.bx, w.by]))}`;
  if (simpleState.areas && simpleState.key === key) return simpleState.areas;
  simpleState.areas = simpleAreas({ rect, walls: aw.walls, Clipper });
  simpleState.grid = simpleGrid({ rect, walls: aw.walls, g });
  simpleState.ids = areaCells(simpleState.grid, simpleState.areas);
  simpleState.key = key;
  simpleState.wallStats = { ...aw.stats, doors: aw.doors.length };
  return simpleState.areas;
}

// A lamp's gobo darkens from its Bright circle to its edge. An even lift showed there as a pale disc behind the pattern.
export const goboFade = ({ x, y }, bright, r) => [x, y, r, Math.min(bright / r, SIMPLE.tintFadeFrom)];

// Light source → the ground shade it was last planned by; null for none.
const plannedShade = new WeakMap();
function groundShadeFor({ source }, onLate) {
  const shade = maskService().groundShade(source);
  plannedShade.set(source, shade?.key ?? null);
  return shade?.cells(simpleState.grid, () => onLate?.(source)) ?? null;
}
// Whether the ground shades a planned light another way by now.
export const shadeMoved = source => plannedShade.has(source) && plannedShade.get(source) !== (maskService().groundShade(source)?.key ?? null);

// The cells a bouncing light lands on, with a lamp's range and zones; null when it lights nothing.
// `lampLit` keeps a lamp's lit cells for its Shadow Tint.
function landingOf(e, plan) {
  const none = () => [0, 0, 0, 0];
  // The landing is cached while the light and walls stay the same.
  if (e.lightType === "directional") {
    const litC = landingCells(simpleState.grid, plan.landing(e), plan.shade(e));
    return { litC, seed: edgeSeed(litC), circle: null, own: none(), fade: none() };
  }
  const litC = lampLitCells(simpleState.grid, e.source, plan.shade(e));
  plan.lampLit.set(e.key, litC);
  if (!litC) return null;
  const d = e.source.data ?? {};
  const r = sourceRadius(e.source);
  if (!(r > 0)) return null;
  const circle = { x: d.x, y: d.y, r };
  // A lamp's bright and dim zones feed the cap; a spotlight's pool sits away from its position.
  if (typeInForce(e.doc) !== "spot") {
    const bright = Number(d.bright) || 0;
    return { litC, circle, own: [d.x, d.y, bright, r], fade: goboConfig(e.doc) ? goboFade(d, bright, r) : none() };
  }
  return { litC, circle, own: none(), fade: [d.x, d.y, SIMPLE.spotEnd * r, SIMPLE.spotFadeFrom] };
}

// One bouncing light's lifts: an entry for each area it reaches.
function planLight(e, plan) {
  const { g, areas, areaIndex, tm } = plan;
  const cfg = e.lightType === "token" ? sceneLook() : bounceFlags(e.doc);
  const strength = strengthCurve(num(cfg.strength, FLAGS.bounce.defaults.strength));
  const gain = brightnessGain(e.source);
  if (!(strength > 0 && gain > 0)) return [];
  const tint = goboTint(e.doc);
  const color = colorOf(e.doc).map((v, i) => v * tint[i]);
  let tk = performance.now();
  const lands = landingOf(e, plan);
  if (!lands) return [];
  const { litC, seed = null, circle, own, fade } = lands;
  tm.lit += performance.now() - tk; tk = performance.now();
  // This light's own reach map, at its Spread, out to 8 halvings, where the lift is as good as nothing.
  const half = REACH.half * g * spreadOf(cfg);
  const nearMap = nearness(simpleState.grid, litC, halving(simpleState.grid, half), { areas: simpleState.ids, maxDist: 8 * half, seed });
  simpleState.nearMaps.set(e.key, nearMap);
  tm.near += performance.now() - tk; tk = performance.now();
  const lifts = planByCells({ grid: simpleState.grid, ids: simpleState.ids, areas, litC, circle });
  tm.plan += performance.now() - tk;
  const entries = [];
  for (const p of lifts) {
    const lift = simpleLift(p.share, strength, gain);
    if (!(lift > 0.003)) continue;
    // A lamp's or spotlight's lift fades into its short-wall shadows faster than a directional light's.
    entries.push({ key: `${e.key}|${areaIndex.get(p.area)}`, light: e.key, dim: cfg.dim !== false, near: e.lightType === "directional" ? 1 : SIMPLE.edgeFirst, nearMap, spread: spreadOf(cfg), areaId: areaIndex.get(p.area) + 1, polys: p.polys, share: p.share, lift, tint: color,
      own, cap: SIMPLE.relCap * gain,
      fade, area: p.area, squares: p.area.area / (g * g) });
  }
  return entries;
}

const tintEntry = (e, area, index, g) => ({ key: `tint|${e.key}|${index}`, light: `tint.${e.key}`, isTint: true, dim: e.dim === true, areaId: index + 1, polys: area.polys, lift: e.tint.lift, tint: e.tint.tint, fade: [0, 0, 0, 0], ...limitOf(e.source), area, squares: area.area / (g * g) });

// Shadow Tint: a colour where a light reaches (a directional light's landing areas; a lamp's radius, round walls), held under
// the light's own light so that it shows in the shadows alone.
// Look only, unless the light's own Dim light box for its tint is on (rules.js).
function tintLight(e, plan) {
  const { g, areas, areaIndex } = plan;
  if (e.lightType === "directional") {
    const litC = landingCells(simpleState.grid, plan.landing(e), plan.shade(e));
    return planByCells({ grid: simpleState.grid, ids: simpleState.ids, areas, litC })
      .map(p => ({ ...tintEntry(e, p.area, areaIndex.get(p.area), g), near: 0, share: p.share }));
  }
  const d = e.source.data ?? {};
  const r = sourceRadius(e.source);
  if (!(r > 0)) return [];
  const litC = plan.lampLit.has(e.key) ? plan.lampLit.get(e.key) : lampLitCells(simpleState.grid, e.source, plan.shade(e));
  // A spotlight tints only its beam's pool: its range covers the whole map.
  const mask = describeLight(e.source).pool ? poolMask(simpleState.grid, e.source, d.x, d.y, r) : null;
  // A point light's tint ends in a true circle; a spotlight's follows its beam.
  const mapR = mask ? r : tintMapRadius(r, simpleState.grid.cell), fade = mask ? [0, 0, 0, 0] : [d.x, d.y, r, Math.min(SIMPLE.tintFadeFrom, 1 - shaderAttenuation(d.attenuation))];
  const m = withinMap(simpleState.grid, { x: d.x, y: d.y, r: mapR }, simpleState.ids, { litC, mask });
  simpleState.nearMaps.set(`tint.${e.key}`, m);
  return [...m.areas].filter(id => areas[id - 1])
    .map(id => ({ ...tintEntry(e, areas[id - 1], id - 1, g), fade, near: 1, nearMap: m, share: 0 }));
}

// An entry's lift at a point, faded by distance from its light and by its reach map.
export function entryLiftAt(e, x, y) {
  let b = e.isTint ? heldTint(e, x, y) : e.lift;
  if (e.fade[2] > 0) {
    const t = Math.hypot(x - e.fade[0], y - e.fade[1]) / e.fade[2];
    const f = Math.min(1, Math.max(0, (t - e.fade[3]) / (1 - e.fade[3])));
    b *= 1 - f * f * (3 - 2 * f);
  }
  return e.nearMap ? b * e.nearMap.at(x, y) : b;
}

// An area's lift at a point, from the bounce entries or (tints) from Shadow Tint's fills.
const liftFrom = (entries, tints) => (area, x, y) => {
  let lift = 0, spread = 0, dim = 0; const tint = [0, 0, 0];
  for (const e of entries) {
    if (e.area !== area || !e.isTint !== !tints) continue;
    const b = entryLiftAt(e, x, y);
    lift += b; spread += b * (e.spread ?? 1); for (let k = 0; k < 3; k++) tint[k] += b * e.tint[k];
    if (e.dim) dim += b;
  }
  return lift > 0 ? { lift: Math.min(SIMPLE.cap, lift), tint: tint.map(v => v / lift), spread: spread / lift, dimShare: dim / lift } : null;
};

function overWalls(e) {
  if (e.lightType !== "directional") return overLamp(lightHeights(e.source));
  return overDirectional({ altitude: normalAltitude(describeLight(e.source).direction.altitude), floor: levelBottom(), k: pxPerUnit() });
}

// The lowest roof (a surface that stops light) over a point, Infinity for none; null for a level with no roof.
function roofFinder() {
  const floor = levelBottom(), roofs = lightSurfaces(canvas.level).filter(s => s.elevation > floor);
  if (!roofs.length) return null;
  return (x, y) => Math.min(Infinity, ...roofs.filter(s => geo.pointInPolygons(s.rings, x, y)).map(s => s.elevation));
}

// A light's lifts, and what falls in over the low walls round an area.
function withSpill(e, entries, plan) {
  const over = entries.length ? overWalls(e) : null;
  if (!over) return entries;
  const tk = performance.now();
  plan.low ??= lowWalls({ grid: simpleState.grid, ids: simpleState.ids, walls: standingWalls(plan.walls), roofAt: roofFinder() });
  const out = plan.low.length ? [...entries, ...spillOver({ entries, walls: plan.low, over, areas: plan.areas, g: plan.g })] : entries;
  plan.tm.spill = (plan.tm.spill ?? 0) + performance.now() - tk;
  return out;
}

function doorsNow(aw, walls, floorElev) {
  // Only what stands on the floor closes a doorway: Slow Doors' raised lintel lies along an open doorway and lets light under.
  const onFloor = w => spanCover(w, floorElev, Infinity) !== "none" && !(w.bottom > floorElev + HEIGHT_EPS);
  const lightEdges = walls.filter(onFloor).map(({ ax, ay, bx, by }) => ({ ax, ay, bx, by }));
  return aw.doors.map(d => ({ ...d, open: doorGap(d, lightEdges.filter(s => segInBox(s, [Math.min(d.ax, d.bx), Math.min(d.ay, d.by), Math.max(d.ax, d.bx), Math.max(d.ay, d.by)], 4))) }));
}

// Open doors: some of the lift on one side glows into the area behind; a Shadow Tint glows through too, for the look only.
function doorEntries(entries, doors, { areas, g, Clipper }, withTints) {
  const squares = x => geo.polysArea(x.polys) / (g * g);
  const glows = doorGlows({ areas, doors, liftAt: liftFrom(entries, false), Clipper, g })
    .map(x => ({ ...x, light: `door.${x.door}`, dim: x.dimShare > 0, share: 0, squares: squares(x) }));
  if (!withTints) return glows;
  for (const x of doorGlows({ areas, doors, liftAt: liftFrom(entries, true), Clipper, g })) {
    glows.push({ ...x, key: `tint|${x.key}`, light: `doortint.${x.door}`, isTint: true, ...NO_LIMIT, dim: x.dimShare > 0, share: 0, squares: squares(x) });
  }
  return glows;
}

// Plans every bouncing light's lifts and door glows; they ease to their new values (simpleTick) or take them at once (`instant`).
// `onLate(source)` runs when a light's newer ground shade is here to plan from.
// `onKept` runs when a directional light keeps its last landing area while the walls move.
export function rebuildSimple({ instant = false, wallsBusy = false, onKept, onLate } = {}) {
  const Clipper = globalThis.ClipperLib;
  if (!Clipper) errorOnce("bounce.clipper", "ClipperLib is missing; Bounce and Shadow Tint light nothing", new Error("globalThis.ClipperLib is undefined"));
  const list = Clipper ? emitters() : [];
  const tinted = Clipper ? tintEmitters() : [];
  const t0 = performance.now();
  simpleState.tintLights = new Set(tinted.map(e => e.key));
  if (!list.length && !tinted.length) { setTargets([], instant); simpleState.ms = 0; return; }
  const g = gridSize(), rect = canvas.dimensions.sceneRect, floorElev = levelBottom();
  const aw = areaWalls();
  const areas = sceneAreas(aw, rect, g, Clipper);
  // Light lands by the walls as they are now, a door's panels included.
  const walls = lightWalls();
  const tm = { areas: performance.now() - t0, lit: 0, plan: 0, near: 0 };
  const plan = {
    g, areas, walls, Clipper, tm,
    low: null,
    areaIndex: new Map(areas.map((a, i) => [a, i])),
    landing: e => directionalLit(e, { stale: wallsBusy, onKept }) ?? [],
    // A lamp with both Bounce and a Shadow Tint has its lit ground worked out once per plan.
    lampLit: new Map(),
    shade: e => groundShadeFor(e, onLate)
  };
  const entries = [];
  for (const e of list) {
    try { entries.push(...withSpill(e, planLight(e, plan), plan)); }
    catch (err) { errorOnce("bounce.planLight", `bounce | failed to plan ${e.key}`, err); }
  }
  for (const e of tinted) {
    try {
      const tk = performance.now();
      const tints = tintLight(e, plan);
      tm.tint = (tm.tint ?? 0) + performance.now() - tk;
      entries.push(...withSpill(e, tints, plan));
    } catch (err) { errorOnce("bounce.tint", `bounce | shadow tint failed for ${e.key}`, err); }
  }
  const doors = doorsNow(aw, walls, floorElev);
  const glows = doorEntries(entries, doors, plan, tinted.length > 0);
  simpleState.doors = doors.map(d => ({ id: d.id, open: +d.open.toFixed(2) }));
  const tb = performance.now();
  setTargets([...entries, ...glows], instant, wallsBusy);
  simpleState.ms = performance.now() - t0;
  simpleState.timing = Object.fromEntries(Object.entries({ ...tm, other: tb - t0 - tm.areas - tm.lit - tm.near - tm.plan - (tm.tint ?? 0) - (tm.spill ?? 0), build: performance.now() - tb }).map(([k, v]) => [k, +v.toFixed(1)]));
  log(`simple: lights=${list.length} areas=${areas.length} lifts=${entries.length} doors=${glows.length} ms=${simpleState.ms.toFixed(1)}`);
}
