import { expect, test } from "vitest";
import { goboFade } from "../../scripts/effects/bounce/plan.js";

test("Bounce behind a lamp's gobo is full to the Bright circle and gone at the edge", () => {
  expect(goboFade({ x: 500, y: 400 }, 100, 200)).toEqual([500, 400, 200, 0.5]);
});
test("a lamp that is Bright to its edge still fades over its last fifth", () => {
  expect(goboFade({ x: 0, y: 0 }, 200, 200)).toEqual([0, 0, 200, 0.8]);
});
