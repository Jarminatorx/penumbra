import { expect, test } from "vitest";
import { describeLight, descriptorOf, kindState, recordKind, setKindState } from "../../scripts/light/descriptor.js";

const FIELDS = ["kind", "sizeUnit", "state", "hardShape", "cutBy", "floor", "reach", "lowShadows", "segments", "goboBase", "softSpec", "clipShape", "pool", "potential", "potentialUniforms"];

test("a source no kind has claimed is a point light, every field present", () => {
  const light = describeLight({});
  expect(Object.keys(light)).toStrictEqual(FIELDS);
  expect(light).toMatchObject({ kind: "point", sizeUnit: "px", state: null, hardShape: null, cutBy: 0, floor: null, softSpec: null, clipShape: null, pool: null, potential: null, potentialUniforms: null });
});

test("a kind's source reads its definition and its placeable's state", () => {
  const potential = { key: "beam", glsl: "" };
  recordKind({ id: "beam", sizeUnit: "deg", potential, potentialUniforms: source => ({ at: source.x }), softSpec: (source, base, cfg) => ({ base, cfg, x: source.x }), pool: () => null });
  const object = {}, source = { object, x: 7 };
  descriptorOf(source).kind = "beam";
  descriptorOf(source).reach = [1, 2];
  setKindState(object, "beam", { aim: 3 });
  const light = describeLight(source);
  expect(light).toMatchObject({ kind: "beam", sizeUnit: "deg", state: { aim: 3 }, reach: [1, 2], lowShadows: null, clipShape: null, potential });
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

test("a source naming a kind nobody registered is refused", () => {
  expect(() => describeLight({ penumbra: { kind: "ghost" } })).toThrow('the kind "ghost", which is not registered');
});

test("kind state is kept per placeable and per kind; none is null", () => {
  const light = {};
  expect(kindState(light, "spot")).toBeNull();
  setKindState(light, "spot", { geom: 1 });
  setKindState(light, "directional", null);
  expect(kindState(light, "spot")).toStrictEqual({ geom: 1 });
  expect(kindState(light, "directional")).toBeNull();
  expect(kindState(undefined, "spot")).toBeNull();
});
