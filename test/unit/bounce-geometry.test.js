// scripts/bounce-geometry.js on the Bounce test scene. The light's lit area comes from Directional's own
// parallelLitPolygon; the rooms from a simple ray-cast stand-in for Foundry's movement sweep.
import { createRequire } from "node:module";
import { beforeAll, describe, expect, test } from "vitest";
import * as geo from "../../scripts/bounce-geometry.js";
import { parallelLitPolygon } from "../../scripts/directional-geometry.js";
import { L, planScene, raySweep, roomOf } from "../bounce-scene.mjs";

const require = createRequire(import.meta.url);
const Clipper = require("clipper-lib");
const segs = list => list.map(([ax, ay, bx, by]) => ({ ax, ay, bx, by }));
const sq = [0, 0, 100, 0, 100, 100, 0, 100];

describe("basics", () => {
  test("area", () => {
    expect(geo.polygonArea([0, 0, 10, 0, 10, 10, 0, 10])).toBe(100);
  });
  test("centroid", () => {
    expect(geo.polygonCentroid([0, 0, 10, 0, 10, 10, 0, 10])).toMatchObject({ x: 5, y: 5 });
  });
});

describe("enclosure", () => {
  const box = segs([[0, 0, 100, 0], [100, 0, 100, 100], [100, 100, 0, 100], [0, 100, 0, 0]]);
  test("open ground isn't enclosed", () => {
    expect(geo.isEnclosed(raySweep({ x: 50, y: 50 }, [], 500), { x: 50, y: 50 }, 500)).toBe(false);
  });
  test("a closed box is enclosed", () => {
    expect(geo.isEnclosed(raySweep({ x: 50, y: 50 }, box, 500), { x: 50, y: 50 }, 500)).toBe(true);
  });
  test("…unless it's the scene's own edge", () => {
    expect(geo.isEnclosed(raySweep({ x: 50, y: 50 }, box, 500), { x: 50, y: 50 }, 500, { x: 0, y: 0, width: 100, height: 100 })).toBe(false);
  });
  test("…or the padding beyond it (a sweep stopped by the canvas's outer edge)", () => {
    // Foundry's sweep is bounded by the canvas's outer edge (the padding), not the scene's: still open ground.
    const outer = segs([[-60, -60, 160, -60], [160, -60, 160, 160], [160, 160, -60, 160], [-60, 160, -60, -60]]);
    expect(geo.isEnclosed(raySweep({ x: 50, y: 50 }, outer, 500), { x: 50, y: 50 }, 500, { x: 0, y: 0, width: 100, height: 100 })).toBe(false);
  });
  test("a long closed hall bounces from anywhere, about equally: no on / off", () => {
    // Reach 500 in a hall 900 long: a sweep from its middle closes, from one end it doesn't. The answer must not depend
    // on where the sweep started (Bounce flipped a whole cave on and off as a spotlight moved a little).
    const hall = segs([[0, 0, 900, 0], [900, 0, 900, 100], [900, 100, 0, 100], [0, 100, 0, 0]]);
    const weight = x => {
      const lit = [[x - 20, 30, x + 20, 30, x + 20, 70, x - 20, 70]];
      return geo.litRooms({ lit, walls: [], regions: [], roomFrom: p => raySweep(p, hall, 500), radius: 500, sceneRect: null, Clipper })[0]?.weight ?? 0;
    };
    const middle = weight(450), end = weight(50);
    expect(middle).toBeGreaterThan(0.9);
    expect(end).toBeGreaterThan(0.8);
    expect(Math.abs(middle - end)).toBeLessThan(0.2);
  });
  test("open ground: none; a room with one side open: little", () => {
    const threeSides = segs([[0, 0, 300, 0], [300, 0, 300, 300], [300, 300, 0, 300]]);
    expect(geo.enclosureWeight(raySweep({ x: 150, y: 150 }, [], 500), { x: 150, y: 150 }, 500)).toBe(0);
    expect(geo.enclosureWeight(raySweep({ x: 150, y: 150 }, threeSides, 500), { x: 150, y: 150 }, 500)).toBeLessThan(0.5);
  });
  test("with walls known: open ground beside a few walls none, a closed room full", () => {
    // The sightline polygon's sides past the walls' corners are rays, not walls.
    const few = segs([[100, 100, 200, 100], [250, 300, 250, 400]]);
    const room = segs([[0, 0, 300, 0], [300, 0, 300, 300], [300, 300, 0, 300], [0, 300, 0, 0]]);
    expect(geo.enclosureWeight(raySweep({ x: 150, y: 200 }, few, 500), { x: 150, y: 200 }, 500, null, { walls: few })).toBe(0);
    expect(geo.enclosureWeight(raySweep({ x: 150, y: 150 }, room, 1000), { x: 150, y: 150 }, 1000, null, { walls: room })).toBeGreaterThan(0.99);
  });
  test("widest span", () => {
    expect(geo.polyDiameter([0, 0, 300, 0, 300, 400, 0, 400, 150, 200])).toBe(500);
  });
  test("a sliver of light still finds its room", () => {
    const room = segs([[0, 0, 300, 0], [300, 0, 300, 300], [300, 300, 0, 300], [0, 300, 0, 0]]);
    const sliver = [[10, 10, 290, 10, 290, 11, 10, 11]];
    expect(geo.litRooms({ lit: sliver, walls: [], regions: [], roomFrom: p => raySweep(p, room, 500), radius: 500, sceneRect: null, minArea: 100 / 64, Clipper })).toHaveLength(1);
  });
});

