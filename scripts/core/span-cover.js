// Two heights closer than this are the same height: it absorbs rounding in sums of scene units.
export const HEIGHT_EPS = 1e-6;

// "none": light passes over or under the wall; "full": it stands from the floor to at least the bulb; "partial": a
// finite shadow. A z of Infinity asks for a wall as tall as the sky.
export function spanCover({ bottom, top }, floor, z) {
  if (bottom >= z - HEIGHT_EPS || top <= floor + HEIGHT_EPS) return "none";
  if (bottom <= floor + HEIGHT_EPS && top >= z - HEIGHT_EPS) return "full";
  return "partial";
}
