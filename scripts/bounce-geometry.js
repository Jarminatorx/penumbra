/**
 * Penumbra – Bounce: pure geometry and colour maths.
 *
 * PURE: no Foundry globals, no DOM, no canvas. Clipper (clipper-lib, Foundry's
 * ClipperLib global) is passed in where it's needed. Node-tested
 * (test/bounce-geometry.test.mjs).
 *
 * The idea (see NOTES "Bounce"): sunlight that comes in through an opening
 * (a window, an open door) lands on the floor; that patch lights the room it's
 * in a little. "The room" is what can be reached from just inside the opening
 * without crossing a wall (a movement sweep: windows stop it, open doors
 * don't). The lift grows with the share of the room the sun covers and with
 * how light the floor is, and is tinted by the floor.
 */

export const DEFAULTS = { on: false, strength: 1, tint: "floor" };

/** Polygon area (absolute), flat [x0, y0, x1, y1, …]. */
export function polygonArea(flat) {
  let a = 0;
  for (let i = 0, j = flat.length - 2; i < flat.length; j = i, i += 2) a += flat[j] * flat[i + 1] - flat[i] * flat[j + 1];
  return Math.abs(a) / 2;
}

/** Area-weighted centroid of a flat polygon (its first vertex if degenerate). */
export function polygonCentroid(flat) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = flat.length - 2; i < flat.length; j = i, i += 2) {
    const f = flat[j] * flat[i + 1] - flat[i] * flat[j + 1];
    a += f; cx += (flat[j] + flat[i]) * f; cy += (flat[j + 1] + flat[i + 1]) * f;
  }
  if (Math.abs(a) < 1e-9) return { x: flat[0] ?? 0, y: flat[1] ?? 0 };
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

