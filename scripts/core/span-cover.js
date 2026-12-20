/**
 * How much of a light's height range a wall covers: "none" (light passes over or under all of it), "full" (it
 * stands from the floor to at least the bulb) or "partial" (a finite shadow). z Infinity asks for a wall as tall
 * as the sky. Soft Shadows, Directional and Bounce all decide with this.
 */
export function spanCover({ bottom, top }, floor, z) {
  const EPS = 1e-6;
  if (bottom >= z - EPS || top <= floor + EPS) return "none";
  if (bottom <= floor + EPS && top >= z - EPS) return "full";
  return "partial";
}
