import { describe, expect, test } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { aimOf, borrowTypeStates, describeLight, descriptorOf, typeState, recordLightType, setTypeState } from "../../scripts/light/descriptor.js";

const FIELDS = ["lightType", "sizeUnit", "hardShape", "cutBy", "floor", "reach", "segments", "goboBase", "direction", "beam", "softSpec", "clipShape", "pool", "potential", "potentialUniforms"];

test("a source no light type has claimed is a point light, every field present", () => {
  const light = describeLight({});
  expect(Object.keys(light)).toStrictEqual(FIELDS);
  expect(light).toMatchObject({ lightType: "point", sizeUnit: "px", hardShape: null, cutBy: 0, floor: null, direction: null, beam: null, softSpec: null, clipShape: null, pool: null, potential: null, potentialUniforms: null });
});

test("a light type's source reads its definition and its placeable's state", () => {
  const potential = { key: "beam", glsl: "" };
  recordLightType({ id: "beam", sizeUnit: "deg", potential, potentialUniforms: source => ({ at: source.x }), softSpec: (source, base, cfg) => ({ base, cfg, x: source.x }), pool: () => null });
  const object = {}, source = { object, x: 7 };
  descriptorOf(source).lightType = "beam";
  descriptorOf(source).reach = [1, 2];
  const light = describeLight(source);
  expect(light).toMatchObject({ lightType: "beam", sizeUnit: "deg", reach: [1, 2], clipShape: null, potential });
  expect(light.softSpec("b", "c")).toStrictEqual({ base: "b", cfg: "c", x: 7 });
  expect(light.potentialUniforms()).toStrictEqual({ at: 7 });
  expect(light.pool()).toBeNull();
});

test("the hard shape: the one kept beside a wider drawn shape, else the drawn shape", () => {
  const drawn = { points: [0, 0, 9, 0, 0, 9] }, hard = { points: [0, 0, 1, 0, 0, 1] };
  expect(describeLight({ shape: drawn }).hardShape).toBe(drawn);
  const widened = { shape: drawn };
  descriptorOf(widened).hardShape = hard;
  expect(describeLight(widened).hardShape).toBe(hard);
});

test("a source naming a light type nobody registered is refused", () => {
  expect(() => describeLight({ penumbra: { lightType: "ghost" } })).toThrow('the light type "ghost", which is not registered');
});

test("light type state is kept per placeable and per light type; none is null", () => {
  const light = {};
  expect(typeState(light, "spot")).toBeNull();
  setTypeState(light, "spot", { geom: 1 });
  setTypeState(light, "directional", null);
  expect(typeState(light, "spot")).toStrictEqual({ geom: 1 });
  expect(typeState(light, "directional")).toBeNull();
  expect(typeState(undefined, "spot")).toBeNull();
});

describe("where a light points", () => {
  recordLightType({ id: "sun", sizeUnit: "deg", direction: ({ rotation, toLight, altitude }) => ({ rotation, toLight, altitude }) });
  recordLightType({ id: "lamp", sizeUnit: "px", beam: ({ target, height }) => ({ target, frameHeight: height }) });

  test("a light type names its light's direction or beam from the state it keeps; the other is null", () => {
    const sun = {}, lamp = {}, plain = {};
    setTypeState(sun, "sun", { rotation: 90, toLight: 180, altitude: 30, extra: true });
    setTypeState(lamp, "lamp", { target: { x: 1, y: 2 }, height: 300 });
    expect(aimOf(sun)).toStrictEqual({ direction: { rotation: 90, toLight: 180, altitude: 30 }, beam: null });
    expect(aimOf(lamp)).toStrictEqual({ direction: null, beam: { target: { x: 1, y: 2 }, frameHeight: 300 } });
    expect(aimOf(plain)).toStrictEqual({ direction: null, beam: null });
  });
  test("describeLight gives the same for a source's own placeable", () => {
    const object = {};
    setTypeState(object, "sun", { rotation: 0, toLight: 90, altitude: 45 });
    expect(describeLight({ object })).toMatchObject({ direction: { rotation: 0, toLight: 90, altitude: 45 }, beam: null });
  });
  test("a stand-in borrows each light type's state from the first placeable that holds one", () => {
    const copy = {}, preview = {}, original = {};
    setTypeState(original, "sun", { rotation: 1 });
    setTypeState(original, "lamp", { target: null, height: 5 });
    setTypeState(preview, "lamp", { target: null, height: 9 });
    borrowTypeStates(copy, [preview, original]);
    expect(typeState(copy, "sun")).toBe(typeState(original, "sun"));
    expect(typeState(copy, "lamp")).toBe(typeState(preview, "lamp"));
    borrowTypeStates(copy, [{}, {}]);
    expect(typeState(copy, "sun")).toBeNull();
  });
  test("no effect takes a light type's state by the light type's name", () => {
    const scripts = new URL("../../scripts/", import.meta.url);
    const files = [...readdirSync(new URL("effects/", scripts), { recursive: true }).filter(f => f.endsWith(".js")).map(f => `effects/${f}`)];
    expect(files.filter(f => /\btypeState\(/.test(readFileSync(new URL(f, scripts), "utf8")))).toEqual([]);
  });
});
