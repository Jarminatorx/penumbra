// Roofs over a floor lit from far away: 20 px a foot in the comments, a light at 45 degrees unless a test says otherwise.
import { describe, expect, test } from "vitest";
import { litShare } from "../../scripts/core/soft-shadows/geometry.js";
import { castRoofs, piecesMesh, roofOver, solidPieces, surfaceKey } from "../../scripts/core/soft-shadows/roofs.js";

const box = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];
const D = 1e5;
const from = (degrees, rise = 1) => { const t = degrees * Math.PI / 180; return { x: D * Math.cos(t), y: D * Math.sin(t), dir: [Math.cos(t), Math.sin(t), D], z: D * rise, floor: 0, r: 20, range: 2 * D }; };
const NORTH = from(270);
const roof = (z, ...rings) => ({ key: `r${z}`, z, rings });
const wall = (ax, ay, bx, by, more = {}) => ({ ax, ay, bx, by, weight: 1, oneWay: 0, topA: Infinity, topB: Infinity, botA: -Infinity, botB: -Infinity, ...more });
const EMPTY = { graph: { edges: [], faces: [] }, loc: { face: 0, containing: [] } };
const partsOf = (light, surfaces, segments) => ({ light, rooms: EMPTY, walls: [EMPTY], roofs: { surfaces, ...castRoofs(surfaces, light, segments) } });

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
    expect(roofOver([LOW], NORTH, 50, 210).dark).toBe(true);
    expect(roofOver([LOW], NORTH, 50, 190).dark).toBe(false);
    expect(roofOver([LOW], from(270, 2), 50, 110).dark, "a light twice as steep").toBe(true);
  });
  test("under the hole the roof caps the walls", () => {
    expect(roofOver([LOW], NORTH, 200, 400)).toEqual({ dark: false, cap: 200 });
    expect(roofOver([LOW], NORTH, 900, 400)).toEqual({ dark: false, cap: -Infinity });
  });
  test("a point on the roof is clear of it, and in shadow of a higher one", () => {
    expect(roofOver([LOW], NORTH, 50, 210, 200)).toEqual({ dark: false, cap: 200 });
    expect(roofOver([LOW, roof(300, box(0, 0, 400, 400))], NORTH, 50, 210, 200).dark).toBe(true);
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

test("the key follows a surface's height, shape and place", () => {
  const a = roof(200, box(0, 0, 10, 10)), keys = [a, roof(201, box(0, 0, 10, 10)), roof(200, box(1, 0, 10, 10)), roof(200, box(0, 0, 10, 10), box(2, 2, 4, 4))].map(s => surfaceKey([s]));
  expect(new Set(keys).size).toBe(4);
  expect(surfaceKey([roof(200, box(0, 0, 10, 10))])).toBe(keys[0]);
});