describe("pieces", () => {
  const ring = geo.pieces(geo.clip("difference", [sq], [[25, 25, 75, 25, 75, 75, 25, 75]], Clipper));
  test("pieces: a ring is one piece with a hole", () => {
    expect(ring).toHaveLength(1);
    expect(ring[0].holes).toHaveLength(1);
    expect(Math.abs(ring[0].area - 7500)).toBeLessThan(1);
  });
  test("interior point avoids the hole", () => {
    const ip = geo.interiorPoint(ring[0].outer, ring[0].holes);
    expect(geo.pointInPolygon([25, 25, 75, 25, 75, 75, 25, 75], ip.x, ip.y)).toBe(false);
    expect(geo.pointInPolygon(sq, ip.x, ip.y)).toBe(true);
  });
});

describe("lift", () => {
  test("no light, no lift", () => {
    expect(geo.liftAmount({ litArea: 0, roomArea: 100 })).toBe(0);
  });
  test("half the room in light, white floor: full strength", () => {
    expect(geo.liftAmount({ litArea: 50, roomArea: 100, albedo: 1, strength: 1 })).toBe(1);
  });
  test("toe raises the low end: toe + (1 − toe) × lift", () => {
    const lo = geo.liftAmount({ litArea: 5, roomArea: 100, albedo: 0.3, strength: 1 });
    expect(Math.abs(geo.liftAmount({ litArea: 5, roomArea: 100, albedo: 0.3, strength: 1, toe: 0.2 }) - (0.2 + 0.8 * lo))).toBeLessThan(1e-12);
  });
  test("strength above 1 pushes a faint room up", () => {
    expect(geo.liftAmount({ litArea: 5, roomArea: 100, strength: 5 })).toBeGreaterThan(geo.liftAmount({ litArea: 5, roomArea: 100, strength: 1 }));
  });
});

describe("tint", () => {
  const red = [0.5, 0.2, 0.2];
  const t1 = geo.bounceTint(red, [1, 1, 1], { floorBlend: 1, saturation: 1 });
  test("floor tint: the floor's hue, not its darkness", () => {
    expect(t1[0]).toBe(1);
    expect(t1[1]).toBeLessThan(0.5);
  });
  test("floor blend 0: the light's colour", () => {
    expect(geo.bounceTint(red, [1, 0.9, 0.8], { floorBlend: 0 })).toEqual([1, 0.9, 0.8]);
  });
  test("floor blend 0.5: halfway", () => {
    const half = geo.bounceTint(red, [1, 1, 1], { floorBlend: 0.5 });
    expect(half[1]).toBeGreaterThan(t1[1]);
    expect(half[1]).toBeLessThan(1);
  });
  test("saturation 0: grey (white light); 2: stronger", () => {
    const sat0 = geo.bounceTint(red, [1, 1, 1], { saturation: 0 }), sat2 = geo.bounceTint(red, [1, 1, 1], { saturation: 2 });
    for (const v of sat0) expect(Math.abs(v - 1)).toBeLessThan(1e-9);
    expect(sat2[1]).toBeLessThan(t1[1]);
  });
});

