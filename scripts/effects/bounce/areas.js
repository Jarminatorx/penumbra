import { aimReach, easeReach } from "../../core/bounce/reach-glide.js";
import { doorOpenness, nearAtlas, writeTile } from "../../core/bounce/simple.js";
import { errorOnce } from "../../core/report.js";
import { occluders } from "../../host/walls/occluders.js";
import { simpleState } from "./state.js";

// The level's walls that stop light, with bottom and top elevations; boundaries, darkness edges and open doors stay out.
export function lightWalls() {
  return occluders(canvas.edges?.values?.() ?? [], {
    onHeightError: err => errorOnce("bounce.wallBounds", "bounce | a wall's heights failed; bounce light counts it as full height", err)
  });
}

// A short signature of a flat polygon, rounded to half a pixel.
export function polySig(p) {
  if (!p?.length) return "0";
  let h1 = p.length, h2 = 7;
  for (let i = 0; i < p.length; i++) { const v = Math.round(p[i] * 2); h1 = (h1 * 31 + v) | 0; h2 = (h2 * 131 + v + i) % 2147483647; }
  return `${p.length}:${(h1 >>> 0).toString(36)}:${h2.toString(36)}`;
}
export const segInBox = (s, [x0, y0, x1, y1], pad) => Math.max(s.ax, s.bx) >= x0 - pad && Math.min(s.ax, s.bx) <= x1 + pad && Math.max(s.ay, s.by) >= y0 - pad && Math.min(s.ay, s.by) <= y1 + pad;

// The scene's walls by id, and its doorways.
function sceneWalls() {
  const byId = new Map(), doors = [];
  for (const w of canvas.scene?.walls ?? []) if (w?.id) byId.set(w.id, w);
  for (const w of byId.values()) {
    if (!(Number(w.door) > 0) || !Array.isArray(w.c) || w.c.length < 4) continue;
    doors.push({ id: w.id, ax: w.c[0], ay: w.c[1], bx: w.c[2], by: w.c[3] });
  }
  return { byId, doors };
}

// Whether an edge no wall document claims is a door module's panel: it lies along a doorway or is hinged at its end.
function isPanel(e, doors) {
  return doors.some(d => {
    const len = Math.hypot(d.bx - d.ax, d.by - d.ay);
    if (doorOpenness(d, [e]) < 0.999) return true;
    const elen = Math.hypot(e.bx - e.ax, e.by - e.ay);
    if (elen > len + 3) return false;
    const near = (x, y, px, py) => Math.hypot(x - px, y - py) <= 3;
    return near(e.ax, e.ay, d.ax, d.ay) || near(e.ax, e.ay, d.bx, d.by) || near(e.bx, e.by, d.ax, d.ay) || near(e.bx, e.by, d.bx, d.by);
  });
}

// What an edge is: "door", "panel" (a door module's), "wall" (a wall document's) or "other".
function kindOf(edge, seg, { byId, doors }) {
  const doc = edge.object?.document ?? byId.get(edge.id) ?? byId.get(String(edge.id ?? "").split(".").pop()) ?? null;
  if (doc) return Number(doc.door) > 0 ? "door" : "wall";
  return isPanel(seg, doors) ? "panel" : "other";
}

// The level's walls without its doors and their panels, which move: what falls in over a wall doesn't change with a door.
export function standingWalls(walls) {
  const scene = sceneWalls();
  return walls.filter(w => !["door", "panel"].includes(kindOf(w.edge, w, scene)));
}

// The walls areas are cut at: the level's walls as laid out, so areas stay put while a door's panel swings.
// Plain walls that stop light or movement, and every doorway, open or shut.
export function areaWalls() {
  const S = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES;
  const NONE = S.NONE ?? 0;
  const scene = sceneWalls(), { byId, doors } = scene;
  const out = [], stats = { documents: 0, other: 0, doorPanels: 0 };
  // The edges as laid out, whatever their door state, glass and heights.
  for (const { edge, ax, ay, bx, by } of occluders(canvas.edges?.values?.() ?? [], { senses: "every", heights: false })) {
    if ((edge.move ?? NONE) === NONE && (edge.light ?? NONE) === NONE && !(edge.object?.document ?? byId.get(edge.id))) continue;
    const seg = { ax, ay, bx, by }, kind = kindOf(edge, seg, scene);
    if (kind === "door") continue;
    // Cutting areas at a panel would move them with the door.
    if (kind === "panel") { stats.doorPanels++; continue; }
    stats[kind === "wall" ? "documents" : "other"]++;
    out.push(seg);
  }
  for (const d of doors) out.push({ ax: d.ax, ay: d.ay, bx: d.bx, by: d.by });
  return { walls: out, doors, stats };
}

// The lights' reach maps as one atlas texture, a tile per light still shown; lights that left drop their maps.
// `glide`: maps that changed glide to their new reach (easeNear); else they take it at once.
export function setNearTexture(order, glide) {
  const grid = simpleState.grid, maps = simpleState.nearMaps;
  const lights = [...new Set(order.map(x => x.entry.light).filter(k => maps.has(k)))];
  for (const k of [...maps.keys()]) if (!lights.includes(k)) maps.delete(k);
  const shown = simpleState.nearShown;
  for (const k of [...shown.keys()]) if (!maps.has(k)) shown.delete(k);
  simpleState.nearTex?.destroy(true);
  simpleState.nearTex = null;
  simpleState.nearData = null;
  const tiles = simpleState.nearTiles = new Map(lights.map((k, i) => [k, i]));
  if (!grid || !lights.length) return tiles;
  const maxSide = canvas?.app?.renderer?.gl?.getParameter?.(canvas.app.renderer.gl.MAX_TEXTURE_SIZE) ?? 4096;
  for (const k of lights) shown.set(k, aimReach(shown.get(k), maps.get(k).data, glide));
  const atlas = simpleState.nearData = nearAtlas(lights.map(k => shown.get(k).data), grid, maxSide);
  simpleState.nearTex = PIXI.Texture.fromBuffer(atlas.data, atlas.w, atlas.h, { scaleMode: PIXI.SCALE_MODES.NEAREST, wrapMode: PIXI.WRAP_MODES.CLAMP, alphaMode: PIXI.ALPHA_MODES?.NPM ?? 0 });
  simpleState.nearRect.set([grid.rect.x, grid.rect.y, grid.w * grid.cell, grid.h * grid.cell]);
  simpleState.nearSize.set([grid.w, grid.h]);
  simpleState.nearAtlas.set([atlas.w, atlas.h, atlas.cols]);
  return tiles;
}

// Each frame: the gliding maps' next step, into the texture. Returns whether any moved.
export function easeNear(dt) {
  const { nearShown, nearTiles, nearData, nearTex, grid } = simpleState;
  const moved = easeReach(nearShown, dt);
  if (!moved.length || !nearData || !nearTex) return false;
  for (const k of moved) writeTile(nearData, grid, nearShown.get(k).data, nearTiles.get(k));
  nearTex.baseTexture.update();
  return true;
}
