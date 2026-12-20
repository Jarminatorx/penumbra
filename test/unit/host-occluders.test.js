// host/occluders.js on the collectors' scene (occluders-scene.js): each option, one rule.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { LAMP, edge, levelEdges, modules, sceneCanvas, wallProfile } from "./occluders-scene.js";

globalThis.game = { modules };
globalThis.CONST = {
  EDGE_SENSE_TYPES: { NONE: 0, LIMITED: 10, NORMAL: 20, PROXIMITY: 30, DISTANCE: 40 },
  WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 }
};
globalThis.canvas = sceneCanvas();

const { occluders, isOpenDoor, shinesThrough, isSceneBound } = await import("../../scripts/host/occluders.js");

const BASE = ["mod.loose", "ot.other", "sd.lintel", "sd.panel", "sd.piece", "sd.rise", "sd.sink", "wall.blocks", "wall.doorShut", "wall.far", "wall.hang", "wall.inline", "wall.limited", "wall.low", "wall.over", "wall.passes", "wall.plain", "wall.proximity"];
const ids = options => occluders(levelEdges.values(), options).map(s => s.id).sort();
const base = ({ less = [], more = [] } = {}) => [...BASE.filter(id => !less.includes(id)), ...more].sort();
const one = (id, options) => occluders([edge(id)], options)[0];

test("a segment: id, ends, bounds in scene units, limited, the blocked side, role and the edge", () => {
  expect(one("wall.low")).toStrictEqual({ id: "wall.low", ax: 300, ay: 450, bx: 700, by: 450, bottom: 0, top: 4, limited: false, oneWay: 0, role: null, edge: edge("wall.low") });
  expect(one("wall.limited").limited).toBe(true);
  expect(one("sd.sink")).toMatchObject({ role: "light", bottom: 0, top: 4 });
  expect(one("ot.other")).toMatchObject({ role: "other", bottom: 0, top: 12 });
  expect(one("sd.piece")).toMatchObject({ role: "piece", bottom: 0, top: 8 });
  expect(one("sd.lintel")).toMatchObject({ role: "lintel", bottom: 8, top: Infinity });
});

test("no options: the level's edges that stop light, less bounds, darkness, glass and an open door's own edge", () => {
  expect(ids()).toStrictEqual(base());
});
test("an edge with no ends is skipped", () => {
  expect(occluders([{ id: "bare", light: 20 }, null])).toStrictEqual([]);
});

describe("senses", () => {
  test("any: Distance walls count", () => { expect(ids({ senses: "any" })).toStrictEqual(base({ more: ["wall.distance"] })); });
  test("normal: Normal walls only", () => { expect(ids({ senses: "normal" })).toStrictEqual(base({ less: ["wall.limited", "wall.proximity"] })); });
  test("every: the edges as laid out, with no sense, door-state or glass test", () => {
    expect(ids({ senses: "every" })).toStrictEqual(base({ more: ["wall.window", "wall.distance", "wall.doorOpen", "sd.glass"] }));
  });
});

test("chosenBy sweep: an open door's edge and a darkness edge count, as Foundry chose them", () => {
  expect(ids({ chosenBy: "sweep" })).toStrictEqual(base({ more: ["wall.doorOpen", "dark.source"] }));
});
test("bounds inner: the inner bounds count, the outer never", () => {
  expect(ids({ bounds: "inner" })).toStrictEqual(base({ more: ["innerBounds.top"] }));
  expect(ids({ bounds: "inner", chosenBy: "sweep", senses: "every" })).not.toContain("outerBounds.top");
});

describe("oneWay", () => {
  test("mark: both count, each with the side it blocks from", () => {
    expect(one("wall.blocks").oneWay).toBe(1);
    expect(one("wall.passes").oneWay).toBe(-1);
  });
  test("drop: neither counts", () => { expect(ids({ oneWay: "drop" })).toStrictEqual(base({ less: ["wall.blocks", "wall.passes"] })); });
  test("from a point: the one it shines through is left out", () => { expect(ids({ oneWay: { from: LAMP } })).toStrictEqual(base({ less: ["wall.passes"] })); });
  test("toward a direction: the same test from far off", () => {
    expect(ids({ oneWay: { toward: 90 } })).toStrictEqual(base({ less: ["wall.passes"] }));
    expect(ids({ oneWay: { toward: 270 } })).toStrictEqual(base({ less: ["wall.blocks"] }));
  });
});

