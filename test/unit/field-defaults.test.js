import { beforeAll, describe, expect, test } from "vitest";

describe("right-click Reset to default", () => {
  let defaultFor;
  beforeAll(async () => { ({ _test: { defaultFor } } = await import("../../scripts/ui/light-sheet/field-menu.js")); });
  const doc = { constructor: { schema: { getField: name => (name === "config.luminosity" ? { initial: 0.5 } : undefined) } } };
  const d = name => defaultFor(doc, name)?.value;

  test("Light Radius resets to Dim 50, Bright 20 (0.53.5)", () => {
    expect(d("config.dim")).toBe(50);
    expect(d("config.bright")).toBe(20);
  });
  test("other Foundry fields keep their own default", () => {
    expect(d("config.luminosity")).toBe(0.5);
  });
});
