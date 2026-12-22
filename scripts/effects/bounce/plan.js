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

/**
 * Plan every bouncing light's lifts (and door glows); they ease to their new values (simpleTick), or take them at once
 * (`instant`). `onKept` is called when a directional light keeps its last landing area while the walls move.
 */
export function rebuildSimple({ instant = false, wallsBusy = false, onKept } = {}) {
  const landing = e => directionalLit(e, { stale: wallsBusy, onKept }) ?? [];
  const Clipper = globalThis.ClipperLib;
  if (!Clipper) errorOnce("bounce.clipper", "ClipperLib is missing; Bounce and Shadow Tint light nothing", new Error("globalThis.ClipperLib is undefined"));
  const list = Clipper ? emitters() : [];
  const tinted = Clipper ? tintEmitters() : [];
  const t0 = performance.now();
  simpleState.tintLights = new Set(tinted.map(e => e.key));
  if (!list.length && !tinted.length) { setTargets([], instant); simpleState.ms = 0; return; }
  const g = gridSize(), rect = canvas.dimensions.sceneRect, floorElev = levelBottom();
  const aw = areaWalls();
  const key = `${canvas.scene?.id}|${canvas.level?.id ?? ""}|${rect.width}x${rect.height}|${polySig(aw.walls.flatMap(w => [w.ax, w.ay, w.bx, w.by]))}`;
  if (!simpleState.areas || simpleState.key !== key) {
    simpleState.areas = simpleAreas({ rect, walls: aw.walls, Clipper });
    simpleState.grid = simpleGrid({ rect, walls: aw.walls, g });
    simpleState.ids = areaCells(simpleState.grid, simpleState.areas);
    simpleState.key = key;
    simpleState.wallStats = { ...aw.stats, doors: aw.doors.length };
  }
  const areas = simpleState.areas, areaIndex = new Map(areas.map((a, i) => [a, i]));
  // Where light lands: the walls as they are now (a door's panels included).
  const walls = lightWalls();
  const entries = [];
  // A lamp that bounces and has a Shadow Tint has its lit ground worked out once in a plan.
  const lampLit = new Map();
  const tm = { areas: performance.now() - t0, lit: 0, plan: 0, near: 0 };
  for (const e of list) {
    try {
      const cfg = e.lightType === "token" ? sceneLook() : bounceFlags(e.doc);
      const strength = strengthCurve(num(cfg.strength, FLAGS.bounce.defaults.strength));
      const gain = brightnessGain(e.source);
      if (!(strength > 0 && gain > 0)) continue;
      const tint = goboTint(e.doc);
      const color = colorOf(e.doc).map((v, i) => v * tint[i]);
      let litC, circle = null, own = [0, 0, 0, 0], fade = [0, 0, 0, 0];
      let tk = performance.now();
      if (e.lightType === "directional") {
        // Kept while the light and walls stay the same, so a moving lamp doesn't replan it every frame.
        litC = litCells(simpleState.grid, landing(e));
      } else {
        litC = lampLitCells(simpleState.grid, e.source);
        lampLit.set(e.key, litC);
        if (!litC) continue;
        const d = e.source.data ?? {};
        const r = sourceRadius(e.source);
        if (!(r > 0)) continue;
        circle = { x: d.x, y: d.y, r };
        // A lamp (not a spotlight: its pool isn't round it): its bright and dim zones, for the cap (0.53.4).
        if (typeInForce(e.doc) !== "spot") own = [d.x, d.y, Number(d.bright) || 0, r];
        else fade = [d.x, d.y, SIMPLE.spotEnd * r, SIMPLE.spotFadeFrom];
      }
      tm.lit += performance.now() - tk; tk = performance.now();
      // This light's own reach map, at its Spread, out to where it's as good as nothing (8 halvings).
      const half = REACH.half * g * spreadOf(cfg);
      const nearMap = nearness(simpleState.grid, null, half, simpleState.ids, 8 * half, litC);
      simpleState.nearMaps.set(e.key, nearMap);
      tm.near += performance.now() - tk; tk = performance.now();
      const plan = planByCells({ grid: simpleState.grid, ids: simpleState.ids, areas, litC, circle });
      tm.plan += performance.now() - tk;
      for (const p of plan) {
        const lift = simpleLift(p.share, strength, gain);
        if (!(lift > 0.003)) continue;
        // 0.53.6: a lamp's or spotlight's lift fades into its short-wall shadows faster than a directional light's
        // (the user: edges first, not the shadow's core).
        entries.push({ key: `${e.key}|${areaIndex.get(p.area)}`, light: e.key, dim: cfg.dim !== false, near: e.lightType === "directional" ? 1 : SIMPLE.edgeFirst, nearMap, spread: spreadOf(cfg), areaId: areaIndex.get(p.area) + 1, polys: p.polys, share: p.share, lift, tint: color,
          own, cap: SIMPLE.relCap * gain,
          fade, area: p.area, squares: p.area.area / (g * g) });
      }
    } catch (err) { errorOnce("bounce.planLight", `bounce | failed to plan ${e.key}`, err); }
  }
  // Shadow Tint: a flat colour in the places a light reaches (a directional light: the areas it lands in; a
  // lamp: within its radius, round walls, from the ground Bounce counts as lit). Look only (not lit for the rules),
  // no door glows.
  for (const e of tinted) {
    try {
      let tk = performance.now();
      if (e.lightType === "directional") {
        const lit = landing(e);
        const litC = litCells(simpleState.grid, lit);
        for (const p of planByCells({ grid: simpleState.grid, ids: simpleState.ids, areas, litC })) {
          const i = areaIndex.get(p.area);
          entries.push({ key: `tint|${e.key}|${i}`, light: `tint.${e.key}`, isTint: true, dim: false, near: 0, areaId: i + 1, polys: p.polys, share: p.share, lift: e.tint.lift, tint: e.tint.tint, fade: [0, 0, 0, 0], area: p.area, squares: p.area.area / (g * g) });
        }
      } else {
        const d = e.source.data ?? {};
        const r = sourceRadius(e.source);
        if (!(r > 0)) continue;
        const litC = lampLit.has(e.key) ? lampLit.get(e.key) : lampLitCells(simpleState.grid, e.source);
        // A spotlight: only its beam's pool (its range covered the whole map).
        const mask = describeLight(e.source).pool ? poolMask(simpleState.grid, e.source, d.x, d.y, r) : null;
        const m = withinMap(simpleState.grid, d.x, d.y, r, simpleState.ids, litC, mask);
        simpleState.nearMaps.set(`tint.${e.key}`, m);
        for (const id of m.areas) {
          const a = areas[id - 1];
          if (!a) continue;
          entries.push({ key: `tint|${e.key}|${id - 1}`, light: `tint.${e.key}`, isTint: true, dim: false, near: 1, nearMap: m, areaId: id, polys: a.polys, share: 0, lift: e.tint.lift, tint: e.tint.tint, fade: [0, 0, 0, 0], area: a, squares: a.area / (g * g) });
        }
      }
      tm.tint = (tm.tint ?? 0) + performance.now() - tk;
    } catch (err) { errorOnce("bounce.tint", `bounce | shadow tint failed for ${e.key}`, err); }
  }
  // Open doors: some of the lift on one side glows into the area behind.
  // tints: Shadow Tint's fills instead of the bounce (a tint glows through an open door too, look only).
  const liftAt = (area, x, y, tints = false) => {
    let lift = 0, spread = 0; const tint = [0, 0, 0];
    for (const e of entries) {
      if (e.area !== area || !e.isTint !== !tints) continue;
      let b = e.lift;
      if (e.fade[2] > 0) { const t = Math.hypot(x - e.fade[0], y - e.fade[1]) / e.fade[2]; const f = Math.min(1, Math.max(0, (t - e.fade[3]) / (1 - e.fade[3]))); b *= 1 - f * f * (3 - 2 * f); }
      if (e.nearMap) b *= e.nearMap.at(x, y);
      lift += b; spread += b * (e.spread ?? 1); for (let k = 0; k < 3; k++) tint[k] += b * e.tint[k];
    }
    return lift > 0 ? { lift: Math.min(SIMPLE.cap, lift), tint: tint.map(v => v / lift), spread: spread / lift } : null;
  };
  // Only what stands on the floor closes a doorway: Slow Doors' wall over an open doorway (its lintel,
  // raised: light passes under it) lies along the doorway too, and counted as shutting every door.
  const onFloor = w => spanCover(w, floorElev, Infinity) !== "none" && !(w.bottom > floorElev + HEIGHT_EPS);
  const lightEdges = walls.filter(onFloor).map(({ ax, ay, bx, by }) => ({ ax, ay, bx, by }));
  const doors = aw.doors.map(d => ({ ...d, open: doorOpenness(d, lightEdges.filter(s => segInBox(s, [Math.min(d.ax, d.bx), Math.min(d.ay, d.by), Math.max(d.ax, d.bx), Math.max(d.ay, d.by)], 4))) }));
  const glows = doorGlows({ areas, doors, liftAt, Clipper, g }).map(x => ({ ...x, light: `door.${x.door}`, dim: true, share: 0, squares: geo.polysArea(x.polys) / (g * g) }));
  if (tinted.length) {
    for (const x of doorGlows({ areas, doors, liftAt: (a, px, py) => liftAt(a, px, py, true), Clipper, g })) {
      glows.push({ ...x, key: `tint|${x.key}`, light: `doortint.${x.door}`, isTint: true, dim: false, share: 0, squares: geo.polysArea(x.polys) / (g * g) });
    }
  }
  simpleState.doors = doors.map(d => ({ id: d.id, open: +d.open.toFixed(2) }));
  let tb = performance.now();
  setTargets([...entries, ...glows], instant);
  simpleState.ms = performance.now() - t0;
  simpleState.timing = Object.fromEntries(Object.entries({ ...tm, other: tb - t0 - tm.areas - tm.lit - tm.near - tm.plan - (tm.tint ?? 0), build: performance.now() - tb }).map(([k, v]) => [k, +v.toFixed(1)]));
  log(`simple: lights=${list.length} areas=${areas.length} lifts=${entries.length} doors=${glows.length} ms=${simpleState.ms.toFixed(1)}`);
}
