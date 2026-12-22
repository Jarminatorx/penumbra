import { expect, test } from "vitest";
import { feature } from "../../scripts/light/look/dark-targets.js";
import { fakeHost } from "./fake-host.js";

const host = fakeHost();
feature.init(host);

const disabled = (flags, hidden = false) => {
  const light = { document: { hidden, flags: { penumbra: flags } } };
  return host.callWrapped("foundry.canvas.placeables.AmbientLight.prototype._isLightSourceDisabled", light, function () { return !!this.document.hidden; });
};

test("with the Spot feature never started, a spotlight's target emits no light", () => {
  expect(disabled({ spot: { role: "target" } })).toBe(true);
});

test("…while its source and an ordinary light follow Foundry's own answer", () => {
  expect(disabled({ spot: { role: "source" } })).toBe(false);
  expect(disabled({})).toBe(false);
  expect(disabled({}, true)).toBe(true);
});
