import { afterAll, beforeAll, expect, test, vi } from "vitest";

const hooks = {}, called = [];
globalThis.Hooks = {
  on: (name, fn) => (hooks[name] ??= []).push(fn),
  callAll: (name, ...args) => { called.push(name); for (const fn of hooks[name] ?? []) fn(...args); return true; },
  onError: (location, err) => { throw err; }
};

const { feature, isInteracting, markInteracting } = await import("../../scripts/host/interaction.js");
const { host } = await import("../../scripts/host/index.js");

beforeAll(() => { vi.useFakeTimers({ now: Date.UTC(2026, 0, 1) }); feature.init(host); });
afterAll(() => { vi.useRealTimers(); });

test("an interaction settles after its last step: the settle work runs and the end is announced", () => {
  const settled = [];
  markInteracting(() => settled.push("redraw"));
  expect(isInteracting()).toBe(true);
  vi.advanceTimersByTime(400);
  expect(isInteracting()).toBe(false);
  expect(settled).toEqual(["redraw"]);
  expect(called).toEqual(["penumbraInteractionEnd"]);
});

test("a canvas torn down in the middle of an interaction ends it: no settle work runs and no end is announced", () => {
  const settled = [];
  called.length = 0;
  markInteracting(() => settled.push("redraw"));
  Hooks.callAll("canvasTearDown", {}, {});
  expect(isInteracting()).toBe(false);
  vi.advanceTimersByTime(400);
  expect(settled).toEqual([]);
  expect(called).toEqual(["canvasTearDown"]);
});
