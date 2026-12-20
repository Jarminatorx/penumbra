// host/heights.js — every height Penumbra reads. Wall Profile holds them; this file alone asks.

import { wallDocumentOf } from "./canvas.js";

// Asked for at each call: Wall Profile attaches its api at init, and Penumbra may load first.
const wallProfileModule = () => game.modules.get("wall-profile");
const wallProfile = () => wallProfileModule().api;

export const wallProfileVersion = () => wallProfileModule().version;

/** Modules that cache wall heights rebuild them when Default Wall Height changes. */
export function onDefaultWallHeightChanged(listener) {
  Hooks.on("wallProfile.defaultWallHeightChanged", listener);
}

const FULL_HEIGHT = Object.freeze({ bottom: -Infinity, top: Infinity });

/**
 * { bottom, top } of a Wall placeable or WallDocument as light sweeps use them; full height for no wall.
 * level: the floor Wall Profile counts a bottomless wall's Default Wall Height from (the viewed level without one).
 */
export function wallBounds(wall, level) {
  return wall ? wallProfile().sweepBounds(wall, { level }) : FULL_HEIGHT;
}

/**
 * The bounds of a light-only edge another module makes (a moving door's panel, the wall over an open doorway):
 * absolute elevations, top Infinity for as tall as the wall behind it. Such edges are kept out of Foundry's sweeps.
 * Null for any other edge.
 */
export function lightEdgeBounds(edge) {
  return edge && edgeRole(edge) === "light" ? wallProfile().edgeBounds(edge) : null;
}

/** Wall Profile's role for an edge another module registered: "light", "piece", "lintel" or "other"; null for any other edge. */
export function edgeRole(edge) {
  return wallProfile().edgeRole(edge);
}

/**
 * { bottom, top, from } of any edge for a light on `level`: a light-only edge's own, with its wall's top where its
 * own is open; a door piece's or lintel's own, which has no wall behind it; else its wall's.
 */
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

/** A token's height in scene units: Wall Profile's eye above its elevation, else its size × the grid distance. */
export function tokenHeight(tokenDoc) {
  const height = tokenDoc ? wallProfile().eye(tokenDoc) - (Number(tokenDoc.elevation) || 0) : NaN;
  if (height > 0) return height;
  const dist = Number(canvas?.scene?.grid?.distance ?? canvas?.dimensions?.distance) || 5;
  return Math.max(Number(tokenDoc?.width) || 1, Number(tokenDoc?.height) || 1) * dist;
}

/** The floor of a level; 0 for no level. Always the level named: a light keeps its own level's floor. */
export function floorOf(level) {
  return level ? wallProfile().floorAt({ level }) : 0;
}

/**
 * The floor a light shines on: the lowest floor of its listed levels; for a light on every level, the scene's
 * lowest level (the same answer whichever level is in view); with no levels, 0.
 */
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

/**
 * A light source's heights, in elevation units: z, the bulb's elevation, and floor, where its shadows fall.
 * A token's light: the floor is the token's elevation and the bulb sits at the top of the token.
 * Any other light: its own elevation, over the floor of its level.
 * A bulb at or below the floor gives z = null: walls then count as full height.
 */
export function lightHeights(source) {
  // The document first (what the sheet shows), then the source's data.
  const doc = source.object?.document;
  const elev = Number(doc?.documentName === "AmbientLight" ? doc.elevation : (source.data?.elevation ?? source.elevation ?? 0)) || 0;
  const tokenDoc = doc?.documentName === "Token" ? doc : null;
  const levelBase = floorOf(source.level ?? null);
  const floor = tokenDoc ? Number(tokenDoc.elevation ?? elev) || 0 : Math.min(elev, levelBase);
  const height = tokenDoc ? tokenHeight(tokenDoc) : null;
  const z = tokenDoc ? floor + height : elev;
  const on = z > floor;
  return { z: on ? z : null, floor, elev, isToken: !!tokenDoc, tokenHeight: height, levelBase, on };
}
