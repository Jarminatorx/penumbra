// host/occluders.js — the edges that stand in a light's way, as one segment shape. Every wall reader calls
// occluders(); each option is a rule on which the readers differ.

import { segDist } from "../core/soft-geometry.js";
import { spanCover } from "../core/span-cover.js";
import { wallDocumentOf } from "./canvas.js";
import { edgeBounds, edgeRole, lightEdgeBounds } from "./heights.js";

const SENSE = () => CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES ?? {};
const FULL_HEIGHT = Object.freeze({ bottom: -Infinity, top: Infinity });
const STANDING_EPS = 0.01;

const DEFAULTS = Object.freeze({
  level: undefined,        // the level bounds count from; omitted: the level in view
  floor: 0,                // the floor light-only edges stand on and `cover` counts from
  chosenBy: "level",       // "sweep": Foundry chose these edges for this light, so door state and darkness are its call
  bounds: "none",          // "inner": the scene's inner bounds count as walls
  senses: "light",         // "light": not None, not Distance; "any": not None; "normal": Normal only;
                           // "every": the edges as laid out, with no sense, door-state or glass test
  oneWay: "mark",          // "mark" | "drop" | { from: point } | { toward: degrees }
  lightEdges: "all",       // light-only edges: "all" | "standing" (on the floor) | "tall" (floor to their wall's top) | "none"
  lightEdgesOnly: false,
  heights: true,           // false: every edge counts as full height and Wall Profile is not asked
  cover: null,             // { z, keep }: keep "any" (some of floor to z), "full" or "partial"
  within: null,            // { x, y, range }
  onHeightError: null,     // given: called with the error, and the edge counts as full height
  openDoors: "skip",       // "keep": an open door's own edge counts (Volumetrics and the two fallbacks today)
  darkness: "drop",        // "keep": a darkness source's edge counts though no sweep chose it
  glass: "pass"            // "block": lightFilter is not read; "lightEdges": read on light-only edges alone
});

/** An edge that lets light through though it carries heights (glass: edge.lightFilter, shared conventions §2). */
export function passesLight(edge) {
  return !!edge?.lightFilter && typeof edge.lightFilter === "object";
}

/** An open door's own edge. A light-only edge in its doorway is a part still in the way, never the door. */
export function isOpenDoor(edge) {
  if (lightEdgeBounds(edge)) return false;
  const doc = wallDocumentOf(edge);
  return !!doc?.door && doc.ds === (CONST.WALL_DOOR_STATES?.OPEN ?? 1);
}

export const isSceneBound = edge => /bound|outer|inner/i.test(edge.type ?? "");

/** Whether light from a point (`from`) or from a direction in degrees (`toward`) passes a one-way edge. */
export function shinesThrough(edge, { from, toward }) {
  if (!edge.direction || typeof edge.orientPoint !== "function") return false;
  if (from) return edge.orientPoint(from) === edge.direction;
  const rad = toward * Math.PI / 180, far = 1e7;
  return edge.orientPoint({ x: (edge.a.x + edge.b.x) / 2 + Math.cos(rad) * far, y: (edge.a.y + edge.b.y) / 2 + Math.sin(rad) * far }) === edge.direction;
}

/** The side of a→b a one-way edge blocks from: 1 or -1 (the sign of the cross product there), 0 for a plain edge. */
function blockedSide(edge) {
  if (!edge.direction || typeof edge.orientPoint !== "function") return 0;
  const ex = edge.b.x - edge.a.x, ey = edge.b.y - edge.a.y, L = Math.hypot(ex, ey) || 1;
  const probe = { x: (edge.a.x + edge.b.x) / 2 - ey / L, y: (edge.a.y + edge.b.y) / 2 + ex / L };
  return edge.orientPoint(probe) === edge.direction ? -1 : 1;
}

