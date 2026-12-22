import { doorOpenness, nearAtlas } from "../../core/bounce/simple.js";
import { errorOnce } from "../../core/report.js";
import { occluders } from "../../host/walls/occluders.js";
import { simpleState } from "./state.js";

/**
 * The level's walls that stop light, as segments with their bottom and top elevations. Boundaries, darkness
 * edges and open doors are left out.
 */
export function lightWalls() {
  return occluders(canvas.edges?.values?.() ?? [], {
    onHeightError: err => errorOnce("bounce.wallBounds", "bounce | a wall's heights failed; bounce light counts it as full height", err)
  });
}

/** A short signature of a flat polygon (rounded to half a pixel). */
export function polySig(p) {
  if (!p?.length) return "0";
  let h1 = p.length, h2 = 7;
  for (let i = 0; i < p.length; i++) { const v = Math.round(p[i] * 2); h1 = (h1 * 31 + v) | 0; h2 = (h2 * 131 + v + i) % 2147483647; }
  return `${p.length}:${(h1 >>> 0).toString(36)}:${h2.toString(36)}`;
}
export const segInBox = (s, [x0, y0, x1, y1], pad) => Math.max(s.ax, s.bx) >= x0 - pad && Math.min(s.ax, s.bx) <= x1 + pad && Math.max(s.ay, s.by) >= y0 - pad && Math.min(s.ay, s.by) <= y1 + pad;

/**
 * The walls areas are cut at (0.51.2): the level's walls as laid out, not where a door's panel is mid-swing, so
 * areas stay put while a door moves. Edges of plain walls (not doors) that stop light or movement, and every
 * doorway (open or shut) from the scene's door walls. Other modules' extra edges don't count.
 */
export function areaWalls() {
  const S = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES;
  const NONE = S.NONE ?? 0;
  const byId = new Map();
  for (const w of canvas.scene?.walls ?? []) if (w?.id) byId.set(w.id, w);
  const doors = [];
  for (const w of byId.values()) {
    if (!(Number(w.door) > 0) || !Array.isArray(w.c) || w.c.length < 4) continue;
    doors.push({ id: w.id, ax: w.c[0], ay: w.c[1], bx: w.c[2], by: w.c[3] });
  }
  // An edge no wall document claims, lying along a doorway or hinged at one of its ends no longer than it: a
  // door module's panel (it mustn't cut areas, or they'd change as the door moves).
  const doorLike = e => doors.some(d => {
    const len = Math.hypot(d.bx - d.ax, d.by - d.ay);
    if (doorOpenness(d, [e]) < 0.999) return true;
    const elen = Math.hypot(e.bx - e.ax, e.by - e.ay);
    if (elen > len + 3) return false;
    const near = (x, y, px, py) => Math.hypot(x - px, y - py) <= 3;
    return near(e.ax, e.ay, d.ax, d.ay) || near(e.ax, e.ay, d.bx, d.by) || near(e.bx, e.by, d.ax, d.ay) || near(e.bx, e.by, d.bx, d.by);
  });
  const out = [], stats = { documents: 0, other: 0, doorPanels: 0 };
  // The edges as laid out: door state, glass and heights are not read here.
  for (const { edge, ax, ay, bx, by } of occluders(canvas.edges?.values?.() ?? [], { senses: "every", heights: false })) {
    if ((edge.move ?? NONE) === NONE && (edge.light ?? NONE) === NONE && !(edge.object?.document ?? byId.get(edge.id))) continue;
    const seg = { ax, ay, bx, by };
    const doc = edge.object?.document ?? byId.get(edge.id) ?? byId.get(String(edge.id ?? "").split(".").pop()) ?? null;
    if (doc) {
      if (Number(doc.door) > 0) continue;
      stats.documents++;
    } else {
      if (doorLike(seg)) { stats.doorPanels++; continue; }
      stats.other++;
    }
    out.push(seg);
  }
  for (const d of doors) out.push({ ax: d.ax, ay: d.ay, bx: d.bx, by: d.by });
  return { walls: out, doors, stats };
}

/**
 * The lights' reach maps as one texture (an atlas: a tile per light still shown), built with the mesh. Each shown
 * lift gets its light's tile (`tile`); lights no longer shown drop their maps.
 */
export function setNearTexture(order) {
  const grid = simpleState.grid, maps = simpleState.nearMaps;
  const lights = [...new Set(order.map(x => x.entry.light).filter(k => maps.has(k)))];
  for (const k of [...maps.keys()]) if (!lights.includes(k)) maps.delete(k);
  simpleState.nearTex?.destroy(true);
  simpleState.nearTex = null;
  const tiles = new Map(lights.map((k, i) => [k, i]));
  if (!grid || !lights.length) return tiles;
  const maxSide = canvas?.app?.renderer?.gl?.getParameter?.(canvas.app.renderer.gl.MAX_TEXTURE_SIZE) ?? 4096;
  const atlas = nearAtlas(lights.map(k => maps.get(k).data), grid, maxSide);
  simpleState.nearTex = PIXI.Texture.fromBuffer(atlas.data, atlas.w, atlas.h, { scaleMode: PIXI.SCALE_MODES.NEAREST, wrapMode: PIXI.WRAP_MODES.CLAMP, alphaMode: PIXI.ALPHA_MODES?.NPM ?? 0 });
  simpleState.nearRect.set([grid.rect.x, grid.rect.y, grid.w * grid.cell, grid.h * grid.cell]);
  simpleState.nearSize.set([grid.w, grid.h]);
  simpleState.nearAtlas.set([atlas.w, atlas.h, atlas.cols]);
  return tiles;
}
