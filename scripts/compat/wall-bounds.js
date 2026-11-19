// compat/wall-bounds.js — the one place a Wall's vertical extent is read.
// Shared adapter (Enhanced Wall Height's wall-bounds.js, same rules in each
// module): the provider is chosen by what is available, not by which one
// happens to have data on a given wall, so every module agrees with whatever
// is actually doing collision:
//   1. core — if Foundry adds wall height (v14 has none; empty until it does)
//   2. Wall Height, if active (compat/wall-height.js)
//   3. our own flag: flags[OWN_FLAG_SCOPE].wallBounds = { bottom, top }
// Elevations are the stored absolute values, never level-relative display.

import * as wallHeight from "./wall-height.js";

// The copy of this file in each module sets its own module id here.
const OWN_FLAG_SCOPE = "penumbra";

const UNBOUNDED = Object.freeze({ bottom: -Infinity, top: Infinity });

function normalize(bounds) {
  return {
    bottom: Number.isFinite(bounds?.bottom) ? bounds.bottom : -Infinity,
    top: Number.isFinite(bounds?.top) ? bounds.top : Infinity
  };
}

function coreBounds(wallDoc) {
  return null;
}

// Which provider getWallBounds() is using right now ("core" | "wall-height" | "flag").
export function wallBoundsProvider() {
  if (coreBounds({}) !== null) return "core";
  if (wallHeight.isActive()) return "wall-height";
  return "flag";
}

// Accepts a Wall placeable or WallDocument. Returns { bottom, top }.
export function getWallBounds(wall) {
  const doc = wall?.document ?? wall;
  if (!doc) return { ...UNBOUNDED };
  const core = coreBounds(doc);
  if (core) return normalize(core);
  if (wallHeight.isActive()) return wallHeight.getBounds(doc);
  return normalize(doc.flags?.[OWN_FLAG_SCOPE]?.wallBounds);
}
