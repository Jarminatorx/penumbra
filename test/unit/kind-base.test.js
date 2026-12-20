import { describe, expect, test } from "vitest";
import { registerKind, sourceClassOf } from "../../scripts/light/kinds/base.js";
import { replaceShapePoints } from "../../scripts/light/polygon.js";

const whole = () => ({ id: "lamp", isKind: () => true, patches: ["gobo"], sizeUnit: "px", sourceData: (light, data) => ({ state: {}, data }), writeUniforms() {}, log() {} });
const without = field => { const d = whole(); delete d[field]; return d; };

describe("a light kind's definition is checked when it registers", () => {
  for (const field of ["id", "isKind", "patches", "sizeUnit", "sourceData", "writeUniforms", "log"]) {
    test(`without ${field}: the error names the field`, () => {
      expect(() => registerKind(without(field))).toThrow(`the required field "${field}" is missing`);
    });
  }
  test("the error names the kind", () => {
    expect(() => registerKind(without("patches"))).toThrow('light kind "lamp"');
  });
  test("a field of the wrong type is refused, with the type it must have", () => {
    expect(() => registerKind({ ...whole(), patches: "gobo" })).toThrow('the field "patches" is string; it must be array');
  });
  test("an unknown field is refused", () => {
    expect(() => registerKind({ ...whole(), softness: 1 })).toThrow('"softness" is no field of a light kind');
  });
  test("a size unit other than px or deg is refused", () => {
    expect(() => registerKind({ ...whole(), sizeUnit: "ft" })).toThrow('the field "sizeUnit" is "ft"; it must be "px" or "deg"');
  });
  test("a potential comes with its uniforms", () => {
    expect(() => registerKind({ ...whole(), potential: { key: "k", glsl: "" } })).toThrow('"potential" and "potentialUniforms" come together');
  });
  test("no definition at all is refused", () => {
    expect(() => registerKind(null)).toThrow("the definition is no object");
  });
  test("the source class is checked the same way", () => {
    expect(() => sourceClassOf(without("writeUniforms"))).toThrow('the required field "writeUniforms" is missing');
  });
});

test("replaceShapePoints keeps the polygon and renews what it derives from its points", () => {
  const shape = { points: [0, 0], _isPositive: true, bounds: "old", getBounds: () => "new" };
  replaceShapePoints(shape, [1, 2, 3, 4, 5, 6]);
  expect(shape).toMatchObject({ points: [1, 2, 3, 4, 5, 6], _isPositive: undefined, bounds: "new" });
});
