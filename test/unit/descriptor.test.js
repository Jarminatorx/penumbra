import { describe, expect, test } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { aimOf, borrowKindStates, describeLight, descriptorOf, kindState, recordKind, setKindState } from "../../scripts/light/descriptor.js";

const FIELDS = ["kind", "sizeUnit", "hardShape", "cutBy", "floor", "reach", "segments", "goboBase", "direction", "beam", "softSpec", "clipShape", "pool", "potential", "potentialUniforms"];

test("a source no kind has claimed is a point light, every field present", () => {
  const light = describeLight({});
  expect(Object.keys(light)).toStrictEqual(FIELDS);
  expect(light).toMatchObject({ kind: "point", sizeUnit: "px", hardShape: null, cutBy: 0, floor: null, direction: null, beam: null, softSpec: null, clipShape: null, pool: null, potential: null, potentialUniforms: null });
});

test("a kind's source reads its definition and its placeable's state", () => {
  const potential = { key: "beam", glsl: "" };
  recordKind({ id: "beam", sizeUnit: "deg", potential, potentialUniforms: source => ({ at: source.x }), softSpec: (source, base, cfg) => ({ base, cfg, x: source.x }), pool: () => null });
  const object = {}, source = { object, x: 7 };
  descriptorOf(source).kind = "beam";
  descriptorOf(source).reach = [1, 2];
  const light = describeLight(source);
  expect(light).toMatchObject({ kind: "beam", sizeUnit: "deg", reach: [1, 2], clipShape: null, potential });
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

describe("where a light points", () => {
  recordKind({ id: "sun", sizeUnit: "deg", direction: ({ rotation, toLight, altitude }) => ({ rotation, toLight, altitude }) });
  recordKind({ id: "lamp", sizeUnit: "px", beam: ({ target, height }) => ({ target, frameHeight: height }) });

  test("a kind names its light's direction or beam from the state it keeps; the other is null", () => {
    const sun = {}, lamp = {}, plain = {};
    setKindState(sun, "sun", { rotation: 90, toLight: 180, altitude: 30, extra: true });
    setKindState(lamp, "lamp", { target: { x: 1, y: 2 }, height: 300 });
    expect(aimOf(sun)).toStrictEqual({ direction: { rotation: 90, toLight: 180, altitude: 30 }, beam: null });
    expect(aimOf(lamp)).toStrictEqual({ direction: null, beam: { target: { x: 1, y: 2 }, frameHeight: 300 } });
    expect(aimOf(plain)).toStrictEqual({ direction: null, beam: null });
  });
  test("describeLight gives the same for a source's own placeable", () => {
    const object = {};
    setKindState(object, "sun", { rotation: 0, toLight: 90, altitude: 45 });
    expect(describeLight({ object })).toMatchObject({ direction: { rotation: 0, toLight: 90, altitude: 45 }, beam: null });
  });
  test("a stand-in borrows each kind's state from the first placeable that holds one", () => {
    const copy = {}, preview = {}, original = {};
    setKindState(original, "sun", { rotation: 1 });
    setKindState(original, "lamp", { target: null, height: 5 });
    setKindState(preview, "lamp", { target: null, height: 9 });
    borrowKindStates(copy, [preview, original]);
    expect(kindState(copy, "sun")).toBe(kindState(original, "sun"));
    expect(kindState(copy, "lamp")).toBe(kindState(preview, "lamp"));
    borrowKindStates(copy, [{}, {}]);
    expect(kindState(copy, "sun")).toBeNull();
  });
  test("no effect takes a kind's state by the kind's name", () => {
    const scripts = new URL("../../scripts/", import.meta.url);
    const files = [...readdirSync(new URL("effects/", scripts), { recursive: true }).filter(f => f.endsWith(".js")).map(f => `effects/${f}`), "volumes.js", "exposure.js"];
    expect(files.filter(f => /\bkindState\(/.test(readFileSync(new URL(f, scripts), "utf8")))).toEqual([]);
  });
});
