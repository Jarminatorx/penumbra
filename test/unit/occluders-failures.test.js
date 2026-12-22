// Kept beside test/e2e/walls.spec.js: a failing Wall Profile or light shape cannot be staged in Foundry, and the 1e-6 tolerance is arithmetic.
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { finishShapes } from "../../scripts/light/shape/finish.js";
import { LAMP, edge, modules, sceneCanvas, wallProfile } from "./occluders-scene.js";

globalThis.Hooks = { on() {}, once() {}, call: () => true, callAll: () => true };
globalThis.game = { settings: { get() {}, register() {} }, i18n: { localize: k => k }, user: { isGM: true }, modules };
globalThis.CONST = {
  EDGE_SENSE_TYPES: { NONE: 0, LIMITED: 10, NORMAL: 20, PROXIMITY: 30, DISTANCE: 40 },
  WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 }
};
globalThis.canvas = sceneCanvas();

const { occluders } = await import("../../scripts/host/walls/occluders.js");
const one = (id, options) => occluders([edge(id)], options)[0];

test("an edge with no ends is skipped", () => {
  expect(occluders([{ id: "bare", light: 20 }, null])).toStrictEqual([]);
});

test("a light-only edge stands on the floor to within 1e-6, the tolerance spanCover uses", () => {
  const raisedBy = bottom => {
    wallProfile.registered.set("sd.panel", { role: "light", bottom, top: Infinity });
    try { return occluders([edge("sd.panel")], { lightEdges: "standing" }).length; }
    finally { wallProfile.registered.set("sd.panel", { role: "light", bottom: 0, top: Infinity }); }
  };
  expect(raisedBy(1e-7)).toBe(1);
  expect(raisedBy(0.005)).toBe(0);
});

describe("Wall Profile fails", () => {
  const real = wallProfile.api.sweepBounds;
  beforeAll(() => { wallProfile.api.sweepBounds = () => { throw new Error("heights"); }; });
  afterAll(() => { wallProfile.api.sweepBounds = real; });

  test("the error is thrown", () => { expect(() => one("wall.low")).toThrow("heights"); });
  test("onHeightError: it gets the error and the edge counts as full height", () => {
    const seen = [];
    expect(one("wall.low", { onHeightError: err => seen.push(err.message) })).toMatchObject({ bottom: -Infinity, top: Infinity });
    expect(seen).toStrictEqual(["heights"]);
  });
});

test("a hard cut that fails is reported once and the light keeps its shape", () => {
  globalThis.ClipperLib = createRequire(import.meta.url)("clipper-lib");
  const circle = Array.from({ length: 64 }, (_, i) => [LAMP.x + LAMP.range * Math.cos(i / 64 * 2 * Math.PI), LAMP.y + LAMP.range * Math.sin(i / 64 * 2 * Math.PI)]).flat();
  const source = {
    x: LAMP.x, y: LAMP.y, radius: LAMP.range, shape: { points: circle }, level: { edges: { values() { throw new Error("no edges"); } } },
    data: { x: LAMP.x, y: LAMP.y, bright: LAMP.range, dim: LAMP.range, elevation: LAMP.z },
    object: { document: { documentName: "AmbientLight", elevation: LAMP.z } }
  };
  const said = [], was = console.error;
  console.error = (...a) => said.push(a);
  try { finishShapes(source); finishShapes(source); }
  finally { console.error = was; delete globalThis.ClipperLib; }
  expect(said).toHaveLength(1);
  expect(source.shape.points).toBe(circle);
});
