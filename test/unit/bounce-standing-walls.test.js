import { afterAll, beforeAll, expect, test } from "vitest";
import { standingWalls } from "../../scripts/effects/bounce/areas.js";

const had = globalThis.canvas;
beforeAll(() => { globalThis.canvas = { scene: { walls: [{ id: "w1", door: 0, c: [0, 0, 100, 0] }, { id: "d1", door: 1, c: [100, 0, 200, 0] }] } }; });
afterAll(() => { globalThis.canvas = had; });

// Slow Doors swaps a moving door's edge for a panel as high as the door, and a piece of wall over the doorway.
test("light falls in over standing walls, never over a door or its moving panel", () => {
  const at = (id, ax, ay, bx, by, bottom, top) => ({ edge: { id }, ax, ay, bx, by, bottom, top });
  const walls = [
    at("wall.w1", 0, 0, 100, 0, 0, 10), at("wall.d1", 100, 0, 200, 0, 0, 10),
    at("slow-doors-d1-leafA-lit", 100, 0, 170, 70, 0, 8), at("slow-doors-d1-light0", 100, 0, 200, 0, 8, 10),
    at("hill.3", 400, 400, 500, 400, 0, 3)
  ];
  expect(standingWalls(walls).map(w => w.edge.id)).toEqual(["wall.w1", "hill.3"]);
});