describe("shadow bands", () => {
  test("a wall's shadow band", () => {
    // A 10 ft wall, light at 45°, 20 px per ft: 200 px long.
    const band = geo.shadowBand({ ax: 0, ay: 0, bx: 100, by: 0 }, { x: 0, y: 1 }, 0, 200);
    expect(Math.abs(geo.polygonArea(band) - 20000)).toBeLessThan(1e-6);
  });
  test("a 10 ft wall in a 45° light shades 200 px behind it, then light again", () => {
    const litLow = geo.directionalLitArea({ rect: { x: -500, y: -500, width: 1000, height: 1000 }, toLight: -90, altitude: 45, floor: 0, pxPerUnit: 20,
      segments: [{ ax: 0, ay: 0, bx: 100, by: 0, bottom: 0, top: 10 }], parallelLit: parallelLitPolygon, Clipper });
    expect(geo.pointInPolygons(litLow, 50, 100)).toBe(false);
    expect(geo.pointInPolygons(litLow, 50, 300)).toBe(true);
    expect(geo.pointInPolygons(litLow, 50, -100)).toBe(true);
  });
});

describe("the test scene", () => {
  const g = L.grid.size;
  const corridorX = 56.5 * g;   // seen from the directional light patch: a wedge of the corridor past the door
  const inRoom = (b, id) => { const r = L.rooms.find(x => x.id === id).outline.flatMap(([x, y]) => [x * g, y * g]); return geo.polysArea(geo.clip("difference", [b.piece], [r], Clipper)) < 1; };
  const reachesCorridor = b => b.room.some((v, i) => i % 2 === 0 && v > corridorX);
  let plan, rooms, lit, by;
  beforeAll(() => {
    ({ plan, rooms, lit } = planScene());
    by = {};
    for (const b of plan) (by[roomOf(b)] ??= []).push(b);
  });

  test("six enclosed areas hold light: A–F (courtyard too)", () => {
    expect(rooms).toHaveLength(6);
  });
  test("bounce in A, B, D, E and the courtyard; the glass room is all light, nothing left to lift", () => {
    expect(Object.keys(by).sort()).toEqual(["A", "B", "D", "E", "F"]);
  });
  test("window room: the shade either side of the directional light strip, each its own bounce light", () => {
    expect(by.A).toHaveLength(2);
  });
  test("no bounce where the directional light already is", () => {
    for (const b of plan) expect(geo.polysArea(geo.clip("intersection", lit, [b.piece], Clipper))).toBeLessThan(b.roomArea * 0.002);
  });
  test("slit hall lifts less than the window room", () => {
    expect(by.B[0].lift).toBeLessThan(by.A[0].lift);
  });
  test("window room: its bounce stays inside it", () => {
    for (const b of by.A) expect(inRoom(b, "A")).toBe(true);
  });
  test("courtyard: mostly lit, its shaded band gets bounce", () => {
    // The directional light comes over its 10 ft walls; the band behind the south wall is shaded.
    for (const b of by.F) expect(inRoom(b, "F")).toBe(true);
    expect(by.F[0].litArea / by.F[0].roomArea).toBeGreaterThan(0.5);
  });
  test("courtyard open to the sky, rooms not", () => {
    // The courtyard's light came over its walls, the rooms' through openings.
    expect(by.F[0].open).toBeGreaterThan(0.95);
    for (const k of ["A", "B", "D", "E"]) expect(by[k][0].open, k).toBeLessThan(0.05);
  });
  test("the courtyard needs a high Strength to wash out", () => {
    // It washes out at about twice the Strength a room does: raw lift (no toe) per Strength.
    const raw = (k, st) => planScene({ cfg: { strength: st, toe: 0 } }).plan.find(b => roomOf(b) === k)?.lift ?? 0;
    const satAt = k => { for (let st = 0.1; st <= 6; st += 0.1) if (raw(k, st) >= 0.999) return st; return Infinity; };
    expect(satAt("F")).toBeGreaterThan(2.5);
  });
  test("room + corridor: an open door lets the lift into the corridor", () => {
    expect(by.E.some(reachesCorridor)).toBe(true);
  });
  describe("door closed", () => {
    let closedPlan;
    beforeAll(() => { closedPlan = planScene({ doorOpen: false }).plan.filter(b => roomOf(b) === "E"); });
    test("door closed: the corridor isn't part of the room", () => {
      expect(closedPlan.length).toBeGreaterThan(0);
      expect(closedPlan.some(reachesCorridor)).toBe(false);
    });
    test("door closed: a smaller room, so a little more lift", () => {
      expect(closedPlan[0].lift).toBeGreaterThan(by.E[0].lift);
    });
  });
  describe("the red rug in A", () => {
    let redPlan;
    beforeAll(() => { redPlan = planScene({ floorAt: () => [0.55, 0.18, 0.18] }).plan.filter(b => roomOf(b) === "A"); });
    test("a red floor gives a red bounce", () => {
      expect(redPlan[0].tint[0]).toBeGreaterThan(redPlan[0].tint[1]);
    });
    test("a dark red floor bounces less than the default (mid grey)", () => {
      expect(redPlan[0].lift).toBeLessThan(by.A[0].lift);
    });
  });
  test("strength 0: no bounce lights at all", () => {
    expect(planScene({ cfg: { strength: 0 } }).plan).toHaveLength(0);
  });
  test("whole areas: one each for A, B, D, E, F, covering the area", () => {
    // The directional light softened (the light fades by its mask): one per lit area with shade.
    const p = planScene();
    const whole = geo.planBounce({ lit: p.lit, rooms: p.rooms, Clipper, cfg: { ...geo.DEFAULTS }, minPiece: g * g / 2, wholeRooms: true });
    expect(whole).toHaveLength(5);
    for (const b of whole) expect(b.piece).toBe(b.room);
  });
  test("regions reused while walls stay put", () => {
    // Regions are kept between plans while the walls are unchanged: no new sweeps.
    const regions = [];
    planScene({ regions });
    const n = regions.length;
    planScene({ regions });
    expect(n).toBeGreaterThan(0);
    expect(regions).toHaveLength(n);
  });
});

