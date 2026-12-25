import { afterEach, describe, expect, test, vi } from "vitest";
import { glowGain, SHADE_FORMAT } from "../../scripts/core/shade-patch.js";
import { provideShade, shadeOf } from "../../scripts/light/look/shade.js";

const glass = { texture: { id: "glass" }, rect: [0, 0, 100, 100], format: SHADE_FORMAT };

let current = null;
const provide = (id, answer) => (current = provideShade(id, answer));
afterEach(() => { current?.withdraw(); current = null; });

describe("the module that shades lights", () => {
  test("with none, a light has no shade", () => {
    expect(shadeOf({})).toBeNull();
  });
  test("it answers for each source until it withdraws, and a second module is refused meanwhile", () => {
    const lit = {};
    provide("glass-module", source => (source === lit ? glass : undefined));
    expect(shadeOf(lit)).toBe(glass);
    expect(shadeOf({})).toBeNull();
    expect(() => provideShade("other", () => null)).toThrow('"other" came second; "glass-module" shades the lights already');
    current.withdraw();
    expect(shadeOf(lit)).toBeNull();
  });
  test("a withdrawn module's handle leaves its successor alone", () => {
    const first = provide("first", () => null);
    first.withdraw();
    provide("second", () => glass);
    first.withdraw();
    expect(shadeOf({})).toBe(glass);
  });
  test("one with no id or no function is refused", () => {
    expect(() => provideShade("", () => null)).toThrow("a provider needs an id");
    expect(() => provideShade("glass-module", null)).toThrow('"glass-module" gave no function');
  });
  test.each([
    ["an answer that throws", "throws", () => { throw new Error("no mask yet"); }, "no mask yet"],
    ["a texel layout Penumbra cannot read", "format", () => ({ ...glass, format: "own" }), 'its format is "own"']
  ])("%s is reported, and the light draws without it", (_label, id, answer, message) => {
    const reported = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      provide(id, answer);
      expect(shadeOf({})).toBeNull();
      expect(reported).toHaveBeenCalledWith(expect.stringContaining(id), expect.objectContaining({ message: expect.stringContaining(message) }));
    } finally { reported.mockRestore(); }
  });
});

test("Glow's gain makes up for a light shown dim, up to four times", () => {
  expect(glowGain(1, 1)).toBe(1);
  expect(glowGain(0.5, 1)).toBe(2);
  expect(glowGain(0.5, 0)).toBe(0);
  expect(glowGain(0, 0.3)).toBeCloseTo(2);
  expect(glowGain(0.1, 3)).toBe(4);
});
