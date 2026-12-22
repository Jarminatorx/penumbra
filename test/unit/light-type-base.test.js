import { describe, expect, test } from "vitest";
import { registerLightType, sourceClassOf } from "../../scripts/light/types/base.js";
import { replaceShapePoints } from "../../scripts/light/shape/polygon.js";

const whole = () => ({ id: "lamp", isType: () => true, patches: ["gobo"], sizeUnit: "px", sourceData: (light, data) => ({ state: {}, data }), writeUniforms() {}, log() {} });
const without = field => { const d = whole(); delete d[field]; return d; };

describe("a light type's definition is checked when it registers", () => {
  for (const field of ["id", "isType", "patches", "sizeUnit", "sourceData", "writeUniforms", "log"]) {
    test(`without ${field}: the error names the field`, () => {
      expect(() => registerLightType(without(field))).toThrow(`the required field "${field}" is missing`);
    });
  }
  test("the error names the light type", () => {
    expect(() => registerLightType(without("patches"))).toThrow('light type "lamp"');
  });
  test("a field of the wrong type is refused, with the type it must have", () => {
    expect(() => registerLightType({ ...whole(), patches: "gobo" })).toThrow('the field "patches" is string; it must be array');
  });
  test("an unknown field is refused", () => {
    expect(() => registerLightType({ ...whole(), softness: 1 })).toThrow('"softness" is no field of a light type');
  });
  test("a size unit other than px or deg is refused", () => {
    expect(() => registerLightType({ ...whole(), sizeUnit: "ft" })).toThrow('the field "sizeUnit" is "ft"; it must be "px" or "deg"');
  });
  test("a potential comes with its uniforms", () => {
    expect(() => registerLightType({ ...whole(), potential: { key: "k", glsl: "" } })).toThrow('"potential" and "potentialUniforms" come together');
  });
  test("no definition at all is refused", () => {
    expect(() => registerLightType(null)).toThrow("the definition is no object");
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
