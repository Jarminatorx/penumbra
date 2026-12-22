import { describe, expect, test } from "vitest";
import { defineFeature, isRunning } from "../../scripts/host/lifecycle/feature.js";

describe("defineFeature", () => {
  test("a part with an id alone gets the rest of the contract", () => {
    const feature = defineFeature({ id: "plain" });
    expect(Object.keys(feature)).toEqual(["id", "toggle", "api", "registerSettings", "init", "ready", "isActive", "diagnose"]);
    expect(feature.toggle).toBeNull();
    expect(feature.api).toEqual({});
    expect(feature.registerSettings()).toBeUndefined();
    expect(feature.ready()).toBeUndefined();
    expect(feature.diagnose()).toBeNull();
  });
  test("it counts as active once init has returned", () => {
    const seen = [];
    const feature = defineFeature({ id: "starts", init: host => { seen.push(host); } });
    expect(feature.isActive()).toBe(false);
    feature.init("host");
    expect(seen).toEqual(["host"]);
    expect(feature.isActive()).toBe(true);
  });
  test("an init that throws leaves it inactive", () => {
    const feature = defineFeature({ id: "breaks", init() { throw new Error("boom"); } });
    expect(() => feature.init({})).toThrow("boom");
    expect(feature.isActive()).toBe(false);
  });
  test("a part's own isActive is asked in place of that", () => {
    const feature = defineFeature({ id: "own", isActive: () => false });
    feature.init({});
    expect(feature.isActive()).toBe(false);
  });
  test("the object and its API names cannot be changed", () => {
    const feature = defineFeature({ id: "fixed", api: { name: 1 } });
    expect(() => { feature.id = "other"; }).toThrow(TypeError);
    expect(() => { feature.api.name = 2; }).toThrow(TypeError);
  });
  test("it throws for no id, an unknown member and a member of the wrong type", () => {
    expect(() => defineFeature({})).toThrow("a feature needs an id");
    expect(() => defineFeature({ id: "typo", redy() {} })).toThrow('feature "typo" has an unknown member "redy"');
    expect(() => defineFeature({ id: "wrong", init: true })).toThrow('feature "wrong": init is no function');
    expect(() => defineFeature({ id: "wrong", toggle: true })).toThrow('feature "wrong": toggle is no setting key');
  });
});

describe("isRunning", () => {
  test("a part runs once its init has returned", () => {
    const feature = defineFeature({ id: "lamp" });
    expect(isRunning("lamp")).toBe(false);
    feature.init({});
    expect(isRunning("lamp")).toBe(true);
  });
  test("a part whose init throws does not run", () => {
    const feature = defineFeature({ id: "broken", init() { throw new Error("boom"); } });
    expect(() => feature.init({})).toThrow("boom");
    expect(isRunning("broken")).toBe(false);
  });
  test("an id no part was defined with is an error", () => {
    expect(() => isRunning("nobody")).toThrow('no feature named "nobody" is defined');
  });
});
