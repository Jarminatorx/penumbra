import { expect, test, vi } from "vitest";
vi.stubGlobal("Hooks", { on() {}, once() {}, callAll() {} });
const { simpleGrid } = await import("../../scripts/core/bounce/simple.js");
const { landingCells } = await import("../../scripts/effects/bounce/emitters.js");

const rect = { x: 0, y: 0, width: 400, height: 100 }, grid = simpleGrid({ rect, walls: [], g: 100 });
const whole = [[0, 0, 400, 0, 400, 100, 0, 100]];

test("a directional light lands on the ground that no hill keeps it from, in part at a shadow's soft edge", () => {
  const shade = new Float32Array(grid.w * grid.h).map((_, c) => [0, 0, 0.25, 0.5, 0.99, 1, 1, 0][c % grid.w]);
  const row = [...landingCells(grid, whole, shade)].slice(0, 8);
  expect(row.map(v => +v.toFixed(2))).toEqual([1, 1, 0.75, 0.5, 0, 0, 0, 1]);
  expect([...landingCells(grid, whole)].every(v => v === 1)).toBe(true);
});
