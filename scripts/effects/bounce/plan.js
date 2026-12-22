import * as geo from "../../core/bounce/geometry.js";
import { SIMPLE, REACH, areaCells, doorGlows, doorOpenness, litCells, nearness, planByCells, simpleAreas, simpleGrid, simpleLift, strengthCurve, withinMap } from "../../core/bounce/simple.js";
import { FLAGS } from "../../core/flag-schema.js";
import { errorOnce } from "../../core/report.js";
import { HEIGHT_EPS, spanCover } from "../../core/span-cover.js";
import { typeInForce, sourceRadius } from "../../host/scene/lights.js";
import { describeLight } from "../../light/descriptor.js";
import { goboTint } from "../../light/gobo/textures.js";
import { areaWalls, lightWalls, polySig, segInBox } from "./areas.js";
import { bounceFlags, num, sceneLook, spreadOf } from "./config.js";
import { setTargets } from "./draw.js";
import { brightnessGain, colorOf, directionalLit, emitters, lampLitCells, levelBottom, poolMask, tintEmitters } from "./emitters.js";
import { log, simpleState } from "./state.js";
import { gridSize } from "../../host/scene/canvas.js";

/** The areas, grid and area ids of the scene's walls, worked out again only when the walls or the scene change. */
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

/**
 * The cells a bouncing light lands on, with a lamp's range and its zones: { litC, circle, own, fade }, or null when
 * it lights nothing. A lamp's lit cells are kept in `lampLit` for its Shadow Tint.
 */
function landingOf(e, plan) {
  const none = [0, 0, 0, 0];
  // Kept while the light and walls stay the same, so a moving lamp doesn't replan it every frame.
  if (e.lightType === "directional") return { litC: litCells(simpleState.grid, plan.landing(e)), circle: null, own: none, fade: none };
  const litC = lampLitCells(simpleState.grid, e.source);
  plan.lampLit.set(e.key, litC);
  if (!litC) return null;
  const d = e.source.data ?? {};
  const r = sourceRadius(e.source);
  if (!(r > 0)) return null;
  const circle = { x: d.x, y: d.y, r };
  // A lamp (not a spotlight: its pool isn't round it): its bright and dim zones, for the cap (0.53.4).
  if (typeInForce(e.doc) !== "spot") return { litC, circle, own: [d.x, d.y, Number(d.bright) || 0, r], fade: none };
  return { litC, circle, own: none, fade: [d.x, d.y, SIMPLE.spotEnd * r, SIMPLE.spotFadeFrom] };
}

/** One bouncing light's lifts, an entry for each area it reaches. */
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
  const { litC, circle, own, fade } = lands;
  tm.lit += performance.now() - tk; tk = performance.now();
  // This light's own reach map, at its Spread, out to where it's as good as nothing (8 halvings).
  const half = REACH.half * g * spreadOf(cfg);
  const nearMap = nearness(simpleState.grid, null, half, simpleState.ids, 8 * half, litC);
  simpleState.nearMaps.set(e.key, nearMap);
  tm.near += performance.now() - tk; tk = performance.now();
  const lifts = planByCells({ grid: simpleState.grid, ids: simpleState.ids, areas, litC, circle });
  tm.plan += performance.now() - tk;
  const entries = [];
  for (const p of lifts) {
    const lift = simpleLift(p.share, strength, gain);
    if (!(lift > 0.003)) continue;
    // 0.53.6: a lamp's or spotlight's lift fades into its short-wall shadows faster than a directional light's
    // (the user: edges first, not the shadow's core).
    entries.push({ key: `${e.key}|${areaIndex.get(p.area)}`, light: e.key, dim: cfg.dim !== false, near: e.lightType === "directional" ? 1 : SIMPLE.edgeFirst, nearMap, spread: spreadOf(cfg), areaId: areaIndex.get(p.area) + 1, polys: p.polys, share: p.share, lift, tint: color,
      own, cap: SIMPLE.relCap * gain,
      fade, area: p.area, squares: p.area.area / (g * g) });
  }
  return entries;
}

const tintEntry = (e, area, index, g) => ({ key: `tint|${e.key}|${index}`, light: `tint.${e.key}`, isTint: true, dim: false, areaId: index + 1, polys: area.polys, lift: e.tint.lift, tint: e.tint.tint, fade: [0, 0, 0, 0], area, squares: area.area / (g * g) });

/**
 * Shadow Tint: a flat colour in the places a light reaches (a directional light: the areas it lands in; a
 * lamp: within its radius, round walls, from the ground Bounce counts as lit). Look only (not lit for the rules),
 * no door glows.
 */
function tintLight(e, plan) {
  const { g, areas, areaIndex } = plan;
  if (e.lightType === "directional") {
    const litC = litCells(simpleState.grid, plan.landing(e));
    return planByCells({ grid: simpleState.grid, ids: simpleState.ids, areas, litC })
      .map(p => ({ ...tintEntry(e, p.area, areaIndex.get(p.area), g), near: 0, share: p.share }));
  }
  const d = e.source.data ?? {};
  const r = sourceRadius(e.source);
  if (!(r > 0)) return [];
  const litC = plan.lampLit.has(e.key) ? plan.lampLit.get(e.key) : lampLitCells(simpleState.grid, e.source);
  // A spotlight: only its beam's pool (its range covered the whole map).
  const mask = describeLight(e.source).pool ? poolMask(simpleState.grid, e.source, d.x, d.y, r) : null;
  const m = withinMap(simpleState.grid, d.x, d.y, r, simpleState.ids, litC, mask);
  simpleState.nearMaps.set(`tint.${e.key}`, m);
  return [...m.areas].filter(id => areas[id - 1])
    .map(id => ({ ...tintEntry(e, areas[id - 1], id - 1, g), near: 1, nearMap: m, share: 0 }));
}