describe("merging", () => {
  // Two lights in one area make one entry; raw lifts combine like layers of light.
  const e = (region, raw, tint, toe = 0, emitter = "x") => ({ whole: true, region, raw, lift: raw, toe, tint, bulb: 10, litArea: 1, emitter });
  const m = geo.mergeByRoom([e(1, 0.5, [1, 0, 0], 0.2, "a"), e(1, 0.5, [0, 0, 1], 0.4, "b"), e(2, 0.3, [1, 1, 1], 0, "c")]);
  test("merge: 1 − (1 − ½)(1 − ½) = ¾, the highest toe", () => {
    expect(m).toHaveLength(2);
    expect(Math.abs(m[0].raw - 0.75)).toBeLessThan(1e-9);
    expect(m[0].toe).toBe(0.4);
    expect(Math.abs(m[0].lift - (0.4 + 0.6 * 0.75))).toBeLessThan(1e-9);
  });
  test("merge: tint weighted by each light's share, both lights listed", () => {
    expect(Math.abs(m[0].tint[0] - 0.5)).toBeLessThan(1e-9);
    expect(Math.abs(m[0].tint[2] - 0.5)).toBeLessThan(1e-9);
    expect(m[0].emitters).toEqual(["a", "b"]);
  });
  test("shaded parts (an unsoftened light) pass through unmerged", () => {
    const parts = geo.mergeByRoom([{ ...e(1, 0.5, [1, 1, 1]), whole: false }, { ...e(1, 0.5, [1, 1, 1]), whole: false }]);
    expect(parts).toHaveLength(2);
  });
});

