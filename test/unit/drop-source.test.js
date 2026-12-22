import { beforeAll, describe, expect, test } from "vitest";

describe("dropLightSource (0.53.5)", () => {
  let dropLightSource;
  beforeAll(async () => { ({ dropLightSource } = await import("../../scripts/host/scene/lights.js")); });

  test("a darkness source switched back to a light: destroyed, out of darknessSources, the light's source cleared", () => {
    const dark = { sourceId: "AmbientLight.a", destroyed: false, destroy() { this.destroyed = true; } };
    const other = { sourceId: "AmbientLight.b", destroy() {} };
    globalThis.canvas = { effects: { lightSources: new Map([["AmbientLight.b", other]]), darknessSources: new Map([["AmbientLight.a", dark]]) } };
    const light = { sourceId: "AmbientLight.a", lightSource: dark };
    dropLightSource(light);
    expect(dark.destroyed).toBe(true);
    expect(canvas.effects.darknessSources.has("AmbientLight.a")).toBe(false);
    expect(canvas.effects.lightSources.has("AmbientLight.b")).toBe(true);
    expect(light.lightSource).toBeUndefined();
  });
  test("a newer source under the same id is kept", () => {
    const newer = { sourceId: "AmbientLight.c", destroy() {} }, old = { sourceId: "AmbientLight.c", destroy() {} };
    globalThis.canvas = { effects: { lightSources: new Map([["AmbientLight.c", newer]]), darknessSources: new Map() } };
    dropLightSource({ sourceId: "AmbientLight.c", lightSource: old });
    expect(canvas.effects.lightSources.get("AmbientLight.c")).toBe(newer);
  });
});