/** An entry's lift at a point: faded by distance from its light and by its reach map. */
function entryLiftAt(e, x, y) {
  let b = e.lift;
  if (e.fade[2] > 0) {
    const t = Math.hypot(x - e.fade[0], y - e.fade[1]) / e.fade[2];
    const f = Math.min(1, Math.max(0, (t - e.fade[3]) / (1 - e.fade[3])));
    b *= 1 - f * f * (3 - 2 * f);
  }
  return e.nearMap ? b * e.nearMap.at(x, y) : b;
}

/** The lift an area has at a point, from the bounce entries or (tints) from Shadow Tint's fills. */
const liftFrom = (entries, tints) => (area, x, y) => {
  let lift = 0, spread = 0; const tint = [0, 0, 0];
  for (const e of entries) {
    if (e.area !== area || !e.isTint !== !tints) continue;
    const b = entryLiftAt(e, x, y);
    lift += b; spread += b * (e.spread ?? 1); for (let k = 0; k < 3; k++) tint[k] += b * e.tint[k];
  }
  return lift > 0 ? { lift: Math.min(SIMPLE.cap, lift), tint: tint.map(v => v / lift), spread: spread / lift } : null;
};

/** The doorways with how open each is now. */
function doorsNow(aw, walls, floorElev) {
  // Only what stands on the floor closes a doorway: Slow Doors' wall over an open doorway (its lintel,
  // raised: light passes under it) lies along the doorway too, and counted as shutting every door.
  const onFloor = w => spanCover(w, floorElev, Infinity) !== "none" && !(w.bottom > floorElev + HEIGHT_EPS);
  const lightEdges = walls.filter(onFloor).map(({ ax, ay, bx, by }) => ({ ax, ay, bx, by }));
  return aw.doors.map(d => ({ ...d, open: doorOpenness(d, lightEdges.filter(s => segInBox(s, [Math.min(d.ax, d.bx), Math.min(d.ay, d.by), Math.max(d.ax, d.bx), Math.max(d.ay, d.by)], 4))) }));
}

/**
 * Open doors: some of the lift on one side glows into the area behind. A Shadow Tint glows through an open door too
 * (look only).
 */
function doorEntries(entries, doors, { areas, g, Clipper }, withTints) {
  const squares = x => geo.polysArea(x.polys) / (g * g);
  const glows = doorGlows({ areas, doors, liftAt: liftFrom(entries, false), Clipper, g })
    .map(x => ({ ...x, light: `door.${x.door}`, dim: true, share: 0, squares: squares(x) }));
  if (!withTints) return glows;
  for (const x of doorGlows({ areas, doors, liftAt: liftFrom(entries, true), Clipper, g })) {
    glows.push({ ...x, key: `tint|${x.key}`, light: `doortint.${x.door}`, isTint: true, dim: false, share: 0, squares: squares(x) });
  }
  return glows;
}

/**
 * Plan every bouncing light's lifts (and door glows); they ease to their new values (simpleTick), or take them at once
 * (`instant`). `onKept` is called when a directional light keeps its last landing area while the walls move.
 */
export function rebuildSimple({ instant = false, wallsBusy = false, onKept } = {}) {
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
  const tm = { areas: performance.now() - t0, lit: 0, plan: 0, near: 0 };
  const plan = {
    g, areas, Clipper, tm,
    areaIndex: new Map(areas.map((a, i) => [a, i])),
    landing: e => directionalLit(e, { stale: wallsBusy, onKept }) ?? [],
    // A lamp that bounces and has a Shadow Tint has its lit ground worked out once in a plan.
    lampLit: new Map()
  };
  // Where light lands: the walls as they are now (a door's panels included).
  const walls = lightWalls();
  const entries = [];
  for (const e of list) {
    try { entries.push(...planLight(e, plan)); }
    catch (err) { errorOnce("bounce.planLight", `bounce | failed to plan ${e.key}`, err); }
  }
  for (const e of tinted) {
    try {
      const tk = performance.now();
      entries.push(...tintLight(e, plan));
      tm.tint = (tm.tint ?? 0) + performance.now() - tk;
    } catch (err) { errorOnce("bounce.tint", `bounce | shadow tint failed for ${e.key}`, err); }
  }
  const doors = doorsNow(aw, walls, floorElev);
  const glows = doorEntries(entries, doors, plan, tinted.length > 0);
  simpleState.doors = doors.map(d => ({ id: d.id, open: +d.open.toFixed(2) }));
  const tb = performance.now();
  setTargets([...entries, ...glows], instant);
  simpleState.ms = performance.now() - t0;
  simpleState.timing = Object.fromEntries(Object.entries({ ...tm, other: tb - t0 - tm.areas - tm.lit - tm.near - tm.plan - (tm.tint ?? 0), build: performance.now() - tb }).map(([k, v]) => [k, +v.toFixed(1)]));
  log(`simple: lights=${list.length} areas=${areas.length} lifts=${entries.length} doors=${glows.length} ms=${simpleState.ms.toFixed(1)}`);
}
