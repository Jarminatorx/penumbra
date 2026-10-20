// Writes test/scenes/bounce-big.json: a large, deliberately awkward scene for Bounce
// (and Soft Shadows) testing. Run: node test/scenes/make-bounce-big.mjs
// Grid 100 px = 5 ft, padding 0: coordinates are grid squares.
// Opening kinds on an outline side: "window" (light passes, movement doesn't), "grate"
// (bars: alternating solid bits and window gaps), "open" / "closed" (doors), "low" (a wall
// only `lowTop` ft tall: light comes over it, movement doesn't pass).
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const rad = d => d * Math.PI / 180;
/** An irregular polygon round (cx, cy): n points, radius r ± jitter (deterministic). */
function blob(cx, cy, r, n, seed) {
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  return Array.from({ length: n }, (_, i) => {
    const t = rad(360 * i / n + (rnd() - 0.5) * 12);
    const rr = r * (0.8 + 0.4 * rnd());
    return [+(cx + rr * Math.cos(t)).toFixed(2), +(cy + rr * Math.sin(t)).toFixed(2)];
  });
}
/** A rectangle w × h centred at (cx, cy), turned `deg`. */
function box(cx, cy, w, h, deg = 0) {
  const c = Math.cos(rad(deg)), s = Math.sin(rad(deg));
  return [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([x, y]) => [+(cx + x * c - y * s).toFixed(2), +(cy + x * s + y * c).toFixed(2)]);
}
const onSide = (a, b, t0, t1) => [[+(a[0] + (b[0] - a[0]) * t0).toFixed(2), +(a[1] + (b[1] - a[1]) * t0).toFixed(2)], [+(a[0] + (b[0] - a[0]) * t1).toFixed(2), +(a[1] + (b[1] - a[1]) * t1).toFixed(2)]];

const cave = blob(16, 14, 9, 14, 7);
const angled = box(40, 12, 12, 8, 30);
const L = [[50, 24], [66, 24], [66, 30], [56, 30], [56, 42], [50, 42]];
const court = box(30, 34, 12, 10);
const hall = box(10, 38, 16, 4);
const lowRoom = box(56, 6, 10, 7);
const sealed = box(68, 40, 6, 6);

const layout = {
  name: "Penumbra – Bounce big test",
  about: "A large awkward scene: a cave with a grate and doors, a turned room, an L-shaped room (a deep alcove), a courtyard, a long hall with slits, a room with low walls, a sealed room, pillars and freestanding walls outside. Room walls are roofed (1000 ft); the courtyard's are 10 ft; 'low' sides are 5 ft.",
  grid: { size: 100, distance: 5, units: "ft" },
  squares: [72, 48],
  darkness: 0.8,
  roomTop: 1000, courtTop: 10, lowTop: 5,
  rooms: [
    { id: "cave", outline: cave, openings: [
      { side: 1, t: [0.2, 0.8], kind: "grate" },
      { side: 5, t: [0.35, 0.65], kind: "closed" },
      { side: 9, t: [0.4, 0.7], kind: "open" }
    ], expect: "Lit only through the grate (stripes) and the open door: a gentle lift, steady as the light turns; nothing leaks out of the closed door." },
    { id: "angled", outline: angled, openings: [
      { side: 0, t: [0.3, 0.45], kind: "window" }, { side: 2, t: [0.55, 0.7], kind: "window" }, { side: 3, t: [0.4, 0.6], kind: "closed" }
    ], expect: "Turned 30°: windows on two sides; bounce steady." },
    { id: "L", outline: L, openings: [{ side: 1, t: [0.3, 0.7], kind: "window" }], expect: "Lit at the east end only: the far arm (south) round the corner gets less (deep in)." },
    { id: "court", court: true, outline: court, openings: [{ side: 2, t: [0.4, 0.6], kind: "open" }], pillars: [[30, 34, 1.2]], expect: "Open to the sky: lit from above; some lift (less than a roofed room)." },
    { id: "hall", outline: hall, openings: [
      { side: 0, t: [0.15, 0.2], kind: "window" }, { side: 0, t: [0.45, 0.5], kind: "window" }, { side: 0, t: [0.75, 0.8], kind: "window" },
      { side: 1, t: [0.2, 0.8], kind: "open" }, { side: 3, t: [0.2, 0.8], kind: "open" }
    ], expect: "Slits and open ends: patches under the slits, a little lift." },
    { id: "low", outline: lowRoom, openings: [{ side: 2, t: [0, 1], kind: "low" }], expect: "One low side: light comes over it; the room counts as a room." },
    { id: "sealed", outline: sealed, openings: [{ side: 0, t: [0.4, 0.6], kind: "closed" }], expect: "Sealed (a closed door): no bounce from outside lights, ever." }
  ],
  outside: {
    pillars: [[46, 36, 0.6], [44, 40, 0.6], [62, 16, 0.8], [26, 4, 0.6], [6, 28, 0.7]],
    walls: [[[34, 22], [44, 26]], [[60, 44], [70, 34]], [[2, 2], [8, 6]]]
  },
  lights: {
    directional: { x: 36, y: 46, rotation: 180, altitude: 45 },
    spot: { x: 18, y: 8, elevation: 30, target: [14, 16], cone: 36, penumbra: 10 },
    points: [
      { id: "alcove", x: 63, y: 27, elevation: 5, dim: 6, bright: 2 },
      { id: "above", x: 27, y: 32, elevation: 50, dim: 12, bright: 6 },
      { id: "hall", x: 10, y: 38, elevation: 5, dim: 5, bright: 2 },
      { id: "sealed", x: 68, y: 40, elevation: 5, dim: 2.5, bright: 1 }
    ]
  }
};
for (const r of layout.rooms) for (const o of r.openings) { const a = r.outline[o.side], b = r.outline[(o.side + 1) % r.outline.length]; o.at = onSide(a, b, o.t[0], o.t[1]); }

const out = fileURLToPath(new URL("./bounce-big.json", import.meta.url));
fs.writeFileSync(out, JSON.stringify(layout, null, 1));
console.log(`wrote ${out}`);
