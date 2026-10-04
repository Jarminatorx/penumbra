// Test scenes shared by soft-geometry.test.mjs and soft-shader.test.mjs.
// Walls: {ax, ay, bx, by, weight?, oneWay?}. Lights: {x, y, r (bulb), range}.

export const wall = (ax, ay, bx, by, extra = {}) => ({ ax, ay, bx, by, ...extra });

/** Closed rectangle, clockwise on screen. */
export function box(x, y, w, h, extra = {}) {
  return [
    wall(x, y, x + w, y, extra), wall(x + w, y, x + w, y + h, extra),
    wall(x + w, y + h, x, y + h, extra), wall(x, y + h, x, y, extra)
  ];
}

/** Closed regular polygon (a round pillar). */
export function ring(cx, cy, r, n = 24) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const t0 = 2 * Math.PI * i / n, t1 = 2 * Math.PI * (i + 1) / n;
    out.push(wall(cx + r * Math.cos(t0), cy + r * Math.sin(t0), cx + r * Math.cos(t1), cy + r * Math.sin(t1)));
  }
  return out;
}

/** Rectangle with a gap of `gap` px centred in its top side (an open doorway). */
export function room(x, y, w, h, gap) {
  const g0 = x + (w - gap) / 2, g1 = g0 + gap;
  return [
    wall(x, y, g0, y), wall(g1, y, x + w, y),
    wall(x + w, y, x + w, y + h), wall(x + w, y + h, x, y + h), wall(x, y + h, x, y)
  ];
}

export function scenes() {
  return [
    {
      // The reference picture: a round pillar, lights of growing size below it.
      name: "reference: round pillar",
      walls: ring(0, 100, 30),
      lights: [1, 15, 55].map(r => ({ x: 0, y: 0, r, range: 380 })),
      view: { x0: -380, y0: -380, x1: 380, y1: 380 }
    },
    {
      name: "lone walls",
      walls: [wall(-200, -100, 50, -60), wall(120, -150, 160, 40), wall(-120, 80, -40, 120)],
      lights: [{ x: 0, y: 0, r: 25, range: 600 }],
      view: { x0: -600, y0: -600, x1: 600, y1: 600 }
    },
    {
      name: "wall chain (open polyline)",
      walls: [wall(-150, -100, -50, -140), wall(-50, -140, 60, -120), wall(60, -120, 140, -60)],
      lights: [{ x: 0, y: 40, r: 30, range: 700 }],
      view: { x0: -700, y0: -700, x1: 700, y1: 200 }
    },
    {
      name: "square pillar in room",
      walls: [...room(-500, -500, 1000, 1000, 120), ...box(-60, -200, 120, 80)],
      lights: [{ x: 30, y: 150, r: 30, range: 900 }],
      view: { x0: -650, y0: -650, x1: 650, y1: 650 }
    },
    {
      name: "closed room, light outside",
      walls: box(-150, -300, 300, 200),
      lights: [{ x: 0, y: 150, r: 30, range: 900 }],
      view: { x0: -600, y0: -600, x1: 600, y1: 300 }
    },
    {
      name: "L-shaped room, light round corner",
      walls: [
        wall(-400, -400, 0, -400), wall(0, -400, 0, 0), wall(0, 0, 400, 0), wall(400, 0, 400, 300),
        wall(400, 300, -400, 300), wall(-400, 300, -400, -400)
      ],
      lights: [{ x: 250, y: 150, r: 30, range: 900 }],
      view: { x0: -450, y0: -450, x1: 450, y1: 350 }
    },
    {
      name: "two rooms, shared wall",
      walls: [...box(-400, -200, 400, 400), wall(0, -200, 400, -200), wall(400, -200, 400, 200), wall(400, 200, 0, 200)],
      lights: [{ x: -200, y: 0, r: 30, range: 900 }],
      view: { x0: -450, y0: -250, x1: 450, y1: 250 }
    },
    {
      name: "limited walls",
      walls: [wall(-200, -100, 200, -100, { weight: 0.5 }), wall(-100, -200, 300, -200, { weight: 0.5 })],
      lights: [{ x: 0, y: 100, r: 30, range: 700 }],
      view: { x0: -600, y0: -600, x1: 600, y1: 200 },
      // Penumbrae of the two limited walls overlap, which our sum doesn't model exactly.
      meanTol: 0.02
    },
    {
      name: "one-way wall",
      walls: [wall(-200, -100, 200, -100, { oneWay: 1 }), wall(-200, 100, 200, 100, { oneWay: 1 })],
      lights: [{ x: 0, y: 0, r: 30, range: 700 }],
      view: { x0: -600, y0: -600, x1: 600, y1: 600 }
    },
    {
      // Finite shadows: a 60 px wall under a light 150 px up; shadow ends at d·h/(H − h).
      name: "low wall, light above",
      walls: [wall(-120, -100, 120, -100, { topA: 60, topB: 60 })],
      lights: [{ x: 0, y: 100, r: 30, range: 700, z: 150, floor: 0 }],
      view: { x0: -600, y0: -600, x1: 600, y1: 200 }
    },
    {
      // Sloped top (cliff-style), plus a full-height wall beside it.
      name: "sloped low wall + tall wall",
      walls: [wall(-200, -100, 0, -150, { topA: 20, topB: 110 }), wall(80, -120, 220, -60)],
      lights: [{ x: 0, y: 100, r: 30, range: 700, z: 150, floor: 0 }],
      view: { x0: -600, y0: -600, x1: 600, y1: 200 }
    },
    {
      // Low walls around a room the light is in: light spills over them.
      name: "low room, light inside",
      walls: box(-200, -200, 400, 400, { topA: 50, topB: 50 }),
      lights: [{ x: 30, y: 40, r: 30, range: 700, z: 160, floor: 0 }],
      view: { x0: -600, y0: -600, x1: 600, y1: 600 }
    },
    {
      // A low crate (closed loop of low walls): near and far walls overlap in
      // the penumbra and are summed, so it's a little too dark there (known).
      name: "low crate",
      walls: box(-40, -160, 80, 60, { topA: 40, topB: 40 }),
      lights: [{ x: 0, y: 100, r: 30, range: 700, z: 120, floor: 0 }],
      view: { x0: -600, y0: -600, x1: 600, y1: 200 },
      meanTol: 0.02, allowOverDark: true
    },
    {
      // A wall hanging from the ceiling, 60 px above the floor: light passes
      // under it near the wall; the shadow starts further out.
      name: "hanging wall (no top)",
      walls: [wall(-120, -100, 120, -100, { botA: 60, botB: 60 })],
      lights: [{ x: 0, y: 100, r: 30, range: 700, z: 150, floor: 0 }],
      view: { x0: -600, y0: -600, x1: 600, y1: 200 }
    },
    {
      // A screen from 40 to 100 px: a shadow band that starts and ends.
      name: "hanging screen (bottom + top)",
      walls: [wall(-120, -100, 120, -100, { botA: 40, botB: 40, topA: 100, topB: 100 })],
      lights: [{ x: 0, y: 100, r: 30, range: 700, z: 150, floor: 0 }],
      view: { x0: -600, y0: -600, x1: 600, y1: 200 }
    },
    {
      name: "light touching a wall",
      walls: [wall(-300, 0, 300, 0), ...box(150, -250, 60, 60)],
      lights: [{ x: 0, y: 10, r: 40, range: 700 }],
      view: { x0: -600, y0: -600, x1: 600, y1: 300 }
    }
  ];
}
