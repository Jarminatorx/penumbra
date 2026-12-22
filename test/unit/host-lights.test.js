import { afterEach, describe, expect, test } from "vitest";
import { emits, isGlobalLight, lightSources, typeInForce, sourceRadius } from "../../scripts/host/scene/lights.js";
import { gridSize } from "../../scripts/host/scene/canvas.js";
import { standInFeatures } from "./running.js";

const running = await standInFeatures(["spot", "directional"]);

describe("isGlobalLight: by the type Foundry declares on the class", () => {
  class GlobalLightSource { static sourceType = "GlobalLight"; }
  class SystemGlobal extends GlobalLightSource {}
  class PointLightSource { static sourceType = "light"; }
  test("Foundry's global light, and a system's subclass of it", () => {
    expect(isGlobalLight(new GlobalLightSource())).toBe(true);
    expect(isGlobalLight(new SystemGlobal())).toBe(true);
  });
  test("a point light, whatever its class is called", () => {
    expect(isGlobalLight(new PointLightSource())).toBe(false);
    expect(isGlobalLight(new (class GlobalLamp extends PointLightSource {})())).toBe(false);
  });
});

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

describe("typeInForce", () => {
  const doc = flags => ({ flags: { penumbra: flags } });
  const spot = doc({ spot: { role: "source" } }), target = doc({ spot: { role: "target" } }), sun = doc({ directional: { altitude: 45 } });
  afterEach(() => running.clear());
  test("the flagged light type while its feature runs", () => {
    running.add("spot"); running.add("directional");
    expect([spot, target, sun, doc({})].map(typeInForce)).toStrictEqual(["spot", "target", "directional", "point"]);
  });
  test("a point light with the feature off; a target stays a target", () => {
    expect([spot, target, sun].map(typeInForce)).toStrictEqual(["point", "target", "point"]);
  });
});

describe("what the canvas holds", () => {
  afterEach(() => { delete globalThis.canvas; });
  test("before a canvas exists: no light sources, and a square of 100 px", () => {
    expect([...lightSources()]).toEqual([]);
    expect(gridSize()).toBe(100);
  });
  test("on a canvas: its light sources and its grid", () => {
    globalThis.canvas = { effects: { lightSources: new Map([["a", "lamp"], ["b", "spot"]]) }, dimensions: { size: 140 } };
    expect([...lightSources()]).toEqual(["lamp", "spot"]);
    expect(gridSize()).toBe(140);
  });
});
