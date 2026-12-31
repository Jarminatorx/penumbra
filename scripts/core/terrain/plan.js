// How the shadow of the ground under a far light is worked out. All lengths are px.
//
// For each point, S is the height that ground towards the light lifts a ray to: the most, over every distance t, of the
// ground there less t × tan(altitude). A point lower than S is in shadow. S for 4n cells comes from S for n cells looked up
// at four places, so five passes reach a thousand cells. It is found for the lowest and the highest part of the light's
// disc: between the two a point sees part of the disc, which is the soft edge. The disc is cut into upright slices, each
// with a direction of its own, so the edges along the light are soft too.

const RAD = Math.PI / 180;
// Below this a shadow runs over the whole scene.
const LOWEST = 0.5, HIGHEST = 89.5;

const slope = deg => Math.tan(Math.min(HIGHEST, Math.max(LOWEST, deg)) * RAD);

// The disc's slices: { turn (radians off the light's direction), low, high (slopes of its lower and upper end), weight }.
// size is the disc's radius in degrees. An even number, for each texture holds two.
export function discSlices(altitude, size, most) {
  const n = Math.min(most, 2 * Math.max(1, Math.ceil(size * 1.2)));
  const slices = [];
  for (let i = 0; i < n; i++) {
    const off = size * ((2 * i + 1) / n - 1), half = Math.sqrt(size * size - off * off);
    // Near the zenith a small step across the disc is a wide turn on the ground.
    slices.push({ turn: off * RAD / Math.max(0.2, Math.cos(altitude * RAD)), low: slope(altitude - half), high: slope(altitude + half), weight: half });
  }
  const sum = slices.reduce((t, s) => t + s.weight, 0);
  for (const s of slices) s.weight = sum > 0 ? s.weight / sum : 1 / n;
  return slices;
}

// The part of the scene the ground can shade, as cells, and passes: its longest shadow is 2^passes cells.
// field: { x0, y0, cell, cols, rows }; rise: how far its top stands over its lowest shaded ground; toLight: a unit vector;
// scene: [x, y, w, h].
export function shadowArea(field, rise, toLight, slices, scene, maxCells, maxSide) {
  const right = field.x0 + field.cols * field.cell, bottom = field.y0 + field.rows * field.cell;
  const lowest = Math.min(...slices.map(s => s.low)), widest = Math.max(...slices.map(s => Math.abs(s.turn)));
  const reach = Math.min(rise / lowest, Math.hypot(Math.max(right, scene[0] + scene[2]) - Math.min(field.x0, scene[0]), Math.max(bottom, scene[1] + scene[3]) - Math.min(field.y0, scene[1])));
  const side = reach * Math.sin(Math.min(widest, Math.PI / 2)), dx = -toLight[0] * reach, dy = -toLight[1] * reach;
  // The area ends with the scene, but holds all of the ground: what lies outside the scene still casts into it.
  const x0 = Math.min(field.x0, Math.max(field.x0 + Math.min(0, dx) - side, scene[0]));
  const y0 = Math.min(field.y0, Math.max(field.y0 + Math.min(0, dy) - side, scene[1]));
  const x1 = Math.max(right, Math.min(right + Math.max(0, dx) + side, scene[0] + scene[2]));
  const y1 = Math.max(bottom, Math.min(bottom + Math.max(0, dy) + side, scene[1] + scene[3]));
  const w = x1 - x0, h = y1 - y0;
  const cell = Math.max(field.cell, Math.sqrt(w * h / maxCells), w / maxSide, h / maxSide);
  return { x0, y0, cell, cols: Math.max(1, Math.ceil(w / cell - 1e-6)), rows: Math.max(1, Math.ceil(h / cell - 1e-6)), passes: Math.max(1, Math.ceil(Math.log2(Math.max(2, reach / cell)))) };
}
