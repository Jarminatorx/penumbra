// Roofs over a floor lit from far away: 20 px a foot in the comments, a light at 45 degrees unless a test says otherwise.
import ClipperLib from "clipper-lib";
import { describe, expect, test } from "vitest";
import { pointInPolygon } from "../../scripts/core/polygon.js";
import { litShare } from "../../scripts/core/soft-shadows/geometry.js";
import { buildWallGraph } from "../../scripts/core/soft-shadows/wall-graph.js";
import { castRoofs, piecesMesh, roofOver, solidPieces, surfaceKey } from "../../scripts/core/soft-shadows/roofs.js";

const box = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];
const D = 1e5;
const from = (degrees, rise = 1) => { const t = degrees * Math.PI / 180; return { x: D * Math.cos(t), y: D * Math.sin(t), dir: [Math.cos(t), Math.sin(t), D], z: D * rise, floor: 0, r: 20, range: 2 * D }; };
const NORTH = from(270);
const roof = (z, ...rings) => ({ key: `r${z}`, z, rings });
const wall = (ax, ay, bx, by, more = {}) => ({ ax, ay, bx, by, weight: 1, oneWay: 0, topA: Infinity, topB: Infinity, botA: -Infinity, botB: -Infinity, ...more });
const EMPTY = { graph: { edges: [], faces: [] }, loc: { face: 0, containing: [] } };
const partsOf = (light, surfaces, segments) => ({ light, rooms: EMPTY, walls: [EMPTY], roofs: { surfaces, ...castRoofs(surfaces, light, segments, ClipperLib) } });

describe("a roof's pieces", () => {
  const outer = box(0, 0, 400, 400), hole = box(100, 100, 300, 300), island = box(150, 150, 200, 200);
  test("a hole belongs to its piece, and an island in it is a piece of its own", () => {
    expect(solidPieces([outer, hole, island])).toEqual([{ outer, holes: [hole] }, { outer: island, holes: [] }]);
  });
  test("whichever way the rings wind and whatever their order", () => {
    expect(solidPieces([island, hole, outer].map(r => r.slice()))).toHaveLength(2);
  });
  test("a hole that touches its roof's corner is still a hole", () => {
    expect(solidPieces([outer, [0, 0, 100, 20, 20, 100]])[0].holes).toHaveLength(1);
  });
  test("two roofs in one region", () => {
    expect(solidPieces([box(0, 0, 10, 10), box(20, 0, 30, 10)])).toHaveLength(2);
  });
  test("pieces share one triangle list", () => {
    const { aPos, index } = piecesMesh([{ outer: [0, 0, 1, 0, 0, 1], holes: [] }, { outer: [5, 5, 6, 5, 5, 6], holes: [] }], () => [0, 1, 2]);
    expect([...index]).toEqual([0, 1, 2, 3, 4, 5]);
    expect(aPos).toHaveLength(12);
  });
});

describe("what stands over a point", () => {
  const LOW = roof(200, box(0, 0, 400, 400), box(100, 100, 300, 300));
  test("the shadow lies as far from the light as the roof is high", () => {
    expect(roofOver([LOW], NORTH, 50, 210).cover).toBe(1);
    expect(roofOver([LOW], NORTH, 50, 190).cover).toBe(0);
    expect(roofOver([LOW], from(270, 2), 50, 110).cover, "a light twice as steep").toBe(1);
  });
  test("under the hole the roof caps the walls", () => {
    expect(roofOver([LOW], NORTH, 200, 400)).toEqual({ cover: 0, cap: 200 });
    expect(roofOver([LOW], NORTH, 900, 400)).toEqual({ cover: 0, cap: -Infinity });
  });
  test("a point on the roof is clear of it, and in shadow of a higher one", () => {
    expect(roofOver([LOW], NORTH, 50, 210, 200)).toEqual({ cover: 0, cap: 200 });
    expect(roofOver([LOW, roof(300, box(0, 0, 400, 400))], NORTH, 50, 210, 200).cover).toBe(1);
  });
  test("through two holes the higher roof caps", () => {
    expect(roofOver([LOW, roof(300, box(0, 0, 400, 400), box(50, 50, 350, 350))], NORTH, 200, 400).cap).toBe(300);
  });
});

