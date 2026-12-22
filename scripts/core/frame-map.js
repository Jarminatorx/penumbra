/**
 * The affine map from a light's square (centre x, y, radius r: vUvs) to a
 * frame's disc (centre cx, cy; unit axis ux, uy; half extents a along it, b
 * across): { pnProjA: [row0, row1], pnProjB }.
 */
export function projMap({ x, y, r }, { cx, cy, ux, uy, a, b }) {
  const vx = -uy, vy = ux;
  const x0 = x - r - cx, y0 = y - r - cy;
  return {
    pnProjA: new Float32Array([r * ux / a, r * uy / a, r * vx / b, r * vy / b]),
    pnProjB: new Float32Array([0.5 + 0.5 * (ux * x0 + uy * y0) / a, 0.5 + 0.5 * (vx * x0 + vy * y0) / b])
  };
}

/** A spotlight's pool as a frame: its oval's middle, the beam's direction on the floor, its half length and width. */
export function poolFrame(pts, lx, ly, tx, ty) {
  let ux = tx - lx, uy = ty - ly;
  const L = Math.hypot(ux, uy);
  if (L > 1e-6) { ux /= L; uy /= L; } else { ux = 1; uy = 0; }
  const vx = -uy, vy = ux;
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const [px, py] of pts) {
    const u = px * ux + py * uy, v = px * vx + py * vy;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  if (!Number.isFinite(u0)) return null;
  const um = (u0 + u1) / 2, vm = (v0 + v1) / 2;
  return { cx: um * ux + vm * vx, cy: um * uy + vm * vy, ux, uy, a: Math.max(1, (u1 - u0) / 2), b: Math.max(1, (v1 - v0) / 2) };
}