describe("lightEdges", () => {
  test("none", () => { expect(ids({ lightEdges: "none" })).toStrictEqual(base({ less: ["sd.panel", "sd.rise", "sd.sink"] })); });
  test("standing: on the floor", () => {
    expect(ids({ lightEdges: "standing" })).toStrictEqual(base({ less: ["sd.rise"] }));
    expect(ids({ lightEdges: "standing", floor: 4 })).toStrictEqual(base());
  });
  test("standing: within 1e-6 of the floor, the tolerance spanCover uses", () => {
    const raisedBy = bottom => {
      wallProfile.registered.set("sd.panel", { role: "light", bottom, top: Infinity });
      try { return occluders([edge("sd.panel")], { lightEdges: "standing" }).length; }
      finally { wallProfile.registered.set("sd.panel", { role: "light", bottom: 0, top: Infinity }); }
    };
    expect(raisedBy(1e-7)).toBe(1);
    expect(raisedBy(0.005)).toBe(0);
  });
  test("tall: from the floor to their wall's top", () => { expect(ids({ lightEdges: "tall" })).toStrictEqual(base({ less: ["sd.rise", "sd.sink"] })); });
  test("lightEdgesOnly", () => { expect(ids({ lightEdgesOnly: true })).toStrictEqual(["sd.panel", "sd.rise", "sd.sink"]); });
});

describe("heights", () => {
  test("heights false: every edge is full height", () => {
    expect(one("wall.low", { heights: false })).toMatchObject({ bottom: -Infinity, top: Infinity });
  });
  test("cover any: some of floor to z", () => { expect(ids({ cover: { z: 10, keep: "any" } })).toStrictEqual(base({ less: ["wall.over"] })); });
  test("cover full: all of floor to z", () => {
    expect(ids({ cover: { z: 10, keep: "full" } })).toStrictEqual(base({ less: ["wall.over", "wall.low", "wall.hang", "sd.sink", "sd.rise", "sd.piece", "sd.lintel"] }));
  });
  test("cover partial", () => { expect(ids({ cover: { z: 10, keep: "partial" } })).toStrictEqual(["sd.lintel", "sd.piece", "sd.rise", "sd.sink", "wall.hang", "wall.low"]); });
  test("level: Default Wall Height counts from its floor", () => {
    wallProfile.defaultHeight = 10;
    try {
      expect(one("wall.plain", { level: { elevation: { base: 5 } } }).top).toBe(15);
      expect(one("wall.plain").top).toBe(10);
    } finally { wallProfile.defaultHeight = 0; }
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
});

test("within: nearer than the range", () => {
  expect(ids({ within: { x: LAMP.x, y: LAMP.y, range: LAMP.range } })).toStrictEqual(base({ less: ["wall.far"] }));
});

test("glass (lightFilter) passes whatever its light sense and whoever chose it; laid out, it is an edge like any other", () => {
  const glass = [{ ...edge("sd.glass"), light: 20 }, { ...edge("wall.plain"), lightFilter: {} }];
  expect(occluders(glass)).toHaveLength(0);
  expect(occluders(glass, { chosenBy: "sweep", senses: "any" })).toHaveLength(0);
  expect(occluders(glass, { senses: "every" })).toHaveLength(2);
});

test("isOpenDoor: the open door's own edge, and no edge in its doorway", () => {
  expect(isOpenDoor(edge("wall.doorOpen"))).toBe(true);
  expect(isOpenDoor(edge("wall.doorShut"))).toBe(false);
  expect(isOpenDoor(edge("sd.panel"))).toBe(false);
});
test("shinesThrough: a one-way edge from its open side", () => {
  expect(shinesThrough(edge("wall.passes"), { from: LAMP })).toBe(true);
  expect(shinesThrough(edge("wall.blocks"), { from: LAMP })).toBe(false);
  expect(shinesThrough(edge("wall.blocks"), { toward: 270 })).toBe(true);
  expect(shinesThrough(edge("wall.plain"), { from: LAMP })).toBe(false);
});
test("isSceneBound", () => {
  expect(isSceneBound(edge("innerBounds.top"))).toBe(true);
  expect(isSceneBound(edge("wall.plain"))).toBe(false);
});
