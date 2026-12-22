import { describe, expect, test } from "vitest";
import { emits, lightSources, sourceRadius } from "../../scripts/host/scene/lights.js";
import { gridSize } from "../../scripts/host/scene/canvas.js";

describe("emits", () => {
  test("a source Foundry holds active and enabled", () => {
    expect(emits({ active: true, data: { disabled: false } })).toBe(true);
  });
  test("inactive, or disabled in its data", () => {
    expect(emits({ active: false, data: { disabled: false } })).toBe(false);
    expect(emits({ active: true, data: { disabled: true } })).toBe(false);
  });
});

describe("sourceRadius", () => {
  test("Foundry's radius", () => {
    expect(sourceRadius({ radius: 300, data: { bright: 100, dim: 200 } })).toBe(300);
  });
  test("before Foundry has set one: the larger of bright and dim", () => {
    expect(sourceRadius({ data: { bright: 100, dim: 200 } })).toBe(200);
    expect(sourceRadius({ radius: 0, data: { bright: 250, dim: 200 } })).toBe(250);
  });
  test("no size at all: 0", () => {
    expect(sourceRadius({})).toBe(0);
  });
});

describe("what the canvas holds", () => {
  test("before a canvas exists: no light sources, and a square of 100 px", () => {
    expect([...lightSources()]).toEqual([]);
    expect(gridSize()).toBe(100);
  });
});
