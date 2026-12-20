import { beforeAll, expect, test } from "vitest";

class AmbientLight {
  constructor(document) { this.document = document; }
  _isLightSourceDisabled() { return !!this.document.hidden; }
}

let spot;

beforeAll(async () => {
  globalThis.foundry = { canvas: { placeables: { AmbientLight } } };
  spot = await import("../../scripts/spot.js");
  spot.keepTargetsDark();
});

const light = (flags, hidden = false) => new AmbientLight({ hidden, flags: { penumbra: flags } });

test("with the Spot feature never started, a spotlight's target emits no light", () => {
  expect(light({ spot: { role: "target" } })._isLightSourceDisabled()).toBe(true);
});

test("…while its source and an ordinary light follow Foundry's own answer", () => {
  expect(light({ spot: { role: "source" } })._isLightSourceDisabled()).toBe(false);
  expect(light({})._isLightSourceDisabled()).toBe(false);
  expect(light({}, true)._isLightSourceDisabled()).toBe(true);
});
