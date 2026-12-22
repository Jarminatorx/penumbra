import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { failures } from "../../scripts/core/report.js";
import { wrapPath } from "../../scripts/host/lifecycle/wrap.js";

let logged;
beforeAll(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.wrapTest = { Lamp: class { glow(n) { return n + 1; } } };
});
afterAll(() => { logged.mockRestore(); delete globalThis.wrapTest; });

test("handlers on one method run in the order they were added, the first outermost", () => {
  const order = [];
  expect(wrapPath("wrapTest.Lamp.prototype.glow", function (wrapped, n) { order.push("first"); return wrapped(n) * 2; }, "the lamp stays dark")).toBe(true);
  expect(wrapPath("wrapTest.Lamp.prototype.glow", function (wrapped, n) { order.push("second"); return wrapped(n) + 10; }, "the lamp stays dark")).toBe(true);
  expect(new globalThis.wrapTest.Lamp().glow(1)).toBe(24);
  expect(order).toEqual(["first", "second"]);
});

test("a method Foundry lacks is reported with what the user loses, and the wrap answers false", () => {
  expect(wrapPath("wrapTest.Lamp.prototype.flicker", () => {}, "the lamp never flickers")).toBe(false);
  expect(logged).toHaveBeenCalledTimes(1);
  expect(logged.mock.calls[0][0]).toBe("penumbra | wrapTest.Lamp.prototype.flicker not found; the lamp never flickers");
  expect(failures().some(f => f.message === "wrapTest.Lamp.prototype.flicker not found; the lamp never flickers")).toBe(true);
});

test("a wrap that says nothing of what happens without it is refused", () => {
  expect(() => wrapPath("wrapTest.Lamp.prototype.glow", () => {})).toThrow("says nothing of what happens without it");
});