describe("form: room edges, patch circles, occlusion and glow", () => {
  const room = [0, 0, 400, 0, 400, 400, 0, 400];
  const formOpts = { walls: geo.roomEdges(room), patches: [{ x: 200, y: 200, r: 20, w: 1 }], aoReach: 50, glowReach: 150, lift: 0.5 };
  test("room edges: collinear runs joined, tiny edges dropped", () => {
    const sweepish = [0, 0, 50, 0, 100, 0.3, 100, 50, 100, 100, 50, 100.2, 0, 100, 0, 0.5];
    expect(geo.roomEdges(sweepish)).toHaveLength(4);
  });
  test("room edges: at most MAX_WALLS", () => {
    const many = []; for (let i = 0; i < 80; i++) { const t = 2 * Math.PI * i / 80; many.push(500 * Math.cos(t), 500 * Math.sin(t)); }
    expect(geo.roomEdges(many)).toHaveLength(geo.MAX_WALLS);
  });
  test("patch circles: centroid, disc radius, weight by share (strongest 1)", () => {
    const pc = geo.patchCircles(geo.pieces([[0, 0, 100, 0, 100, 100, 0, 100], [300, 0, 350, 0, 350, 50, 300, 50]]), 0.5);
    expect(pc).toHaveLength(2);
    expect(pc[0].w).toBe(1);
    expect(pc[1].w).toBeLessThan(0.5);
    expect(Math.abs(pc[0].x - 50)).toBeLessThan(1e-6);
    expect(Math.abs(pc[0].r - Math.sqrt(10000 / Math.PI))).toBeLessThan(1e-6);
  });
  test("form: brighter near the patch, darker at a wall, darker still in a corner", () => {
    const mid = geo.formAt(200, 260, formOpts), wallFoot = geo.formAt(200, 399, formOpts), corner = geo.formAt(1, 1, formOpts);
    expect(mid).toBeGreaterThan(1);
    expect(wallFoot).toBeLessThan(mid);
    expect(corner).toBeLessThan(wallFoot);
  });
  test("form: never lifts past full light", () => {
    expect(geo.formAt(200, 210, { ...formOpts, lift: 0.95 })).toBeLessThanOrEqual(1 / 0.95 + 1e-9);
  });
  test("form: never past the light's cap (a share of full light)", () => {
    for (const [x, y] of [[200, 210], [200, 260], [5, 5]]) expect(0.5 * geo.formAt(x, y, { ...formOpts, lift: 0.5, cap: 0.4 })).toBeLessThanOrEqual(0.4 + 1e-9);
  });
  test("form: nothing known, no change", () => {
    expect(geo.formAt(200, 200, { walls: [], patches: [], aoReach: 0, glowReach: 0 })).toBe(1);
  });

  describe("light landing: area × intensity", () => {
    // A faint sliver of light no longer lights a room up at full Lift.
    const square = geo.pieces([[0, 0, 100, 0, 100, 100, 0, 100]]);
    const rooms1 = [{ id: 1, poly: [0, 0, 1000, 0, 1000, 1000, 0, 1000] }];
    const sliver = [[0, 0, 1000, 0, 1000, 60, 0, 60]];   // 6% of the room
    const cfg1 = { strength: 1, floorBlend: 0, toe: 0.5 };
    const plan = (lit, intensity) => geo.planBounce({ lit, rooms: rooms1, cfg: cfg1, Clipper, wholeRooms: true, intensityAt: () => intensity, sampleStep: 20 })[0];
    test("litEnergy: area × intensity", () => {
      expect(Math.abs(geo.litEnergy(square, () => 0.5, 10) - 5000)).toBeLessThan(1);
      expect(Math.abs(geo.litEnergy(square, x => x / 100, 10) - 5000)).toBeLessThan(60);
    });
    test("a faint sliver of light: next to no bounce, not a whole room at Lift", () => {
      const faint = plan(sliver, 0.1);
      if (faint) expect(faint.lift).toBeLessThan(0.05);
    });
    test("more light, more bounce: Lift fades in with it", () => {
      const faint = plan(sliver, 0.1), bright = plan(sliver, 1), full = plan([[0, 0, 1000, 0, 1000, 400, 0, 400]], 1);
      expect(bright.lift).toBeGreaterThan(faint?.lift ?? 0);
      expect(bright.lift).toBeLessThan(full.lift);
      expect(full.lift).toBeGreaterThanOrEqual(0.5);
    });
  });

  describe("the baked form", () => {
    const n = 32, span = 400;
    const tex = geo.bakeForm({ n, x0: 0, y0: 0, span, walls: formOpts.walls, patches: formOpts.patches, aoReach: 50, glowReach: 150 });
    test("baked form = formAt at texel centres", () => {
      // R = form ÷ 2.
      const opts = { ...formOpts, lift: 0.01, cap: 1 };
      expect(tex).toHaveLength(n * n * 4);
      for (const [i, j] of [[16, 16], [0, 16], [0, 0], [16, 18], [31, 31], [8, 3]]) {
        const x = (i + 0.5) * span / n, y = (j + 0.5) * span / n;
        expect(Math.abs(tex[(j * n + i) * 4] / 255 * 2 - geo.formAt(x, y, opts)), `texel ${i},${j}`).toBeLessThan(0.01);
      }
    });
    test("deep in: round a corner from where the light lands gets less", () => {
      // An L-shaped room lit in one arm; round the corner (out of sight of the patch) gets less.
      const edges = geo.roomEdges([0, 0, 400, 0, 400, 100, 100, 100, 100, 400, 0, 400]);
      const patches = [{ x: 350, y: 50, r: 20, w: 1 }];
      const vis = geo.patchVisibility({ n: 40, x0: 0, y0: 0, span: 400, walls: edges, patches });
      const deepTex = geo.bakeForm({ n: 40, x0: 0, y0: 0, span: 400, walls: edges, patches, aoReach: 0, glowReach: 0 });
      const at = (x, y) => deepTex[(Math.floor(y / 10) * 40 + Math.floor(x / 10)) * 4] / 255 * 2;
      expect(vis(200, 50)).toBeGreaterThan(0.9);
      expect(vis(50, 350)).toBeLessThan(0.1);
      expect(at(50, 350)).toBeLessThan(0.5 * at(200, 50) + 1e-6);
    });
    test("baked form: the halo fades to nothing at a wall, full mid-room", () => {
      // The halo's wall fade is in G.
      expect(tex[(16 * n + 0) * 4 + 1]).toBeLessThan(20);
      expect(tex[(16 * n + 16) * 4 + 1]).toBe(255);
    });
  });

  test("merged area: every light's patches, strongest first", () => {
    const merged = geo.mergeByRoom([
      { whole: true, region: 1, raw: 0.5, toe: 0, tint: [1, 1, 1], bulb: 1, litArea: 1, emitter: "a", patches: [{ x: 0, y: 0, r: 5, w: 1 }] },
      { whole: true, region: 1, raw: 0.2, toe: 0, tint: [1, 1, 1], bulb: 1, litArea: 1, emitter: "b", patches: [{ x: 9, y: 9, r: 5, w: 0.4 }] }
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].patches).toHaveLength(2);
    expect(merged[0].patches[0].w).toBe(1);
  });
});

