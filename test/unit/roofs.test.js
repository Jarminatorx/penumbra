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
    expect(roofOver([LOW], NORTH, 200, 400)).toEqual({ cover: 0, clear: 1, cap: 200 });
    expect(roofOver([LOW], NORTH, 900, 400)).toEqual({ cover: 0, clear: 1, cap: -Infinity });
  });
  test("a point on the roof is clear of it, and in shadow of a higher one", () => {
    expect(roofOver([LOW], NORTH, 50, 210, 200)).toEqual({ cover: 0, clear: 1, cap: 200 });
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
  test("a wall that starts above the roof keeps its height, one from the floor is cut off at the roof", () => {
    const { openings } = castRoofs([LOW], LIGHT, [wall(380, 480, 480, 380, { botA: 250, botB: 250 }), wall(380, 480, 480, 380), wall(-900, 0, -900, 100)]);
    expect(openings[0].walls.map(w => w.topA)).toEqual([Infinity, 200]);
  });
});

describe("a roof's soft edge", () => {
  const SIZE = 3 * Math.PI / 180;
  const soft = (degrees, rise) => ({ ...from(degrees, rise), r: D * Math.tan(SIZE) });
  // Whether the ray from the floor at (px, py) to (qx, qy) at height z meets a wall between its bottom and top.
  const crosses = ({ ax, ay, bx, by, topA, botA }, px, py, qx, qy, z) => {
    const rx = qx - px, ry = qy - py, sx = bx - ax, sy = by - ay, den = rx * sy - ry * sx;
    const t = ((ax - px) * sy - (ay - py) * sx) / den, u = ((ax - px) * ry - (ay - py) * rx) / den;
    return t > 0 && t < 1 && u > 0 && u < 1 && t * z < topA && t * z > botA;
  };
  // The share of rays to points spread evenly over the bulb that miss the roof.
  const raysThrough = (surface, light, x, y, walls = [], n = 4000) => {
    let clear = 0;
    for (let i = 0; i < n; i++) {
      const q = light.r * Math.sqrt((i + 0.5) / n), t = i * 2.399963, part = surface.z / light.z;
      const toX = (light.dir ? light.dir[0] * D : light.x - x) + q * Math.cos(t), toY = (light.dir ? light.dir[1] * D : light.y - y) + q * Math.sin(t);
      const hx = x + part * toX, hy = y + part * toY;
      if (walls.some(w => crosses(w, x, y, x + toX, y + toY, light.z))) continue;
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
  test.each([["above the roof", 430, 330, 320], ["over the hole", 210, 200, 260], ["level with it", 240, 180, 200], ["high up", 200, 200, 1500]])("a lamp %s: the share is what rays find, with a wall under the hole and one above it", (_, x, y, z) => {
    const light = { x, y, z, floor: 0, r: 25, range: 5000 };
    const walls = [wall(150, 210, 230, 235), wall(340, 60, 340, 180, { botA: 200, botB: 200 })];
    const parts = { ...partsOf(light, [LOW], walls), walls: [EMPTY] }, seen = { ...light, z: Math.max(z, 204) };
    // Seen through the hole, the wall from the floor ends at the roof.
    const capped = [{ ...walls[0], topA: 200 }, walls[1]];
    const { patches } = parts.roofs.openings[0], xs = patches[0].filter((v, i) => i % 2 === 0), ys = patches[0].filter((v, i) => i % 2);
    const x0 = Math.max(-1500, Math.min(...xs)), x1 = Math.min(1500, Math.max(...xs)), y0 = Math.max(-1500, Math.min(...ys)), y1 = Math.min(1500, Math.max(...ys));
    let lit = 0, dark = 0;
    const off = [];
    for (let i = 0; i < 40; i++) for (let j = 0; j < 40; j++) {
      const px = x0 + (i + 0.5) / 40 * (x1 - x0), py = y0 + (j + 0.5) / 40 * (y1 - y0);
      if (!patches.some(p => pointInPolygon(p, px, py))) continue;
      const truth = raysThrough(LOW, seen, px, py, capped, 1500), share = litShare(parts, px, py);
      if (truth > 0.95) lit++;
      if (truth < 0.05) dark++;
      off.push(Math.abs(truth - share));
    }
    expect(lit).toBeGreaterThan(50);
    if (z > 210) expect(dark).toBeGreaterThan(5);
    // A roof edge and a wall's side that hide the same part of the bulb count twice, as two walls do.
    expect(off.reduce((a, b) => a + b, 0) / off.length).toBeLessThan(0.01);
    expect(off.filter(v => v > 0.3)).toEqual([]);
  });
  test("where a wall's shadow meets the rim of the patch, it keeps its width", () => {
    // The Roofs test's lamp, its hole and the short wall under it.
    const light = { x: 650, y: 250, z: 500, floor: 0, r: 25, range: 5000 };
    const top = { topA: 200, topB: 200 }, hole = roof(200, box(300, 300, 1100, 1000), box(500, 340, 800, 560));
    const wallUnder = wall(560, 620, 660, 620, top), parts = partsOf(light, [hole], [wallUnder]);
    let worst = 0, near = 0;
    for (let y = 735; y < 790; y += 3) for (let x = 480; x < 740; x += 3) {
      const truth = raysThrough(hole, light, x, y, [wallUnder]), share = litShare(parts, x, y);
      if (truth > 0.05 && truth < 0.95) near++;
      worst = Math.max(worst, Math.abs(truth - share));
    }
    expect(near).toBeGreaterThan(200);
    expect(worst).toBeLessThan(0.1);
  });
  test.each([["towards the light", 100], ["away from the light", 300]])("a wall on the hole's rim %s: the share is what rays find", (_, y) => {
    const top = { topA: 200, topB: 200 }, light = { x: 200, y: -300, z: 600, floor: 0, r: 25, range: 5000 };
    const hole = roof(200, box(0, 0, 800, 800), box(100, 100, 300, 300)), rim = [wall(100, y, 300, y, top)];
    const parts = { ...partsOf(light, [hole], rim), walls: [{ graph: buildWallGraph(rim), loc: { face: 0, containing: [] } }] };
    let worst = 0;
    for (let py = 105; py < 700; py += 1.7) worst = Math.max(worst, Math.abs(raysThrough(hole, light, 200, py, rim) - litShare(parts, 200, py)));
    expect(worst).toBeLessThan(0.03);
  });
  test.each([[270, 1], [300, 1], [300, 0.27], [225, 0.5], [300, 2], [240, 4]])("light from %i degrees, rise %d: no line shows where the shadow of a wall as tall as the roof meets the roof's", (degrees, rise) => {
    const top = { topA: 200, topB: 200 }, light = soft(degrees, rise);
    const house = [wall(0, 0, 800, 0, top), wall(800, 0, 800, 800, top), wall(800, 800, 0, 800, top), wall(0, 800, 0, 0, top)];
    const own = { graph: buildWallGraph(house), loc: { face: 0, containing: [] } };
    const parts = { ...partsOf(light, [roof(200, box(0, 0, 800, 800))], house), walls: [own] };
    // Inside the house and its shadow: the light is upwards, so its shadow runs down the page.
    let brightest = 0;
    for (let y = 10; y < 790; y += 3.7) for (let x = 10; x < 790; x += 7.3) brightest = Math.max(brightest, litShare(parts, x, y));
    expect(brightest).toBeLessThan(0.03);
  });
});

describe("regions at one height are one roof", () => {
  const light = { ...from(300), r: 1500 }, lamp = { x: 420, y: 100, z: 700, floor: 0, r: 30, range: 5000 };
  const HOLED = roof(200, box(0, 0, 800, 800), box(300, 300, 500, 500));
  const brightest = (light, surfaces) => {
    const parts = partsOf(light, surfaces, []);
    let most = 0;
    for (let y = 420; y < 780; y += 2.3) for (let x = 220; x < 640; x += 2.3) most = Math.max(most, litShare(parts, x, y));
    return most;
  };
  test.each([["a far light", light], ["a lamp", lamp]])("%s: a lid that fits its hole, or lies over it, lets nothing through", (_, light) => {
    expect(brightest(light, [HOLED])).toBe(1);
    expect(brightest(light, [HOLED, roof(200, box(300, 300, 500, 500))])).toBeLessThan(0.01);
    expect(brightest(light, [HOLED, roof(200, box(280, 290, 520, 530))])).toBeLessThan(0.01);
  });
  test("a lid over half the hole leaves the other half, with no seam", () => {
    const { openings } = castRoofs([HOLED, roof(200, box(280, 280, 520, 400))], lamp, [], ClipperLib);
    expect(openings[0].holes).toHaveLength(1);
    const ys = openings[0].holes[0].filter((v, i) => i % 2);
    expect([Math.min(...ys), Math.max(...ys)]).toEqual([400, 500]);
  });
});

test("the key follows a surface's height, shape and place", () => {
  const a = roof(200, box(0, 0, 10, 10)), keys = [a, roof(201, box(0, 0, 10, 10)), roof(200, box(1, 0, 10, 10)), roof(200, box(0, 0, 10, 10), box(2, 2, 4, 4))].map(s => surfaceKey([s]));
  expect(new Set(keys).size).toBe(4);
  expect(surfaceKey([roof(200, box(0, 0, 10, 10))])).toBe(keys[0]);
});
