import { HEIGHT_EPS } from "../span-cover.js";

// Walls on uneven ground, for shadow maths that knows one level floor. A wall's shadow ends where the ray over its top
// meets the ground just behind it, not the light's floor. So each end gets the top (and bottom) whose shadow over the
// light's floor is as long. A shadow keeps one slope over its whole length: ground further off isn't asked.

// How far in from its ends a wall asks for the ground, as a share of its length: corners lie over the edges of things.
const IN = 0.1;

// The height that stands to the light's floor as h does to the ground g: the ray from the bulb over it lands as far out.
const inFrame = (h, g, { z, floor }) => z - (z - h) * (z - floor) / Math.max(z - g, HEIGHT_EPS);

// wall: { ax, ay, bx, by, bottom, top }; light: { x, y, z, floor }, z above floor; ground: (x, y) → height;
// beside: how far from the wall its ground is asked for, in px; slack: two heights nearer than this are one.
// { topA, topB, botA, botB }: ±Infinity where the wall is whole. Null for a wall the light passes over or under.
export function spanOnGround({ ax, ay, bx, by, bottom, top }, light, ground, { beside, slack }) {
  const ex = bx - ax, ey = by - ay, length = Math.hypot(ex, ey) || 1;
  let nx = -ey / length * beside, ny = ex / length * beside;
  if ((light.x - ax) * nx + (light.y - ay) * ny > 0) { nx = -nx; ny = -ny; }   // away from the light
  const at = (t, side) => {
    const g = ground(ax + ex * t + nx * side, ay + ey * t + ny * side);
    return Math.abs(g - light.floor) < slack ? light.floor : g;
  };
  const behindA = at(IN, 1), behindB = at(1 - IN, 1);
  if (bottom >= light.z - HEIGHT_EPS || top <= Math.min(behindA, behindB) + HEIGHT_EPS) return null;
  const whole = top >= light.z - HEIGHT_EPS;
  // On the ground on either side: at a cliff's foot or edge no light passes under it.
  const stands = bottom <= Math.max(behindA, behindB, at(IN, -1), at(1 - IN, -1)) + slack;
  const topOver = g => (whole ? Infinity : Math.max(light.floor, inFrame(top, g, light)));
  const bottomOver = g => (stands ? -Infinity : inFrame(bottom, g, light));
  return { topA: topOver(behindA), topB: topOver(behindB), botA: bottomOver(behindA), botB: bottomOver(behindB) };
}

// A height over the ground g as the same maths takes it: for a token that stands there.
export const heightOnGround = (h, g, light) => inFrame(h, g, light);
