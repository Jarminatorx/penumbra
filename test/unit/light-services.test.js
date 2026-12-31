import { describe, expect, test } from "vitest";
import { maskService, provideMaskService } from "../../scripts/light/shape/mask-service.js";
import { finishShapes, onShapesFinished } from "../../scripts/light/shape/finish.js";

describe("the mask service", () => {
  const whole = () => ({ isSoft: () => true, bulbOf: () => ({ px: 9 }), shadowTintOf: () => "#102030", tintIsDim: () => true, litTest: () => () => 1, groundShade: () => null, maskOf: () => ({ rect: [0, 0, 1, 1] }), onMaskDrawn: () => () => {} });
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
  for (const name of ["isSoft", "bulbOf", "shadowTintOf", "tintIsDim", "litTest", "groundShade", "maskOf", "onMaskDrawn"]) {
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