function typeCounts(edge, rules) {
  const type = edge.type ?? "";
  if (/outer/i.test(type)) return false;
  if (rules.bounds !== "inner" && isSceneBound(edge)) return false;
  if (/darkness/i.test(type)) return rules.senses !== "every" && (rules.chosenBy === "sweep" || rules.darkness === "keep");
  return true;
}

function senseCounts(edge, rules) {
  const { NONE = 0, NORMAL = 20, DISTANCE = 40 } = SENSE();
  const light = edge.light ?? NONE;
  if (rules.senses === "every") return true;
  if (rules.senses === "normal") return light === NORMAL;
  return light !== NONE && !(rules.senses === "light" && light === DISTANCE);
}

function doorCounts(edge, rules) {
  if (rules.senses === "every" || rules.chosenBy === "sweep" || rules.openDoors === "keep") return true;
  return !isOpenDoor(edge);
}

function oneWayCounts(edge, { oneWay }) {
  if (oneWay === "mark") return true;
  if (oneWay === "drop") return !edge.direction;
  return !shinesThrough(edge, oneWay);
}

const inRange = (edge, within) => !within || segDist(within.x, within.y, edge.a.x, edge.a.y, edge.b.x, edge.b.y) < within.range;

const glassCounts = (edge, role, { glass, senses }) =>
  senses === "every" || glass === "block" || (glass === "lightEdges" && role !== "light") || !passesLight(edge);

/** Whether a light-only edge with bounds `own` counts under the `lightEdges` rule. */
function lightEdgeCounts(own, { lightEdges, floor }) {
  if (lightEdges === "none") return false;
  if (lightEdges === "standing") return own.bottom <= floor + STANDING_EPS;
  if (lightEdges === "tall") return spanCover(own, floor, Infinity) === "full";
  return true;
}

function roleCounts(edge, role, rules) {
  if (role !== "light") return !rules.lightEdgesOnly;
  return lightEdgeCounts(lightEdgeBounds(edge), rules);
}

function boundsOf(edge, { heights, level, onHeightError }) {
  if (!heights) return FULL_HEIGHT;
  if (!onHeightError) return edgeBounds(edge, level);
  try { return edgeBounds(edge, level); }
  catch (err) { onHeightError(err); return FULL_HEIGHT; }
}

function coverCounts(bounds, { cover, floor }) {
  if (!cover) return true;
  const covered = spanCover(bounds, floor, cover.z);
  return cover.keep === "any" ? covered !== "none" : covered === cover.keep;
}

function segmentOf(edge, rules) {
  if (!typeCounts(edge, rules) || !senseCounts(edge, rules) || !doorCounts(edge, rules)) return null;
  if (!inRange(edge, rules.within) || !oneWayCounts(edge, rules)) return null;
  const role = edgeRole(edge);
  if (!glassCounts(edge, role, rules) || !roleCounts(edge, role, rules)) return null;
  const bounds = boundsOf(edge, rules);
  if (!coverCounts(bounds, rules)) return null;
  return {
    id: edge.id ?? null, ax: edge.a.x, ay: edge.a.y, bx: edge.b.x, by: edge.b.y,
    bottom: bounds.bottom, top: bounds.top,
    limited: (edge.light ?? 0) === (SENSE().LIMITED ?? 10),
    oneWay: blockedSide(edge), role, edge
  };
}

/**
 * The edges of `edges` that stand in a light's way under `options` (see DEFAULTS), as segments:
 * { id, ax, ay, bx, by, bottom, top, limited, oneWay, role, edge }. Ends in px; bottom and top in scene units,
 * ±Infinity where open; oneWay 0, or ±1 for the side of a→b the edge blocks from; role is Wall Profile's edgeRole.
 */
export function occluders(edges, options = {}) {
  const rules = { ...DEFAULTS, ...options };
  const out = [];
  for (const edge of edges) {
    const segment = edge?.a && edge?.b ? segmentOf(edge, rules) : null;
    if (segment) out.push(segment);
  }
  return out;
}
