// The big Bounce scene (test/scenes/bounce-big.json, from make-bounce-big.mjs): a cave with a grate and doors, a
// turned room, an L-shaped room, a courtyard, a slit hall, low walls, a sealed room, pillars.
import fs from "node:fs";

export const B = JSON.parse(fs.readFileSync(new URL("./scenes/bounce-big.json", import.meta.url), "utf8"));

const g = B.grid.size;
const P = ([x, y]) => [x * g, y * g];

/** Walls: { ax, ay, bx, by, kind, top (ft), room }. kinds: wall, window, open, closed, low. */
export function bigWalls(layout = B) {
  const out = [];
  const add = (a, b, kind, top, room) => { const [ax, ay] = P(a), [bx, by] = P(b); out.push({ ax, ay, bx, by, kind, top, bottom: 0, room }); };
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  for (const r of layout.rooms) {
    const top = r.court ? layout.courtTop : layout.roomTop;
    for (let i = 0; i < r.outline.length; i++) {
      const a = r.outline[i], b = r.outline[(i + 1) % r.outline.length];
      const cuts = r.openings.filter(o => o.side === i).sort((x, y) => x.t[0] - y.t[0]);
      let t = 0;
      for (const c of cuts) {
        if (c.t[0] > t) add(lerp(a, b, t), lerp(a, b, c.t[0]), "wall", top, r.id);
        if (c.kind === "grate") {
          // Bars: 8 solid bits with window gaps between.
          const n = 15;
          for (let k = 0; k < n; k++) {
            const u0 = c.t[0] + (c.t[1] - c.t[0]) * k / n, u1 = c.t[0] + (c.t[1] - c.t[0]) * (k + 1) / n;
            add(lerp(a, b, u0), lerp(a, b, u1), k % 2 ? "window" : "wall", top, r.id);
          }
        } else add(lerp(a, b, c.t[0]), lerp(a, b, c.t[1]), c.kind, c.kind === "low" ? layout.lowTop : top, r.id);
        t = c.t[1];
      }
      if (t < 1) add(lerp(a, b, t), b, "wall", top, r.id);
    }
    for (const [x, y, s] of r.pillars ?? []) {
      const q = [[x - s / 2, y - s / 2], [x + s / 2, y - s / 2], [x + s / 2, y + s / 2], [x - s / 2, y + s / 2]];
      for (let i = 0; i < 4; i++) add(q[i], q[(i + 1) % 4], "wall", layout.roomTop, r.id);
    }
  }
  for (const [x, y, s] of layout.outside.pillars) {
    const q = [[x - s / 2, y - s / 2], [x + s / 2, y - s / 2], [x + s / 2, y + s / 2], [x - s / 2, y + s / 2]];
    for (let i = 0; i < 4; i++) add(q[i], q[(i + 1) % 4], "wall", layout.roomTop, null);
  }
  for (const [a, b] of layout.outside.walls) add(a, b, "wall", layout.roomTop, null);
  return out;
}
