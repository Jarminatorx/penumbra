// Test scenes shared by test/unit/soft-geometry.test.js and test/render/soft-shader.test.js.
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


/**
 * A directional light as the mask sees it: a bulb far away (D px) in the
 * direction `toLight` (degrees, 0 = east, 90 = south), its radius D·tan(size),
 * its height D·tan(altitude) above the floor (no altitude: heights off).
 */
export function directional(view, toLight, { altitude = null, size = 1, D = 1e6 } = {}) {
  const cx = (view.x0 + view.x1) / 2, cy = (view.y0 + view.y1) / 2, t = toLight * Math.PI / 180;
  const light = { x: cx + D * Math.cos(t), y: cy + D * Math.sin(t), r: D * Math.tan(size * Math.PI / 180), range: D + 4000, far: true, dir: [Math.cos(t), Math.sin(t), D] };
  if (altitude != null) Object.assign(light, { z: D * Math.tan(altitude * Math.PI / 180), floor: 0 });
  return light;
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
      // Directional: light from the west-north-west, 1° disc. A closed building
      // is dark inside; pillars and lone walls cast parallel shadows whose
      // penumbrae widen with distance.
      name: "directional: pillar, wall, building",
      walls: [...ring(-150, -50, 40), wall(50, -250, 150, -150), ...box(100, 50, 160, 120)],
      lights: [directional({ x0: -400, y0: -400, x1: 400, y1: 400 }, 200, { size: 1 })],
      view: { x0: -400, y0: -400, x1: 400, y1: 400 }
    },
    {
      // Directional at 45°: low walls (60 px tops) cast 60 px shadows; a
      // hanging screen (40–100 px) casts a band from 40 to 100 px behind it.
      name: "directional: low walls at 45°",
      walls: [wall(-250, -100, -50, -100, { topA: 60, topB: 60 }), wall(50, -100, 250, -100, { botA: 40, botB: 40, topA: 100, topB: 100 }), ...box(-60, 100, 120, 80, { topA: 30, topB: 30 })],
      lights: [directional({ x0: -400, y0: -400, x1: 400, y1: 400 }, 90, { altitude: 45, size: 2 })],
      view: { x0: -400, y0: -400, x1: 400, y1: 400 },
      // The low box: near and far walls summed in the penumbra (as "low crate").
      meanTol: 0.02, allowOverDark: true
    },
    {
      name: "directional: steep light (80°), big disc",
      walls: [wall(-250, 0, 250, 0, { topA: 200, topB: 200 }), ...ring(0, -200, 50).map(w => ({ ...w, topA: 120, topB: 120 }))],
      lights: [directional({ x0: -400, y0: -400, x1: 400, y1: 400 }, 300, { altitude: 80, size: 4 })],
      view: { x0: -400, y0: -400, x1: 400, y1: 400 },
      meanTol: 0.02, allowOverDark: true
    },
    {
      name: "light touching a wall",
      walls: [wall(-300, 0, 300, 0), ...box(150, -250, 60, 60)],
      lights: [{ x: 0, y: 10, r: 40, range: 700 }],
      view: { x0: -600, y0: -600, x1: 600, y1: 300 }
    }
  ];
}