describe("walls and a roof's hole", () => {
  const LIGHT = from(225), LOW = roof(200, box(0, 0, 800, 800), box(300, 300, 400, 400));
  const drop = 200 / Math.SQRT2;
  const middle = [350 + drop, 350 + drop];
  test("a wall between the hole and the floor shades the patch", () => {
    expect(litShare(partsOf(LIGHT, [LOW], [wall(380, 480, 480, 380)]), ...middle)).toBeLessThan(0.01);
  });
  test("a wall with no height past the hole does not: it ends at the roof", () => {
    // Near enough the hole to be looked at, but the ray is above the roof by then.
    expect(litShare(partsOf(LIGHT, [LOW], [wall(300, 330, 330, 300)]), ...middle)).toBeGreaterThan(0.99);
  });
  test("a wall that hangs above the roof is left out, one cut off at it stays", () => {
    const { openings } = castRoofs([LOW], LIGHT, [wall(380, 480, 480, 380, { botA: 250, botB: 250 }), wall(380, 480, 480, 380), wall(-900, 0, -900, 100)]);
    expect(openings[0].walls.map(w => w.topA)).toEqual([200]);
  });
});

describe("a roof's soft edge", () => {
  const SIZE = 3 * Math.PI / 180;
  const soft = (degrees, rise) => ({ ...from(degrees, rise), r: D * Math.tan(SIZE) });
  // The share of rays to points spread evenly over the bulb that miss the roof.
  const raysThrough = (surface, light, x, y, n = 4000) => {
    let clear = 0;
    for (let i = 0; i < n; i++) {
      const q = Math.sqrt((i + 0.5) / n), t = i * 2.399963, s = q * Math.cos(t) * light.r, up = light.z + q * Math.sin(t) * light.r;
      if (up <= surface.z) { clear++; continue; }
      const part = surface.z / up;
      const hx = x + part * (light.dir[0] * D - light.dir[1] * s), hy = y + part * (light.dir[1] * D + light.dir[0] * s);
      if (surface.rings.filter(ring => pointInPolygon(ring, hx, hy)).length % 2 === 0) clear++;
    }
    return clear / n;
  };
  const LOW = roof(200, box(0, 0, 400, 400), [100, 100, 300, 140, 260, 300, 120, 280]);
  test.each([[270, 1], [300, 1], [205, 0.4], [80, 0.15]])("light from %i degrees, rise %d: the share is what rays find", (degrees, rise) => {
    const light = soft(degrees, rise), parts = partsOf(light, [LOW], []);
    let worst = 0, between = 0;
    const back = 200 / rise, cx = 200 - light.dir[0] * back, cy = 200 - light.dir[1] * back;
    for (let y = -260; y <= 260; y += 13) for (let x = -260; x <= 260; x += 13) {
      const truth = raysThrough(LOW, light, cx + x, cy + y), share = litShare(parts, cx + x, cy + y);
      if (truth > 0.05 && truth < 0.95) between++;
      worst = Math.max(worst, Math.abs(truth - share));
    }
    expect(between).toBeGreaterThan(40);
    expect(worst).toBeLessThan(0.02);
  });
  test.each([270, 300, 225])("light from %i degrees: no line shows where the shadow of a wall as tall as the roof meets the roof's", degrees => {
    const top = { topA: 200, topB: 200 }, light = soft(degrees);
    const house = [wall(0, 0, 800, 0, top), wall(800, 0, 800, 800, top), wall(800, 800, 0, 800, top), wall(0, 800, 0, 0, top)];
    const own = { graph: buildWallGraph(house), loc: { face: 0, containing: [] } };
    const parts = { ...partsOf(light, [roof(200, box(0, 0, 800, 800))], house), walls: [own] };
    let brightest = 0;
    for (let y = 10; y < 790; y += 3.7) for (let x = 10; x < 790; x += 7.3) brightest = Math.max(brightest, litShare(parts, x, y));
    expect(brightest).toBeLessThan(0.03);
  });
});

test("the key follows a surface's height, shape and place", () => {
  const a = roof(200, box(0, 0, 10, 10)), keys = [a, roof(201, box(0, 0, 10, 10)), roof(200, box(1, 0, 10, 10)), roof(200, box(0, 0, 10, 10), box(2, 2, 4, 4))].map(s => surfaceKey([s]));
  expect(new Set(keys).size).toBe(4);
  expect(surfaceKey([roof(200, box(0, 0, 10, 10))])).toBe(keys[0]);
});