describe("strength and the drawn share", () => {
  const one = (strength, raw = 0.4) => geo.mergeByRoom([{ whole: true, region: 7, raw, toe: 0.5, strength, tint: [1, 1, 1], bulb: 1, litArea: 1, emitter: "a", patches: [] }])[0].lift;
  const d = v => geo.drawnShare(v, geo.FORM.capBright);
  test("Strength scales the bounce after Lift: 0.5 halves it, 2 doubles it", () => {
    expect(Math.abs(one(1) - 0.7)).toBeLessThan(1e-9);
    expect(Math.abs(one(0.5) - 0.35)).toBeLessThan(1e-9);
    expect(Math.abs(one(2) - 1.4)).toBeLessThan(1e-9);
    expect(one(0)).toBe(0);
  });
  test("drawn: lift 1 = the cap, more keeps adding (no flat top), never past DRAWN_MAX", () => {
    expect(d(0)).toBe(0);
    expect(Math.abs(d(1) - geo.FORM.capBright)).toBeLessThan(1e-9);
    expect(d(0.5)).toBeLessThan(d(1));
    expect(d(1)).toBeLessThan(d(1.5));
    expect(d(1.5)).toBeLessThan(d(2));
    expect(d(2)).toBeLessThan(d(3));
    expect(d(10)).toBeLessThanOrEqual(geo.DRAWN_MAX);
  });
  test("Lift still matters at Strength 2", () => {
    const lifted = toe => geo.drawnShare(2 * (toe + (1 - toe) * 0.4), geo.FORM.capBright);
    expect(lifted(0)).toBeLessThan(lifted(0.5));
    expect(lifted(0.5)).toBeLessThan(lifted(1));
  });
});

