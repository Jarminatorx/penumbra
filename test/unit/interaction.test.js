import { afterAll, beforeAll, expect, test, vi } from "vitest";

import { fakeHost } from "./fake-host.js";

const called = [], host = fakeHost();
// interaction.js announces an interaction's end with a hook of its own.
globalThis.Hooks = { callAll: name => { called.push(name); return true; } };

const { feature, isInteracting, markInteracting } = await import("../../scripts/host/frame/interaction.js");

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
  host.installed.tearDowns.interaction();
  expect(isInteracting()).toBe(false);
  vi.advanceTimersByTime(400);
  expect(settled).toEqual([]);
  expect(called).toEqual([]);
});
