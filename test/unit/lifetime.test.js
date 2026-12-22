// The registry's own rules: order, refusal, and a thrower reported. A disposer that throws cannot be staged in Foundry; test/e2e/seams.spec.js reads the real list.
import { describe, expect, test } from "vitest";

const hooks = {}, failures = [];
globalThis.Hooks = {
  on: (name, fn) => (hooks[name] ??= []).push(fn),
  callAll: (name, ...args) => { for (const fn of hooks[name] ?? []) fn(...args); return true; },
  onError: (location, err, data) => failures.push({ location, message: err.message, ...data })
};

const { onTearDown, tearDownOrder } = await import("../../scripts/host/lifecycle/lifetime.js");

describe("canvas teardown", () => {
  const disposed = [];

  test("nothing listens for a teardown until something registers", () => {
    expect(hooks.canvasTearDown).toBeUndefined();
  });
  test("Foundry gets one listener, whatever the number of disposers", () => {
    onTearDown("first", () => disposed.push("first"));
    onTearDown("second", () => disposed.push("second"));
    expect(hooks.canvasTearDown).toHaveLength(1);
  });
  test("a teardown calls the disposers in the order they registered, and the next teardown calls them again", () => {
    Hooks.callAll("canvasTearDown", {}, {});
    expect(disposed).toEqual(["first", "second"]);
    Hooks.callAll("canvasTearDown", {}, {});
    expect(disposed).toEqual(["first", "second", "first", "second"]);
  });
  test("a disposer that throws is reported by its id, and the ones after it are still called", () => {
    disposed.length = 0;
    onTearDown("broken", () => { throw new Error("boom"); });
    onTearDown("last", () => disposed.push("last"));
    Hooks.callAll("canvasTearDown", {}, {});
    expect(disposed).toEqual(["first", "second", "last"]);
    expect(failures).toEqual([{ location: "penumbra.broken", message: "boom", msg: "penumbra | broken failed at canvas teardown", hook: "canvasTearDown", log: "error" }]);
  });
  test("the disposers are listed in calling order", () => {
    expect(tearDownOrder()).toEqual(["first", "second", "broken", "last"]);
  });
  test("a second disposer under one id is refused", () => {
    expect(() => onTearDown("first", () => {})).toThrow('"first" is already registered');
  });
  test("a registration with no function is refused", () => {
    expect(() => onTearDown("empty")).toThrow('"empty" gave no function');
  });
});
