import { wallDocumentOf } from "../scene/canvas.js";
import { groundAt, groundOf } from "../scene/terrain.js";

// Asked for at each call: Wall Profile attaches its api at init, and Penumbra may load first.
const wallProfile = () => game.modules.get("wall-profile").api;

// Modules that cache wall heights rebuild them when Default Wall Height changes.
export function onDefaultWallHeightChanged(listener) {
  Hooks.on("wallProfile.defaultWallHeightChanged", listener);
}

// Fires once a tick after a registered edge is added, moved or removed, or changed in place by its module.
export function onEdgesChanged(listener) {
  Hooks.on("wallProfile.edgesChanged", listener);
}

// Slow Doors places its light-only door edges while a module says it reads them.
export function registerLightEdgeReader(moduleId) {
  wallProfile().registerProvider(moduleId, { readsLightEdges: () => true });
}

export const FULL_HEIGHT = Object.freeze({ bottom: -Infinity, top: Infinity });

// { bottom, top } as light sweeps use them. `level` is the floor a bottomless wall's Default Wall Height counts from.
export function wallBounds(wall, level) {
  return wall ? wallProfile().sweepBounds(wall, { level }) : FULL_HEIGHT;
}

// The bounds of a light-only edge another module makes (a moving door's panel, the wall over an open doorway); null for any other edge.
export function lightEdgeBounds(edge) {
  return edge && edgeRole(edge) === "light" ? wallProfile().edgeBounds(edge) : null;
}

// Wall Profile's roles: "light", "piece", "lintel", "other"; null for an edge no module registered.
export function edgeRole(edge) {
  return wallProfile().edgeRole(edge);
}

// A light-only edge with an open top takes its wall's top; a door piece or lintel has no wall behind it.
export function edgeBounds(edge, level) {
  const role = edgeRole(edge);
  if (role === "piece" || role === "lintel") return { ...wallProfile().edgeBounds(edge), from: "wall-profile edge" };
  const own = role === "light" ? wallProfile().edgeBounds(edge) : null;
  if (own && Number.isFinite(own.top)) return { ...own, from: "wall-profile edge" };
  const doc = wallDocumentOf(edge);
  const wall = wallBounds(doc, level);
  if (own) return { bottom: own.bottom, top: wall.top, from: "wall-profile edge" };
  return { ...wall, from: doc ? "wall-profile" : "no wall document" };
}

// In scene units: Wall Profile's eye above the token's elevation, else its size × the grid distance.
export function tokenHeight(tokenDoc) {
  const height = tokenDoc ? wallProfile().eye(tokenDoc) - (Number(tokenDoc.elevation) || 0) : NaN;
  if (height > 0) return height;
  const dist = Number(canvas?.scene?.grid?.distance ?? canvas?.dimensions?.distance) || 5;
  return Math.max(Number(tokenDoc?.width) || 1, Number(tokenDoc?.height) || 1) * dist;
}

// The floor of the level named; 0 for none.
export function floorOf(level) {
  return level ? wallProfile().floorAt({ level }) : 0;
}

// A light on every level shines on the scene's lowest floor, so the answer is the same whichever level is in view.
export function floorElevation(doc) {
  const lowest = list => {
    let base = null;
    for (const level of list) if (level) base = base === null ? floorOf(level) : Math.min(base, floorOf(level));
    return base;
  };
  const ids = doc?.levels, levels = canvas?.scene?.levels;
  let base = null;
  if (ids && (ids.size ?? ids.length ?? 0) > 0) base = lowest([...ids].map(id => levels?.get?.(id)));
  if (base === null && levels) base = lowest(typeof levels.values === "function" ? [...levels.values()] : []);
  return base ?? 0;
}

// z is the bulb's elevation and floor is where its shadows fall, in elevation units; a token's bulb sits at its top.
// z is null for a bulb at or below its floor: walls then count as full height.
// A lamp stands on the ground: over a heightmap its z, floor and elev are raised by how far the ground there is over the
// level's floor. A token's elevation is already its place on the map.
export function lightHeights(source) {
  // The document first (what the sheet shows), then the source's data.
  const doc = source.object?.document;
  const own = Number(doc?.documentName === "AmbientLight" ? doc.elevation : (source.data?.elevation ?? source.elevation ?? 0)) || 0;
  const tokenDoc = doc?.documentName === "Token" ? doc : null;
  const levelBase = floorOf(source.level ?? null);
  const raised = doc?.documentName === "AmbientLight" && own >= levelBase ? raisedAt(source, levelBase) : 0, elev = own + raised;
  const floor = tokenDoc ? Number(tokenDoc.elevation ?? elev) || 0 : Math.min(own, levelBase) + raised;
  const height = tokenDoc ? tokenHeight(tokenDoc) : null;
  const z = tokenDoc ? floor + height : elev;
  const on = z > floor;
  return { z: on ? z : null, floor, elev, isToken: !!tokenDoc, tokenHeight: height, levelBase, raised, on };
}

function raisedAt(source, levelBase) {
  const ground = groundOf(source.level);
  return ground ? groundAt(ground, source.data.x, source.data.y) - levelBase : 0;
}
