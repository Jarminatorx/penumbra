import { describe, expect, test } from "vitest";
import { maskService, provideMaskService, provideShade, shadesOf } from "../../scripts/light/shape/mask-service.js";
import { finishShapes, onShapesFinished } from "../../scripts/light/shape/finish.js";

describe("the mask service", () => {
  const whole = () => ({ isSoft: () => true, bulbOf: () => ({ px: 9 }), shadowTintOf: () => "#102030", tintIsDim: () => true, litTest: () => () => 1, maskOf: () => ({ rect: [0, 0, 1, 1] }), onMaskDrawn: () => () => {} });
  test("with no provider: hard shadows, no bulb, no Shadow Tint, no lit test, no mask", () => {
    const service = maskService();
    expect([service.isSoft({}), service.bulbOf({}), service.shadowTintOf({}), service.tintIsDim({}), service.litTest({}), service.maskOf({})]).toStrictEqual([false, null, "", false, null, null]);
  });
  test("with no provider: a listener for a drawn mask gets a function that ends the subscription, and no call", () => {
    let calls = 0;
    const stop = maskService().onMaskDrawn(() => { calls++; });
    expect(stop()).toBeUndefined();
    expect(calls).toBe(0);
  });
  for (const name of ["isSoft", "bulbOf", "shadowTintOf", "tintIsDim", "litTest", "maskOf", "onMaskDrawn"]) {
    test(`a provider without ${name} is refused by name, and the fallback stays`, () => {
      const lacking = whole();
      delete lacking[name];
      expect(() => provideMaskService(lacking)).toThrow(`the provider lacks "${name}"`);
      expect(maskService().isSoft({})).toBe(false);
    });
  }
  test("a provider answers until it is withdrawn; a second one is refused meanwhile", () => {
    const first = whole(), withdraw = provideMaskService(first);
    expect(maskService()).toBe(first);
    expect(() => provideMaskService(whole())).toThrow("a provider is already registered");
    withdraw();
    expect(maskService().shadowTintOf({})).toBe("");
  });
});

describe("the seam for another module's shade of a light", () => {
  const glass = { texture: { id: "glass" }, rect: [0, 0, 100, 100], format: "module-own" };
  test("no module registered: no shades", () => {
    expect(shadesOf({})).toStrictEqual([]);
  });
  test("a registered module's shade is listed under its id, for the sources it answers", () => {
    const lit = {}, withdraw = provideShade("glass-module", source => (source === lit ? glass : null));
    try {
      expect(shadesOf(lit)).toStrictEqual([{ id: "glass-module", ...glass }]);
      expect(shadesOf({})).toStrictEqual([]);
      expect(() => provideShade("glass-module", () => null)).toThrow('the shade source "glass-module" is already registered');
    } finally { withdraw(); }
    expect(shadesOf(lit)).toStrictEqual([]);
  });
  test("a source with no id or no function is refused", () => {
    expect(() => provideShade("", () => null)).toThrow("a shade source needs an id");
    expect(() => provideShade("glass-module", null)).toThrow('the shade source "glass-module" gave no function');
  });
  test("a module's error surfaces", () => {
    const withdraw = provideShade("broken", () => { throw new Error("no mask yet"); });
    try { expect(() => shadesOf({})).toThrow("no mask yet"); }
    finally { withdraw(); }
  });
});

describe("shape finishing", () => {
  test("finishers run in the order registered, each with the source, until taken out", () => {
    const seen = [], source = { shape: null };
    const forgetA = onShapesFinished(s => seen.push(["a", s]));
    const forgetB = onShapesFinished(s => seen.push(["b", s]));
    finishShapes(source);
    forgetA();
    finishShapes(source);
    forgetB();
    finishShapes(source);
    expect(seen).toStrictEqual([["a", source], ["b", source], ["b", source]]);
  });
  test("each run clears the hard shape a finisher kept last time", () => {
    const source = { shape: null, penumbra: { lightType: "point", hardShape: { points: [] }, cutBy: 3 } };
    finishShapes(source);
    expect(source.penumbra).toMatchObject({ hardShape: null, cutBy: 0 });
  });
});
