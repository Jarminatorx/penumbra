import { describe, expect, test } from "vitest";

const hooks = {}, failures = [];
globalThis.Hooks = {
  on: (name, fn) => (hooks[name] ??= []).push(fn),
  callAll: (name, ...args) => { for (const fn of hooks[name] ?? []) fn(...args); return true; },
  onError: (location, err, data) => failures.push({ location, message: err.message, ...data })
};

const { onLightEvent, lightEventSubscribers } = await import("../../scripts/host/light-events.js");

describe("light events", () => {
  const heard = [];

  test("Foundry gets one listener for a hook, whatever the number of subscribers", () => {
    onLightEvent("updateAmbientLight", "first", (...args) => heard.push(["first", ...args]));
    onLightEvent("updateAmbientLight", "second", (...args) => heard.push(["second", ...args]));
    onLightEvent("updateToken", "first", () => heard.push(["token"]));
    expect(hooks.updateAmbientLight).toHaveLength(1);
    expect(hooks.updateToken).toHaveLength(1);
  });
  test("a hook with no subscriber gets no listener", () => {
    expect(hooks.deleteWall).toBeUndefined();
  });
  test("subscribers are called in the order they subscribed, each with the hook's arguments", () => {
    const doc = { id: "a" }, changes = { x: 1 }, options = {};
    Hooks.callAll("updateAmbientLight", doc, changes, options, "user");
    expect(heard).toEqual([["first", doc, changes, options, "user"], ["second", doc, changes, options, "user"]]);
  });
  test("a subscriber that throws is reported by its id, and the ones after it are still called", () => {
    const after = [];
    onLightEvent("createWall", "broken", () => { throw new Error("boom"); });
    onLightEvent("createWall", "sound", () => after.push("sound"));
    Hooks.callAll("createWall", {});
    expect(after).toEqual(["sound"]);
    expect(failures).toEqual([{ location: "penumbra.broken", message: "boom", msg: "penumbra | broken failed on createWall", hook: "createWall", log: "error" }]);
  });
  test("a subscriber's return value never reaches Foundry", () => {
    onLightEvent("preUpdateAmbientLight", "refuses", () => false);
    expect(hooks.preUpdateAmbientLight[0]({}, {})).toBeUndefined();
  });
  test("the subscribers of each hook are listed in calling order", () => {
    expect(lightEventSubscribers()).toEqual({
      updateAmbientLight: ["first", "second"], updateToken: ["first"], createWall: ["broken", "sound"], preUpdateAmbientLight: ["refuses"]
    });
  });
  test("a hook that is no light, token or wall change is refused", () => {
    expect(() => onLightEvent("canvasReady", "late", () => {})).toThrow('"canvasReady" is no hook for a light, token or wall');
  });
  test("a second subscription under one id for one hook is refused", () => {
    expect(() => onLightEvent("updateAmbientLight", "first", () => {})).toThrow('"first" already listens for updateAmbientLight');
  });
  test("a subscription with no function is refused", () => {
    expect(() => onLightEvent("updateAmbientLight", "empty")).toThrow('"empty" gave no function for updateAmbientLight');
  });
});