/** Even-odd point in flat polygon. */
export function pointInPolygon(flat, x, y) {
  let inside = false;
  for (let i = 0, j = flat.length - 2; i < flat.length; j = i, i += 2) {
    const xi = flat[i], yi = flat[i + 1], xj = flat[j], yj = flat[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Openings the light comes in through. `openings`: segments {ax, ay, bx, by,
 * id}; `travel`: unit vector of the light's travel; `isLit(x, y)`: is that
 * point in the light's lit area. An opening counts if it isn't (nearly)
 * parallel to the light and the light is on both sides of it, i.e. passes.
 * @returns {{id, inner: {x, y}, outer: {x, y}, width: number}[]}  inner: just past it, in the light's direction.
 */
export function litOpenings(openings, travel, isLit, { eps = 4, minFacing = 0.15 } = {}) {
  const out = [];
  for (const o of openings) {
    const ex = o.bx - o.ax, ey = o.by - o.ay, len = Math.hypot(ex, ey);
    if (!(len > 1e-6)) continue;
    let nx = -ey / len, ny = ex / len;
    const facing = nx * travel.x + ny * travel.y;
    if (Math.abs(facing) < minFacing) continue;
    if (facing < 0) { nx = -nx; ny = -ny; }
    const mx = (o.ax + o.bx) / 2, my = (o.ay + o.by) / 2;
    const inner = { x: mx + nx * eps, y: my + ny * eps }, outer = { x: mx - nx * eps, y: my - ny * eps };
    if (isLit(outer.x, outer.y) && isLit(inner.x, inner.y)) out.push({ id: o.id, inner, outer, width: len });
  }
  return out;
}

/**
 * Is a sweep polygon closed off (a room) rather than open (outdoors)? A sweep
 * limited to `radius` that reaches its limit along a good part of its outline
 * isn't enclosed. Measured as the share of the outline's length lying on the
 * limit circle.
 */
export function isEnclosed(flat, origin, radius, { tol = 0.01, maxOpen = 0.1 } = {}) {
  if (!(flat?.length >= 6) || !(radius > 0)) return false;
  let onLimit = 0, total = 0;
  const atLimit = (x, y) => Math.abs(Math.hypot(x - origin.x, y - origin.y) - radius) <= radius * tol;
  for (let i = 0, j = flat.length - 2; i < flat.length; j = i, i += 2) {
    const len = Math.hypot(flat[i] - flat[j], flat[i + 1] - flat[j + 1]);
    total += len;
    if (atLimit(flat[i], flat[i + 1]) && atLimit(flat[j], flat[j + 1])) onLimit += len;
  }
  return total > 0 && onLimit / total <= maxOpen;
}

/** Relative luminance of an [r, g, b] colour (0–1). */
export function luminance([r, g, b]) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * How much a room is lifted (0–1, a share of the light's own brightness).
 * Half the room in sun (or more) gives the full `strength`; a light floor
 * bounces more than a dark one.
 */
export function liftAmount({ litArea, roomArea, albedo = 0.5, strength = DEFAULTS.strength }) {
  if (!(roomArea > 0) || !(litArea > 0)) return 0;
  const share = Math.min(1, litArea / roomArea);
  const lift = strength * Math.min(1, 2 * share) * (0.35 + 0.65 * Math.min(1, Math.max(0, albedo)));
  return Math.min(1, Math.max(0, lift));
}

/**
 * The bounce's colour: the light's colour, through the floor's hue (its
 * brightness normalised, so a dark floor tints but doesn't darken; how much
 * comes from albedo), partly desaturated so it stays a tint. mode "light":
 * the light's colour only.
 */
export function bounceTint(floor, light = [1, 1, 1], mode = "floor", { saturation = 0.6 } = {}) {
  if (mode !== "floor" || !floor) return [...light];
  const m = Math.max(floor[0], floor[1], floor[2], 1e-3);
  return floor.map((c, i) => (1 - saturation + saturation * (c / m)) * light[i]);
}

/**
 * Intersection of two flat polygons, as a list of flat polygons (Clipper;
 * 0.01 px precision). Empty if they don't overlap or Clipper is missing.
 */
export function intersect(a, b, Clipper) {
  if (!Clipper || !(a?.length >= 6) || !(b?.length >= 6)) return [];
  const SC = 100;
  const toPath = flat => {
    const p = [];
    for (let i = 0; i + 1 < flat.length; i += 2) p.push({ X: Math.round(flat[i] * SC), Y: Math.round(flat[i + 1] * SC) });
    if (!Clipper.Clipper.Orientation(p)) p.reverse();
    return p;
  };
  const NZ = Clipper.PolyFillType.pftNonZero;
  const c = new Clipper.Clipper();
  c.AddPath(toPath(a), Clipper.PolyType.ptSubject, true);
  c.AddPath(toPath(b), Clipper.PolyType.ptClip, true);
  const sol = new Clipper.Paths();
  c.Execute(Clipper.ClipType.ctIntersection, sol, NZ, NZ);
  return sol.map(p => p.flatMap(q => [q.X / SC, q.Y / SC])).filter(f => f.length >= 6);
}

/** The largest of several flat polygons (null if none). */
export function largest(polys) {
  let best = null, area = 0;
  for (const p of polys ?? []) {
    const a = polygonArea(p);
    if (a > area) { best = p; area = a; }
  }
  return best;
}

/**
 * Plan the bounce for one light. Inputs are plain data (the Foundry side
 * gathers them):
 * - lit: flat polygon the light reaches; travel: unit vector of its travel
 * - openings: segments the light may pass through (windows, open doors)
 * - roomFrom(point): the sweep polygon (flat) from a point, limited to `radius`
 * - floorAt(flatPolygon): [r, g, b] 0–1 of the floor under it (or null)
 * - cfg: { strength, tint }, lightColor [r, g, b]
 * Returns one entry per room the light gets into:
 * { room, patch, origin, litArea, roomArea, albedo, lift, tint, radius, openings }.
 */
export function planBounce({ lit, travel, openings, roomFrom, radius, floorAt, cfg, lightColor = [1, 1, 1], Clipper, minLift = 0.01 }) {
  const isLit = (x, y) => pointInPolygon(lit, x, y);
  const rooms = [];
  for (const o of litOpenings(openings, travel, isLit)) {
    const known = rooms.find(r => pointInPolygon(r.room, o.inner.x, o.inner.y));
    if (known) { known.openings.push(o.id); continue; }
    const room = roomFrom(o.inner);
    if (!(room?.length >= 6)) continue;
    const entry = { room, openings: [o.id], enclosed: isEnclosed(room, o.inner, radius) };
    rooms.push(entry);
  }
  const out = [];
  for (const r of rooms) {
    if (!r.enclosed) continue;
    const pieces = intersect(lit, r.room, Clipper);
    const litArea = pieces.reduce((s, p) => s + polygonArea(p), 0);
    const roomArea = polygonArea(r.room);
    const patch = largest(pieces);
    if (!patch) continue;
    const floor = floorAt?.(patch) ?? null;
    const albedo = floor ? luminance(floor) : 0.5;
    const lift = liftAmount({ litArea, roomArea, albedo, strength: cfg.strength });
    if (lift < minLift) continue;
    const origin = polygonCentroid(patch);
    if (!pointInPolygon(r.room, origin.x, origin.y)) { origin.x = patch[0]; origin.y = patch[1]; }
    let reach = 0;
    for (let i = 0; i < r.room.length; i += 2) reach = Math.max(reach, Math.hypot(r.room[i] - origin.x, r.room[i + 1] - origin.y));
    out.push({
      room: r.room, patch, origin, litArea, roomArea, albedo, lift,
      tint: bounceTint(floor, lightColor, cfg.tint), floor, radius: reach, openings: r.openings,
      // Soft edges: a bulb about the size of the patch.
      bulb: Math.sqrt(litArea / Math.PI)
    });
  }
  return out;
}
