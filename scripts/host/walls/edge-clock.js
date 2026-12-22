import { MODULE_ID } from "../../core/ids.js";
import { defineFeature } from "../lifecycle/feature.js";
import { registerLightEdgeReader } from "./heights.js";

// An edge added or moved in the last MOVING_MS counts as moving, so a door animating each frame leaves the static wall signatures alone.
export const MOVING_MS = 500;
const FORGET_MS = 30000;
const PRUNE_EVERY = 500;

let epoch = 0;
const motion = { seen: new Map(), seeded: false, checks: 0, lastMoved: -Infinity };
const listeners = new Set();

const edgeShape = e => `${e.a.x},${e.a.y},${e.b.x},${e.b.y},${e.light ?? ""},${e.direction ?? ""}`;

const placeOf = (e, at, used) => ({ ax: e.a.x, ay: e.a.y, bx: e.b.x, by: e.b.y, light: e.light, direction: e.direction, at, used });
const samePlace = (rec, e) => rec.ax === e.a.x && rec.ay === e.a.y && rec.bx === e.b.x && rec.by === e.b.y
  && rec.light === e.light && rec.direction === e.direction;

// Advances when a wall may act differently with its edge unchanged (its document, Default Wall Height, a new canvas).
export const wallEpoch = () => epoch;

// The performance.now() time isDynamicEdge last met an edge that moved or appeared; -Infinity for never.
export const edgesMovedAt = () => motion.lastMoved;

// Calls listener when a wall document, Default Wall Height or an edge registered with Wall Profile changes.
export function onWallsChanged(listener) {
  listeners.add(listener);
}

// Counts every edge on the canvas as static from now.
export function settleEdges() {
  motion.seen.clear();
  motion.lastMoved = -Infinity;
  const now = performance.now();
  for (const e of canvas?.edges?.values?.() ?? []) if (e?.a && e?.b) motion.seen.set(e.id ?? edgeShape(e), placeOf(e, -Infinity, now));
  motion.seeded = true;
}

export function isDynamicEdge(edge, now = performance.now()) {
  if (!edge?.a || !edge?.b) return false;
  if (!motion.seeded) settleEdges();
  const id = edge.id ?? edgeShape(edge);
  const rec = motion.seen.get(id);
  if (!rec || !samePlace(rec, edge)) {
    motion.seen.set(id, placeOf(edge, now, now));
    motion.lastMoved = now;
    return true;
  }
  rec.used = now;
  return now - rec.at < MOVING_MS;
}

// Forgets edges unseen for FORGET_MS (ids of edges long gone).
export function pruneEdgeMotion(now = performance.now()) {
  if (++motion.checks % PRUNE_EVERY) return;
  for (const [id, rec] of motion.seen) if (now - rec.used > FORGET_MS) motion.seen.delete(id);
}

function installEdgeClock(host) {
  const changed = () => { for (const listener of listeners) listener(); };
  for (const hook of ["createWall", "updateWall", "deleteWall"]) host.onLightEvent(hook, "edgeClock.walls", () => { epoch++; changed(); });
  host.onDefaultWallHeightChanged(() => { epoch++; changed(); });
  host.onEdgesChanged(changed);
  // At setup: Wall Profile's api is attached by then, and Foundry draws the first scene, doors and all, before ready.
  Hooks.once("setup", () => registerLightEdgeReader(MODULE_ID));
  host.onTearDown("edgeClock", () => {
    epoch++;
    motion.seen.clear();
    motion.seeded = false;
  });
}

// handlesMovingEdges tells a door module it need not throttle its edge changes for Penumbra.
export const feature = defineFeature({
  id: "edgeClock",
  init: installEdgeClock,
  api: { handlesMovingEdges: true }
});