test("form fades to nothing towards a trim disc's edge", () => {
  // An area cut short (trimEscapes' disc). 0.23.1's fix never applied: a local shadowed the option, and bounce.js
  // reused the field's name for the halo.
  const at = (tex, n, i, j) => tex[(j * n + i) * 4];
  const plain = geo.bakeForm({ n: 20, x0: 0, y0: 0, span: 400, walls: [], patches: [], aoReach: 0, glowReach: 0 });
  const cut = geo.bakeForm({ n: 20, x0: 0, y0: 0, span: 400, walls: [], patches: [], aoReach: 0, glowReach: 0, disc: { x: 0, y: 0, r: 300 } });
  expect(at(cut, 20, 1, 1)).toBe(at(plain, 20, 1, 1));
  expect(at(cut, 20, 19, 19)).toBe(0);
  expect(at(cut, 20, 11, 0)).toBeLessThan(at(plain, 20, 11, 0));
});

describe("outdoor bounce", () => {
  // Lit ground spills into the shade beside it, fading; never through a wall; nothing in enclosed areas; a lit wall
  // face spills too.
  const n = 40, span = 400, c = span / n;   // 10 px cells
  const at = (f, x, y) => f[Math.floor(y / c) * n + Math.floor(x / c)];
  const lit = [[0, 0, 100, 0, 100, 400, 0, 400]];   // lit: x < 100
  test("spill: full on lit ground, fading into the shade", () => {
    const plain = geo.spillField({ n, x0: 0, y0: 0, span, lit, reach: 30 });
    expect(at(plain, 50, 200)).toBeGreaterThan(0.9);
    expect(at(plain, 115, 200)).toBeGreaterThan(at(plain, 145, 200));
    expect(at(plain, 145, 200)).toBeGreaterThan(at(plain, 200, 200));
    expect(at(plain, 300, 200)).toBeLessThan(0.02);
  });
  test("spill stops at a wall", () => {
    const walled = geo.spillField({ n, x0: 0, y0: 0, span, lit, reach: 30, barriers: [{ ax: 150, ay: -10, bx: 150, by: 410 }] });
    expect(at(walled, 135, 200)).toBeGreaterThan(0.2);
    expect(at(walled, 165, 200)).toBeLessThan(0.02);
  });
  test("…a diagonal wall too (no leak between its cells)", () => {
    const diag = geo.spillField({ n, x0: 0, y0: 0, span, lit, reach: 60, barriers: [{ ax: 120, ay: -10, bx: 330, by: 410 }] });
    expect(at(diag, 300, 100)).toBeLessThan(0.02);
  });
  test("nothing inside an enclosed area (its own bounce lights it)", () => {
    const zeroed = geo.spillField({ n, x0: 0, y0: 0, span, lit, reach: 30, zero: [[100, 100, 300, 100, 300, 300, 100, 300]] });
    expect(at(zeroed, 120, 200)).toBe(0);
    expect(at(zeroed, 120, 50)).toBeGreaterThan(0.3);
  });
  test("a lit wall face spills in front of it", () => {
    const face = geo.spillField({ n, x0: 0, y0: 0, span, lit: [], reach: 30, faces: [{ ax: 200, ay: 100, bx: 200, by: 300, nx: -1, ny: 0, s: 0.8 }] });
    expect(at(face, 185, 200)).toBeGreaterThan(0.5);
    expect(at(face, 150, 200)).toBeGreaterThan(0.05);
    expect(at(face, 150, 200)).toBeLessThan(at(face, 185, 200));
    expect(at(face, 185, 0)).toBeLessThan(0.05);
  });
  test("lit faces: turned to the light, not shadowed by a taller wall", () => {
    const W = [
      { ax: 300, ay: 0, bx: 300, by: 200, bottom: 0, top: 10 },    // faces the light (light to the west: toLight 180°)
      { ax: 200, ay: 300, bx: 200, by: 500, bottom: 0, top: 10 },  // faces it too, but behind a tall wall
      { ax: 150, ay: 280, bx: 150, by: 520, bottom: 0, top: 100 }, // the tall wall (its west face lit)
      { ax: 400, ay: 600, bx: 600, by: 600, bottom: 0, top: 10 }   // edge-on: not turned to the light
    ];
    const F = geo.litFaces({ walls: W, toLight: 180, altitude: 45, floor: 0, pxPerUnit: 20 });
    const has = w => F.some(f => f.ax === w.ax && f.ay === w.ay);
    expect(W.map(has)).toEqual([true, false, true, false]);
    for (const f of F) {
      expect(f.nx).toBeLessThan(0);
      expect(f.s).toBeGreaterThan(0);
      expect(f.s).toBeLessThanOrEqual(1);
    }
  });
});
