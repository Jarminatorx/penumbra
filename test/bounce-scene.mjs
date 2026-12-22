// The Bounce test scene (test/scenes/bounce-test.json) and stand-ins for Foundry's walls and sweep, shared by the
// unit and render suites.
import fs from "node:fs";

export const L = JSON.parse(fs.readFileSync(new URL("./scenes/bounce-test.json", import.meta.url), "utf8"));

/** The scene's walls as segments with senses (as the macro builds them). */
export function sceneWalls(layout = L, { doorOpen = true } = {}) {
  const g = layout.grid.size, walls = [];
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const span = (a, b, p, q) => {
    const cross = (u, v, w) => (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]);
    if (Math.abs(cross(a, b, p)) > 1e-6 || Math.abs(cross(a, b, q)) > 1e-6) return null;
    const len2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
    const t = r => ((r[0] - a[0]) * (b[0] - a[0]) + (r[1] - a[1]) * (b[1] - a[1])) / len2;
    const t0 = Math.min(t(p), t(q)), t1 = Math.max(t(p), t(q));
    return t1 > 1e-6 && t0 < 1 - 1e-6 ? [Math.max(0, t0), Math.min(1, t1)] : null;
  };
  let top = Infinity;
  const add = (a, b, kind, id) => walls.push({ ax: a[0] * g, ay: a[1] * g, bx: b[0] * g, by: b[1] * g, kind, id, bottom: 0, top });
  for (const r of layout.rooms) {
    top = r.court ? layout.courtTop : layout.roomTop;
    const openings = [...(r.windows ?? []).map(w => [w[0], w[1], "window"]), ...(r.doors ?? []).map(d => [d[0], d[1], doorOpen && d[2] === "open" ? "open" : "door"])];
    for (let i = 0; i < r.outline.length; i++) {
      const a = r.outline[i], b = r.outline[(i + 1) % r.outline.length];
      const cuts = openings.map(o => ({ s: span(a, b, o[0], o[1]), kind: o[2] })).filter(c => c.s).sort((x, y) => x.s[0] - y.s[0]);
      let t = 0;
      for (const c of cuts) {
        if (c.s[0] > t) add(lerp(a, b, t), lerp(a, b, c.s[0]), "wall", `${r.id}${i}`);
        add(lerp(a, b, c.s[0]), lerp(a, b, c.s[1]), c.kind, `${r.id}${i}${c.kind}`);
        t = c.s[1];
      }
      if (t < 1) add(lerp(a, b, t), b, "wall", `${r.id}${i}`);
    }
    for (const [a, b] of r.corridor?.walls ?? []) add(a, b, "wall", `${r.id}c`);
  }
  return walls;
}

/** Visibility polygon from a point by ray casting (stand-in for Foundry's sweep). */
export function raySweep(o, segs, radius, rays = 1440) {
  const pts = [];
  for (let k = 0; k < rays; k++) {
    const t = (2 * Math.PI * k) / rays, dx = Math.cos(t), dy = Math.sin(t);
    let best = radius;
    for (const s of segs) {
      const ex = s.bx - s.ax, ey = s.by - s.ay, den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const ax = s.ax - o.x, ay = s.ay - o.y;
      const d = (ax * ey - ay * ex) / den, u = (ax * dy - ay * dx) / den;
      if (d > 1e-6 && u >= 0 && u <= 1 && d < best) best = d;
    }
    pts.push(o.x + best * dx, o.y + best * dy);
  }
  return pts;
}
