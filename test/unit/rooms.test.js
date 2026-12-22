// Rooms (0.50.37): closed rooms come from the whole level's walls, cut where they meet (splitAtCrossings), so a room
// drawn with a T-junction, or bigger than any one light's reach, still counts as closed; a light outside it is sealed out.
import { expect, test } from "vitest";
import { buildWallGraph, locateLight, splitAtCrossings } from "../../scripts/core/soft-shadows/wall-graph.js";

const seg = (ax, ay, bx, by) => ({ ax, ay, bx, by });
// A long hall 0..4000 x 0..1000 split into two rooms by a wall that meets the long walls mid-span (T-junctions).
const walls = [seg(0, 0, 4000, 0), seg(4000, 0, 4000, 1000), seg(4000, 1000, 0, 1000), seg(0, 1000, 0, 0), seg(2000, 0, 2000, 1000)];
const cut = buildWallGraph(splitAtCrossings(walls));

test("T-junction hall makes two rooms", () => {
  expect(cut.faces.length).toBeGreaterThanOrEqual(2);
});

test("a light outside is in no room", () => {
  expect(locateLight(cut, 2000, -300).face).toBeFalsy();
});

test("the two halves are different rooms", () => {
  const a = locateLight(cut, 500, 500), b = locateLight(cut, 3500, 500);
  expect(a.face).toBeTruthy();
  expect(b.face).toBeTruthy();
  expect(a.face).not.toBe(b.face);
});

test("walls in reach alone close nothing", () => {
  // Only the walls in a 600 px reach of the outside light: the far side is missing, so nothing closes (the old leak).
  const reach = walls.filter(w => Math.min(Math.hypot(w.ax - 2000, w.ay + 300), Math.hypot(w.bx - 2000, w.by + 300), Math.abs(w.ay + 300)) < 600 && w.ay === w.by && w.ay === 0);
  expect(buildWallGraph(splitAtCrossings(reach)).faces).toHaveLength(0);
});

test("cutting at junctions never loses rooms", () => {
  expect(buildWallGraph(walls).faces.length).toBeLessThanOrEqual(cut.faces.length);
});
