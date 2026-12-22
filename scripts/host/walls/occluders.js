import { segDistance } from "../../core/polygon.js";
import { HEIGHT_EPS, spanCover } from "../../core/span-cover.js";
import { wallDocumentOf } from "../scene/canvas.js";
import { FULL_HEIGHT, edgeBounds, edgeRole, lightEdgeBounds } from "./heights.js";

const SENSE = () => CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES ?? {};

const DEFAULTS = Object.freeze({
  level: undefined,        // the level bounds count from; omitted: the level in view
  floor: 0,                // the floor light-only edges stand on and `cover` counts from
  chosenBy: "level",       // "sweep": Foundry chose these edges for this light, so door state and darkness are its call
  bounds: "none",          // "inner": the scene's inner bounds count as walls
  senses: "light",         // "light" | "any" | "normal" | "every" (the edges as laid out, with no sense, door-state or glass test)
  oneWay: "mark",          // "mark" | "drop" | { from: point } | { toward: degrees }
  lightEdges: "all",       // light-only edges: "all" | "standing" (on the floor) | "none"
  lightEdgesOnly: false,
  heights: true,           // false: every edge counts as full height and Wall Profile is not asked
  cover: null,             // { z, keep }: keep "any" (some of floor to z), "full" or "partial"
  within: null,            // { x, y, range }
  onHeightError: null      // given: called with the error, and the edge counts as full height
});

// Glass (edge.lightFilter) lets light through though it carries heights.
function passesLight(edge) {
  return !!edge?.lightFilter && typeof edge.lightFilter === "object";
}

// A light-only edge in a doorway is a part still in the way, so it never counts as the open door.
export function isOpenDoor(edge) {
  if (lightEdgeBounds(edge)) return false;
  const doc = wallDocumentOf(edge);
  return !!doc?.door && doc.ds === (CONST.WALL_DOOR_STATES?.OPEN ?? 1);
}

export const isSceneBound = edge => /bound|outer|inner/i.test(edge.type ?? "");

// Whether light from a point (`from`) or from a direction in degrees (`toward`) passes a one-way edge.
export function shinesThrough(edge, { from, toward }) {
  if (!edge.direction || typeof edge.orientPoint !== "function") return false;
  if (from) return edge.orientPoint(from) === edge.direction;
  const rad = toward * Math.PI / 180, far = 1e7;
  return edge.orientPoint({ x: (edge.a.x + edge.b.x) / 2 + Math.cos(rad) * far, y: (edge.a.y + edge.b.y) / 2 + Math.sin(rad) * far }) === edge.direction;
}

// 1 or -1: the sign of the cross product on the side of a→b the edge blocks from; 0 for a plain edge.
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
  // Foundry types the edges a darkness source or a light source makes "source".
  if (type === "source") return rules.chosenBy === "sweep";
  return true;
}

function senseCounts(edge, { senses }) {
  const { NONE = 0, NORMAL = 20, DISTANCE = 40 } = SENSE();
  const light = edge.light ?? NONE;
  if (passesLight(edge)) return false;
  if (senses === "normal") return light === NORMAL;
  return light !== NONE && !(senses === "light" && light === DISTANCE);
}

const doorCounts = (edge, { chosenBy }) => chosenBy === "sweep" || !isOpenDoor(edge);

// The edges as laid out (senses "every") skip the sense and door tests.
const stopsLight = (edge, rules) => rules.senses === "every" || (senseCounts(edge, rules) && doorCounts(edge, rules));

function oneWayCounts(edge, { oneWay }) {
  if (oneWay === "mark") return true;
  if (oneWay === "drop") return !edge.direction;
  return !shinesThrough(edge, oneWay);
}

const inRange = (edge, { within }) => !within || segDistance(within.x, within.y, edge.a.x, edge.a.y, edge.b.x, edge.b.y) < within.range;

const EDGE_TESTS = [typeCounts, stopsLight, inRange, oneWayCounts];

function lightEdgeCounts(own, { lightEdges, floor }) {
  if (lightEdges === "none") return false;
  if (lightEdges === "standing") return own.bottom <= floor + HEIGHT_EPS;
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
  if (!EDGE_TESTS.every(counts => counts(edge, rules))) return null;
  const role = edgeRole(edge);
  if (!roleCounts(edge, role, rules)) return null;
  const bounds = boundsOf(edge, rules);
  if (!coverCounts(bounds, rules)) return null;
  return {
    id: edge.id ?? null, ax: edge.a.x, ay: edge.a.y, bx: edge.b.x, by: edge.b.y,
    bottom: bounds.bottom, top: bounds.top,
    limited: (edge.light ?? 0) === (SENSE().LIMITED ?? 10),
    oneWay: blockedSide(edge), role, edge
  };
}

// Every wall reader calls this; each option (see DEFAULTS) is a rule on which the readers differ.
// Segment ends are in px; bottom and top in scene units, ±Infinity where open.
export function occluders(edges, options = {}) {
  const rules = { ...DEFAULTS, ...options };
  const out = [];
  for (const edge of edges) {
    const segment = edge?.a && edge?.b ? segmentOf(edge, rules) : null;
    if (segment) out.push(segment);
  }
  return out;
}
