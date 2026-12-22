import { describe, expect, test } from "vitest";
import { segmentSignature } from "../../scripts/effects/soft-shadows/walls.js";

const wall = ([ax, ay, bx, by], more = {}) => ({ ax, ay, bx, by, weight: 1, oneWay: 0, topA: Infinity, topB: Infinity, botA: -Infinity, botB: -Infinity, ...more });
const walls = [wall([0, 0, 100, 0]), wall([100, 0, 100, 100]), wall([100, 100, 0, 100], { topA: 200, topB: 200 })];
const signed = segmentSignature(walls);

describe("segmentSignature", () => {
  test("is the same in any order", () => {
    expect(segmentSignature([walls[2], walls[0], walls[1]])).toBe(signed);
  });
  test.each([
    ["a wall moved", wall([7, -3, 100, 0])], ["a wall turned round", wall([100, 0, 0, 0])], ["its strength", wall([0, 0, 100, 0], { weight: 0.5 })],
    ["its one-way side", wall([0, 0, 100, 0], { oneWay: 1 })], ["its top", wall([0, 0, 100, 0], { topA: 300, topB: 300 })], ["its bottom", wall([0, 0, 100, 0], { botA: 40, botB: 40 })]
  ])("tells %s apart", (_, changed) => {
    expect(segmentSignature([changed, walls[1], walls[2]])).not.toBe(signed);
  });
  test("tells one wall from the same wall three times", () => {
    expect(segmentSignature([walls[0]])).not.toBe(segmentSignature([walls[0], walls[0], walls[0]]));
  });
  test("60 000 walls one step apart have 60 000 signatures", () => {
    const seen = new Set();
    for (let x = 0; x < 200; x++) for (let y = 0; y < 300; y++) seen.add(segmentSignature([wall([x, y, x + 50, y])]));
    expect(seen.size).toBe(60000);
  });

  test("a wall with no height given signs as one of endless height, and apart from one that ends at -1", () => {
    const open = { topA: undefined, topB: undefined, botA: undefined, botB: undefined };
    const sign = heights => segmentSignature([wall([0, 0, 100, 0], { ...open, ...heights })]);
    expect(sign({})).toBe(sign({ topA: Infinity, topB: Infinity, botA: -Infinity, botB: -Infinity }));
    expect(sign({ topA: -1, topB: -1 })).not.toBe(sign({}));
  });
});
