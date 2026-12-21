// host/edge-clock.js — when the scene's walls last changed, for every effect that caches what it built from them.

import { defineFeature } from "./feature.js";
import { onDefaultWallHeightChanged } from "./heights.js";
import { onLightEvent } from "./light-events.js";
import { onTearDown } from "./lifetime.js";

/*
 * Edges that change frame by frame (a door module animating a door, animated walls, macros) would change every
 * light's wall signature each frame. Nothing here is keyed on any module: an edge that was added or moved in the
 * last MOVING_MS counts as moving, and one that stays put that long is static again. The edges present when the
 * canvas is drawn start as static.
 */
const MOVING_MS = 500;
const FORGET_MS = 30000;
const PRUNE_EVERY = 500;

let epoch = 0;
const motion = { seen: new Map(), seeded: false, checks: 0, lastMoved: -Infinity };
const listeners = new Set();

const edgeShape = e => `${e.a.x},${e.a.y},${e.b.x},${e.b.y},${e.light ?? ""},${e.direction ?? ""}`;

/** Advances when a wall may act differently with its edge unchanged (its document, Default Wall Height, a new canvas). */
export const wallEpoch = () => epoch;

/** When isDynamicEdge last met an edge that moved or appeared (performance.now() time; -Infinity for never). */
export const edgesMovedAt = () => motion.lastMoved;

/** Calls listener when a wall document, Default Wall Height or a door module's edges change. */
export function onWallsChanged(listener) {
  listeners.add(listener);
}

/** Counts every edge on the canvas as static from now. */
export function settleEdges() {
  motion.seen.clear();
  motion.lastMoved = -Infinity;
  const now = performance.now();
  for (const e of canvas?.edges?.values?.() ?? []) if (e?.a && e?.b) motion.seen.set(e.id ?? edgeShape(e), { shape: edgeShape(e), at: -Infinity, used: now });
  motion.seeded = true;
}

export function isDynamicEdge(edge, now = performance.now()) {
  if (!edge?.a || !edge?.b) return false;
  if (!motion.seeded) settleEdges();
  const id = edge.id ?? edgeShape(edge), shape = edgeShape(edge);
  const rec = motion.seen.get(id);
  if (!rec) { motion.seen.set(id, { shape, at: now, used: now }); motion.lastMoved = now; return true; }
  rec.used = now;
  if (rec.shape !== shape) { rec.shape = shape; rec.at = now; motion.lastMoved = now; return true; }
  return now - rec.at < MOVING_MS;
}

/** Forgets edges not seen for a while (ids of edges long gone). */
export function pruneEdgeMotion(now = performance.now()) {
  if (++motion.checks % PRUNE_EVERY) return;
  for (const [id, rec] of motion.seen) if (now - rec.used > FORGET_MS) motion.seen.delete(id);
}

function installEdgeClock() {
  const changed = () => { for (const listener of listeners) listener(); };
  for (const hook of ["createWall", "updateWall", "deleteWall"]) onLightEvent(hook, "edgeClock.walls", () => { epoch++; changed(); });
  onDefaultWallHeightChanged(() => { epoch++; changed(); });
  // Until Wall Profile publishes its own edge-change signal, this is the one thing Penumbra knows about Slow Doors.
  Hooks.on("slowDoors.edgesChanged", changed);
  onTearDown("edgeClock", () => {
    epoch++;
    motion.seen.clear();
    motion.seeded = false;
  });
}

// handlesMovingEdges: Penumbra copes with edges that change every frame itself, so a door module need not throttle for it.
export const feature = defineFeature({ id: "edgeClock", init: installEdgeClock, api: { handlesMovingEdges: true } });
