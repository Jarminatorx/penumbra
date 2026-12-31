// A Flat point light's image at Scale 1, in grid squares.
export const FLAT_SQUARES = 8;
// Half the width of the image's soft edge (centred on it), in blur radii.
export const EDGE_BAND = 1;

// Half extents of one copy of the image in a frame `a` × `b`, by Fit and the image's own shape (w / h), then
// Scale X / Y. Stretch takes the frame's own shape.
export function fittedHalves(a, b, cfg, aspect = 1) {
  let x = a, y = b;
  const ar = aspect > 0 && Number.isFinite(aspect) ? aspect : 1;
  if (cfg?.fit === "fit" || cfg?.fit === "cover") {
    const wide = a / b > ar;   // the frame is wider than the image
    if ((cfg.fit === "fit") === wide) x = b * ar; else y = a / ar;
  }
  return { a: x * (cfg?.scaleX ?? 1), b: y * (cfg?.scaleY ?? 1) };
}

// Offset X / Y move the image by shares of one image along the frame's own axes (X along `u`); Rotation turns it
// round its new middle. Spin and Drift then move it from there (light/gobo/motion.js).
export function placedFrame(frame, cfg) {
  if (!frame || !cfg || (!cfg.offsetX && !cfg.offsetY && !cfg.rotation)) return frame;
  const vx = -frame.uy, vy = frame.ux;
  const cx = frame.cx + cfg.offsetX * 2 * frame.a * frame.ux + cfg.offsetY * 2 * frame.b * vx;
  const cy = frame.cy + cfg.offsetX * 2 * frame.a * frame.uy + cfg.offsetY * 2 * frame.b * vy;
  const r = (cfg.rotation || 0) * Math.PI / 180, c = Math.cos(r), sn = Math.sin(r);
  return { ...frame, cx, cy, ux: frame.ux * c - frame.uy * sn, uy: frame.ux * sn + frame.uy * c };
}

// A spotlight's slide sits square to the beam and is thrown onto the floor by a projective map. Slide coordinates σ
// put the cone's edge at ±1; `k` is px per σ at the pool's middle; `fdir` is the floor direction of its X axis.
// How far past the cone's edge the image reaches at Scale 1. Exactly at the edge, its straight sides cut across the pool.
const SLIDE_FILL = 1.2;
export const UNIT = { x: 0.5, y: 0.5, r: 0.5 };
export function slideFrame(geom, L, k = 1) {
  const A = geom?.frame?.axis, h = geom?.frame?.h, n = geom?.frame?.targetDist;
  if (!A || !(h > 0) || !(n > 0) || !L?.r) return null;
  // The cone's edge is where the beam's light ends, its soft edge included.
  const tan = Math.tan(Math.min(Math.PI / 2 - 0.01, Math.max(0.005, geom.outer)));
  let dx = A[0], dy = A[1];
  const fl = Math.hypot(dx, dy);
  if (fl < 1e-6) { dx = 1; dy = 0; } else { dx /= fl; dy /= fl; }
  const V = [-dy, dx, 0];
  const U = [A[1] * V[2] - A[2] * V[1], A[2] * V[0] - A[0] * V[2], A[0] * V[1] - A[1] * V[0]];
  const row = (X, div) => [2 * L.r * X[0] / div, 2 * L.r * X[1] / div, (-L.r * X[0] - L.r * X[1] - h * X[2]) / div];
  const persp = { s: row(U, tan * n), t: row(V, tan * n), w: row(A, n), lx: L.x, ly: L.y, h, A, U, V, tan };
  return { cx: 0, cy: 0, ux: 1, uy: 0, a: SLIDE_FILL, b: SLIDE_FILL, k, fdir: [dx, dy], persp };
}
// A point on the slide (σ) where it lands on the floor (scene px); null at or past the horizon.
export function slideToFloor(persp, x, y) {
  const { A, U, V, tan, h, lx, ly } = persp;
  const d = [0, 1, 2].map(i => A[i] + tan * (x * U[i] + y * V[i]));
  if (!(d[2] < -1e-6)) return null;
  const t = h / -d[2];
  return { x: lx + t * d[0], y: ly + t * d[1] };
}

// The share of the bulb's width the image's box blur takes: a box blur reads wider than a penumbra of the same width.
export const GOBO_BULB_SHARE = 0.7;
// As from a slide in front of the lamp, the blur widens with the throw: this many squares out it is as wide as the bulb.
// A fixed width would be lost in the picture of a light that reaches far.
export const BULB_THROW = 4;
// The bulb's blur [W, c]: W is the blur at the light's edge in image widths, c the sharp core as 0–1 of the radius.
export function lampBlur(bulb, radiusPx, spanPx, corePx = 0, mult = 1, squarePx = 100) {
  if (!bulb?.px || !(radiusPx > 0) || !(spanPx > 0) || !(mult > 0)) return [0, 0];
  return [mult * GOBO_BULB_SHARE * 2 * bulb.px * Math.max(1, radiusPx / (BULB_THROW * squarePx)) / spanPx, Math.min(1, Math.max(0, (corePx || 0) / radiusPx))];
}
// The blur (image widths) at d (0–1 of the radius) for lampBlur's [W, c]: the shader's ramp.
export function lampBlurAt([W, c], d) {
  if (!(W > 0) || c >= 1) return 0;
  return Math.min(0.5, W * Math.min(1, Math.max(0, (d - c) / (1 - c))));
}

// Omni's core zoom with Drift: doublings per image height drifted out, near the bulb (a fifth of the radius).
export const coreZoom = (outImages, k) => outImages * (k > 0.01 ? Math.atan(k) / k : 1) / (0.2 * Math.LN2);
// Omni's core: images per radius laid flat (the shader's pnGoboCore).
export const coreScale = (copies, k) => Math.sqrt(Math.max(copies, 1) / 1.2566 * (k > 0.01 ? k / Math.atan(k) : 1)) * Math.max(1, (Math.max(copies, 1) / 5) ** 0.44);

// Omni's perspective: the light's reach over its height above the floor. A low lamp throws the image out at a
// slant, stretched towards the edge; a light with no height gets 3.
export function omniStretch(radiusPx, elevation, perUnit) {
  const h = (Number(elevation) || 0) * perUnit;
  if (!(h > 1) || !(radiusPx > 0)) return 3;
  return Math.min(8, Math.max(0.25, radiusPx / h));
}
