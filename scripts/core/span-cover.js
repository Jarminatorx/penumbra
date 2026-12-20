/** Two heights closer than this are the same height: it absorbs rounding in sums of scene units. */
export const HEIGHT_EPS = 1e-6;

/**
 * How much of a light's height range a wall covers: "none" (light passes over or under all of it), "full" (it
 * stands from the floor to at least the bulb) or "partial" (a finite shadow). z Infinity asks for a wall as tall
 * as the sky. Soft Shadows, Directional and Bounce all decide with this.
 */
export function spanCover({ bottom, top }, floor, z) {
  if (bottom >= z - HEIGHT_EPS || top <= floor + HEIGHT_EPS) return "none";
  if (bottom <= floor + HEIGHT_EPS && top >= z - HEIGHT_EPS) return "full";
  return "partial";
}
