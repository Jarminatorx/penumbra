import { expect, test } from "vitest";
import { host } from "../../scripts/host/index.js";
import { fakeHost } from "./fake-host.js";

test("the fake host answers every name of the real one, and the runner's diagnose", () => {
  const fake = fakeHost();
  for (const name of [...Object.keys(host), "diagnose"]) expect(typeof fake[name], name).toBe("function");
});

test("the host cannot be changed by a part", () => {
  expect(() => { host.wrap = () => {}; }).toThrow(TypeError);
});
