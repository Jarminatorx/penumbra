// What each wall reader returns on one scene (occluders-scene.js). Each reads its edges through host/walls/occluders.js
// with its own options. The private readers come through `?expose=` (vitest.config.js).
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { describeLight, recordLightType, setTypeState } from "../../scripts/light/descriptor.js";
import { heightBlockers } from "../../scripts/light/shape/hard-cut.js";
import { provideMaskService } from "../../scripts/light/shape/mask-service.js";
import { finishShapes } from "../../scripts/light/shape/finish.js";
import { LAMP, edge, idOf, idsOf, levelEdges, modules, sceneCanvas, sweepEdges, viewedEdges, wallProfile } from "./occluders-scene.js";

globalThis.Hooks = { on() {}, once() {}, call: () => true, callAll: () => true };
globalThis.game = { settings: { get() {}, register() {} }, i18n: { localize: k => k }, user: { isGM: true }, modules };
globalThis.CONST = {
  EDGE_SENSE_TYPES: { NONE: 0, LIMITED: 10, NORMAL: 20, PROXIMITY: 30, DISTANCE: 40 },
  WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }, WALL_DIRECTIONS: { BOTH: 0, LEFT: 1, RIGHT: 2 }
};
Math.toRadians ??= deg => deg * Math.PI / 180;
globalThis.canvas = sceneCanvas();

// spotWalls hands its list to beamWalls, which keeps the 16 nearest in the beam: the list is what the collector returns.
let beamInput = null;
vi.mock("../../scripts/core/volume-geometry.js", async importOriginal => {
  const real = await importOriginal();
  return { ...real, beamWalls: (walls, ...rest) => { beamInput = walls; return real.beamWalls(walls, ...rest); } };
});

const soft = await import("../../scripts/effects/soft-shadows/walls.js?expose=lightEdges,edgesToSegments,roomSegments,wallReport");
const { collectSegments } = (await import("../../scripts/light/types/directional/index.js?expose=collectSegments")).__exposed;
const { lightWalls, areaWalls } = await import("../../scripts/effects/bounce/areas.js");
const { directionalLit } = await import("../../scripts/effects/bounce/emitters.js");
const { spotWalls } = (await import("../../scripts/effects/volumes/build.js?expose=spotWalls")).__exposed;
const { lightEdges, edgesToSegments, roomSegments, wallReport } = soft.__exposed;

const level = { id: "L", edges: levelEdges };
const lamp = ({ sweep = true, on = level } = {}) => ({ shape: sweep ? { edges: sweepEdges() } : {}, level: on, data: { x: LAMP.x, y: LAMP.y } });
const spec = { x: LAMP.x, y: LAMP.y, range: LAMP.range };
const TALL = { z: LAMP.z, floor: LAMP.floor }, FLAT = { z: null, floor: LAMP.floor };
const UNITS = 20;   // px per ft

const byId = segments => Object.fromEntries(segments.map(s => { const { ax, ay, bx, by, ...rest } = s; return [idOf(s), rest]; }));
const each = (ids, base, changed = {}) => Object.fromEntries(ids.map(id => [id, { ...base, ...changed[id] }]));
const without = (ids, ...gone) => ids.filter(id => !gone.includes(id));

describe("Soft Shadows' mask walls: lightEdges, then edgesToSegments", () => {
  const WHOLE = { weight: 1, oneWay: 0, topA: Infinity, topB: Infinity, botA: -Infinity, botB: -Infinity };
  const mask = (source, heights, skipBounds = false) => {
    const { from, edges, low } = lightEdges(source, heights, spec);
    return { from, low, segments: byId(edgesToSegments(edges, from, heights, skipBounds, source.level)) };
  };
  const top = ft => ({ topA: ft * UNITS, topB: ft * UNITS }), bottom = ft => ({ botA: ft * UNITS, botB: ft * UNITS });
  const CHANGED = { "wall.limited": { weight: 0.5 }, "wall.blocks": { oneWay: 1 }, "wall.passes": { oneWay: -1 }, "wall.low": top(4), "wall.hang": bottom(6), "sd.sink": top(4), "sd.rise": bottom(4), "sd.piece": top(8), "sd.lintel": bottom(8) };
  const FLAT_CHANGED = { "wall.limited": { weight: 0.5 }, "wall.blocks": { oneWay: 1 }, "wall.passes": { oneWay: -1 } };
  const SWEPT = ["dark.source", "innerBounds.top", "mod.loose", "ot.other", "sd.lintel", "sd.piece", "wall.blocks", "wall.doorShut", "wall.limited", "wall.low", "wall.plain", "wall.proximity"];
  const LEVEL = [...without(SWEPT, "dark.source"), "sd.panel", "wall.far", "wall.hang", "wall.inline", "wall.passes"];

  test("a segment: ends, weight, one-way side, and top and bottom in px at each end", () => {
    const [segment] = edgesToSegments([edge("wall.low")], "polygon", TALL, false, level);
    expect(segment).toStrictEqual({ ax: 300, ay: 450, bx: 700, by: 450, weight: 1, oneWay: 0, topA: 80, topB: 80, botA: -Infinity, botB: -Infinity });
  });
  test("a lamp with a height: the sweep's edges, the level's partly covering walls, the wall in line, every light edge that blocks", () => {
    const got = mask(lamp(), TALL);
    expect(got.from).toBe("polygon");
    expect(got.segments).toStrictEqual(each([...SWEPT, "sd.panel", "sd.rise", "sd.sink", "wall.hang", "wall.inline"], WHOLE, CHANGED));
    expect(got.low, "the hanging wall and the three light edges").toBe(4);
  });
  test("a lamp with no height: every wall whole, and of the light edges those standing on its floor", () => {
    const got = mask(lamp(), FLAT);
    expect(got.segments).toStrictEqual(each([...SWEPT, "sd.panel", "sd.sink", "wall.inline"], WHOLE, FLAT_CHANGED));
    expect(got.low).toBe(2);
  });
  test("a sweep that kept no edges: the level's, the far wall with them, less the darkness edge, the open door, distance walls and walls above the bulb", () => {
    const got = mask(lamp({ sweep: false }), TALL);
    expect(got.from).toBe("level");
    expect(got.segments).toStrictEqual(each([...LEVEL, "sd.rise", "sd.sink"], WHOLE, CHANGED));
    expect(got.low).toBe(0);
  });
  test("…and with no height: the raised light edge passes, the standing one and the wall above the bulb stand whole", () => {
    expect(mask(lamp({ sweep: false }), FLAT).segments).toStrictEqual(each([...LEVEL, "sd.sink", "wall.over"], WHOLE, FLAT_CHANGED));
  });
  test("skipBounds drops the inner bounds; the outer bounds never count", () => {
    expect(Object.keys(mask(lamp(), TALL, true).segments).sort()).toStrictEqual(without([...SWEPT, "sd.panel", "sd.rise", "sd.sink", "wall.hang", "wall.inline"], "innerBounds.top").sort());
  });
  test("a piece and a lintel have the heights Wall Profile holds for them: light passes over the one and under the other", () => {
    const got = mask(lamp(), TALL).segments;
    expect(got["sd.piece"]).toStrictEqual({ ...WHOLE, ...top(8) });
    expect(got["sd.lintel"]).toStrictEqual({ ...WHOLE, ...bottom(8) });
  });
});

describe("Soft Shadows' rooms: roomSegments", () => {
  const ROOMS = ["mod.loose", "ot.other", "sd.panel", "wall.doorShut", "wall.far", "wall.plain"];
  const rooms = (heights, extra = {}) => { const r = roomSegments(lamp(), heights, { ...spec, ...extra }); return { segs: idsOf(r.segs), ignored: r.ignored }; };

  test("a segment: its two ends", () => {
    expect(roomSegments(lamp(), TALL, spec).segs.find(s => idOf(s) === "wall.plain")).toStrictEqual({ ax: 300, ay: 460, bx: 700, by: 460 });
  });
  test("walls that stop light completely, from floor to bulb, at any distance; the sweep's omissions in range are ignored", () => {
    expect(rooms(TALL)).toStrictEqual({ segs: ROOMS, ignored: ["wall.inline"] });
  });
  test("a lamp with no height: low walls, the piece, the lintel and the standing light edge close rooms too", () => {
    expect(rooms(FLAT)).toStrictEqual({ segs: [...ROOMS, "sd.lintel", "sd.piece", "sd.sink", "wall.low"].sort(), ignored: ["wall.hang", "wall.over", "wall.inline"] });
  });
  test("a light with a hull (directional): nothing is ignored for being out of its sweep", () => {
    expect(rooms(TALL, { hull: true })).toStrictEqual({ segs: [...ROOMS, "wall.inline"].sort(), ignored: [] });
  });
  test("an edge that just appeared is moving, and closes no room", () => {
    const fresh = { ...edge("wall.plain"), id: "wall.fresh", a: { x: 300, y: 470 }, b: { x: 700, y: 470 } };
    levelEdges.set(fresh.id, fresh);
    try { expect(roomSegments(lamp(), TALL, spec).segs).toHaveLength(ROOMS.length); }
    finally { levelEdges.delete(fresh.id); }
  });
});

describe("the hard cut: heightBlockers", () => {
  test("the edges themselves: light edges standing on the floor, in range, that block", () => {
    const got = heightBlockers(levelEdges.values(), LAMP);
    expect(got).toStrictEqual([edge("sd.panel"), edge("sd.sink")]);
  });
});

describe("the hard cut runs for every light drawn without a shadow mask", () => {
  class Polygon { constructor(points) { this.points = points; } }
  const circle = Array.from({ length: 64 }, (_, i) => [LAMP.x + LAMP.range * Math.cos(i / 64 * 2 * Math.PI), LAMP.y + LAMP.range * Math.sin(i / 64 * 2 * Math.PI)]).flat();
  const lampSource = () => ({
    x: LAMP.x, y: LAMP.y, radius: LAMP.range, level, shape: new Polygon(circle),
    data: { x: LAMP.x, y: LAMP.y, bright: LAMP.range, dim: LAMP.range, elevation: LAMP.z },
    object: { document: { documentName: "AmbientLight", elevation: LAMP.z } }
  });
  const answers = { isSoft: () => false, bulbOf: () => null, shadowTintOf: () => "", litTest: () => null, maskOf: () => null, onMaskDrawn: () => () => {} };
  beforeAll(() => { globalThis.ClipperLib = createRequire(import.meta.url)("clipper-lib"); });

  test("with no mask service (Soft Shadows off), a lamp stops at its two door panels", () => {
    const source = lampSource();
    finishShapes(source);
    expect(describeLight(source).cutBy).toBe(2);
    expect(source.shape).toBeInstanceOf(Polygon);
    expect(source.shape.points).not.toStrictEqual(circle);
    expect(describeLight(source).hardShape).toBe(source.shape);
  });
  test("a softened light is left whole: its mask draws the panels", () => {
    const withdraw = provideMaskService({ ...answers, isSoft: () => true });
    const source = lampSource();
    try { finishShapes(source); }
    finally { withdraw(); }
    expect(describeLight(source).cutBy).toBe(0);
    expect(source.shape.points).toBe(circle);
  });
  test("a kind whose own shape stops at light-only edges is left whole", () => {
    const source = lampSource();
    finishShapes(source, { stopsAtLightEdges: true });
    expect(describeLight(source).cutBy).toBe(0);
    expect(source.shape.points).toBe(circle);
  });
  test("a cut that fails is reported once and the light keeps its shape", () => {
    const source = { ...lampSource(), level: { edges: { values() { throw new Error("no edges"); } } } }, said = [], was = console.error;
    console.error = (...a) => said.push(a);
    try { finishShapes(source); finishShapes(source); }
    finally { console.error = was; }
    expect(said).toHaveLength(1);
    expect(source.shape.points).toBe(circle);
  });
});

describe("Soft Shadows' diagnose: wallReport", () => {
  test("every edge in range but the bounds, the window and the open door with them, each with its bounds and use", () => {
    const report = wallReport(lamp(), [...sweepEdges()], TALL, spec);
    expect(report.map(r => r.id)).toStrictEqual(without([...levelEdges.keys()], "wall.far", "innerBounds.top", "outerBounds.top"));
    expect(report.find(r => r.id === "wall.low")).toStrictEqual({ id: "wall.low", bounds: "wall-profile", bottom: 0, top: 4, kind: "finite top" });
    expect(report.find(r => r.id === "sd.lintel")).toStrictEqual({ id: "sd.lintel", bounds: "wall-profile edge", bottom: 8, top: "Infinity", kind: "full top, hanging" });
  });
});

describe("Directional's parallel shape: collectSegments", () => {
  const SWEPT = ["dark.source", "mod.loose", "ot.other", "sd.lintel", "sd.piece", "wall.blocks", "wall.doorShut", "wall.limited", "wall.low", "wall.plain", "wall.proximity"];
  const CANVAS = [...without(SWEPT, "dark.source"), "wall.far", "wall.hang", "wall.inline", "wall.over"];
  const SOLID = { limited: false }, CHANGED = { "wall.limited": { limited: true } };
  const byId = segments => Object.fromEntries(segments.map(s => [s.id, { limited: s.limited }]));
  const TO_LAMP = 90;   // the light stands on the lamp's side of every row
  const sweep = () => ({ edges: sweepEdges() });

  test("a segment: the shape host/walls/occluders.js returns, at full height", () => {
    const got = collectSegments({ edges: new Set([edge("wall.limited")]) }, TO_LAMP, levelEdges);
    const segment = { id: "wall.limited", ax: 300, ay: 420, bx: 700, by: 420, bottom: -Infinity, top: Infinity, limited: true, oneWay: 0, role: null, edge: edge("wall.limited") };
    expect(got).toStrictEqual({ segments: [segment], from: "sweep" });
  });
  test("softened: the sweep's edges less the bounds; no light edge, no test of one-way sides", () => {
    const got = collectSegments(sweep(), TO_LAMP, levelEdges, { floor: LAMP.floor });
    expect(got.from).toBe("sweep");
    expect(byId(got.segments)).toStrictEqual(each(SWEPT, SOLID, CHANGED));
  });
  test("not softened: the level's light edges that stand on the floor join them", () => {
    const got = collectSegments(sweep(), TO_LAMP, levelEdges, { heightEdges: true, floor: LAMP.floor });
    expect(byId(got.segments)).toStrictEqual(each([...SWEPT, "sd.panel", "sd.sink"], SOLID, CHANGED));
  });
  test("no sweep: the level's edges, the far wall and every height with them, less the darkness edge, the open door and one-way walls the light shines through", () => {
    const got = collectSegments(null, TO_LAMP, levelEdges);
    expect(got.from).toBe("canvas");
    expect(byId(got.segments)).toStrictEqual(each(CANVAS, SOLID, CHANGED));
  });
  test("no sweep, the light on the other side: the other one-way wall", () => {
    const got = collectSegments(null, TO_LAMP + 180, levelEdges);
    expect(idsOf(got.segments)).toStrictEqual([...without(CANVAS, "wall.blocks"), "wall.passes"].sort());
  });
  test("a sweep with no blocking edge on a level that has some: the level's", () => {
    expect(collectSegments({ edges: new Set() }, TO_LAMP, levelEdges).from).toBe("canvas");
  });
});

describe("Bounce's lit walls: lightWalls", () => {
  const WHOLE = { bottom: -Infinity, top: Infinity };
  const bounds = segments => byId(segments.map(({ ax, ay, bx, by, bottom, top }) => ({ ax, ay, bx, by, bottom, top })));
  test("a segment: the shape host/walls/occluders.js returns", () => {
    expect(lightWalls().find(s => s.id === "wall.low")).toStrictEqual({ id: "wall.low", ax: 300, ay: 450, bx: 700, by: 450, bottom: 0, top: 4, limited: false, oneWay: 0, role: null, edge: edge("wall.low") });
  });
  test("every edge that stops light, at any distance and height, one-way walls with the side they block from; no bounds, darkness, open door or distance wall", () => {
    const ids = ["mod.loose", "ot.other", "sd.lintel", "sd.panel", "sd.piece", "sd.rise", "sd.sink", "wall.blocks", "wall.doorShut", "wall.far", "wall.hang", "wall.inline", "wall.limited", "wall.low", "wall.over", "wall.passes", "wall.plain", "wall.proximity"];
    expect(bounds(lightWalls())).toStrictEqual(each(ids, WHOLE, {
      "ot.other": { bottom: 0, top: 12 }, "sd.panel": { bottom: 0, top: Infinity }, "sd.rise": { bottom: 4, top: Infinity }, "sd.sink": { bottom: 0, top: 4 },
      "sd.piece": { bottom: 0, top: 8 }, "sd.lintel": { bottom: 8, top: Infinity },
      "wall.hang": { bottom: 6, top: Infinity }, "wall.low": { bottom: 0, top: 4 }, "wall.over": { bottom: 12, top: 20 }
    }));
    expect(lightWalls().filter(s => s.oneWay).map(s => [s.id, s.oneWay])).toStrictEqual([["wall.passes", -1], ["wall.blocks", 1]]);
  });
});

describe("Bounce's directional landing area: directionalLit", () => {
  recordLightType({ id: "directional", sizeUnit: "deg", direction: state => ({ ...state }) });
  const sun = key => {
    const light = {};
    setTypeState(light, "directional", { toLight: 90, altitude: 45 });
    return { key, light, source: { object: light } };
  };
  const litWith = (key, edges) => {
    globalThis.canvas = sceneCanvas(new Map(edges.map(e => [e.id, e])));
    try { return directionalLit(sun(key)); }
    finally { globalThis.canvas = sceneCanvas(); }
  };
  beforeAll(() => { globalThis.ClipperLib = createRequire(import.meta.url)("clipper-lib"); });
  afterAll(() => { delete globalThis.ClipperLib; });

  test("a Limited wall shades it like a Normal wall", () => {
    const limited = litWith("limited", [edge("wall.limited")]);
    expect(limited).toStrictEqual(litWith("normal", [{ ...edge("wall.limited"), light: 20 }]));
    expect(limited).not.toStrictEqual(litWith("open", []));
  });
  test("a one-way wall shades it from its blocking side only", () => {
    const open = litWith("open ground", []);
    expect(litWith("passes", [edge("wall.passes")])).toStrictEqual(open);
    expect(litWith("blocks", [edge("wall.blocks")])).not.toStrictEqual(open);
  });
});

describe("Bounce's area walls: areaWalls", () => {
  test("plain walls that stop light or movement, every doorway from its Wall document, and loose edges away from a doorway", () => {
    const got = areaWalls();
    expect(idsOf(got.walls)).toStrictEqual(["mod.loose", "ot.other", "wall.blocks", "wall.distance", "wall.doorOpen", "wall.doorShut", "wall.far", "wall.hang", "wall.inline", "wall.limited", "wall.low", "wall.over", "wall.passes", "wall.plain", "wall.proximity", "wall.window"]);
    expect(got.walls[0]).toStrictEqual({ ax: 300, ay: 460, bx: 700, by: 460 });
    expect(got.doors).toStrictEqual([{ id: "doorShut", ax: 300, ay: 360, bx: 700, by: 360 }, { id: "doorOpen", ax: 300, ay: 280, bx: 400, by: 280 }]);
  });
  test("the five edges in the doorway count as door panels, whatever their role; the glass blocks nothing and is not counted", () => {
    expect(areaWalls().stats).toStrictEqual({ documents: 13, other: 1, doorPanels: 5 });
  });
});

describe("Volumetrics' beam walls: spotWalls", () => {
  const WHOLE = { bottom: -Infinity, top: Infinity };
  const beam = (on = level) => {
    const light = { document: { elevation: LAMP.z, walls: true }, lightSource: { level: on } };
    const packed = spotWalls(light, { beam: { h: 200 }, origin: [LAMP.x, LAMP.y], rect: [0, 0, 1000, 1000], mask: null });
    return { walls: beamInput, packed };
  };
  test("a segment: the shape host/walls/occluders.js returns", () => {
    expect(beam().walls.find(w => w.id === "wall.low")).toStrictEqual({ id: "wall.low", ax: 300, ay: 450, bx: 700, by: 450, bottom: 0, top: 4, limited: false, oneWay: 0, role: null, edge: edge("wall.low") });
  });
  test("every edge that stops light, at any distance and height, less one-way walls the lamp shines through; no bounds, darkness, open door or distance wall", () => {
    const ids = ["mod.loose", "ot.other", "sd.lintel", "sd.panel", "sd.piece", "sd.rise", "sd.sink", "wall.blocks", "wall.doorShut", "wall.far", "wall.hang", "wall.inline", "wall.limited", "wall.low", "wall.over", "wall.plain", "wall.proximity"];
    const { walls } = beam();
    for (const w of walls) expect(idOf(w)).toBe(w.id);
    expect(byId(walls.map(({ ax, ay, bx, by, bottom, top }) => ({ ax, ay, bx, by, bottom, top })))).toStrictEqual(each(ids, WHOLE, {
      "ot.other": { bottom: 0, top: 12 }, "sd.panel": { bottom: 0, top: Infinity }, "sd.rise": { bottom: 4, top: Infinity }, "sd.sink": { bottom: 0, top: 4 },
      "sd.piece": { bottom: 0, top: 8 }, "sd.lintel": { bottom: 8, top: Infinity },
      "wall.hang": { bottom: 6, top: Infinity }, "wall.low": { bottom: 0, top: 4 }, "wall.over": { bottom: 12, top: 20 }
    }));
  });
  test("beamWalls then drops the wall above the lamp and the far wall", () => {
    const { packed } = beam();
    expect(packed.count).toBe(15);
    expect(packed.ids).toContain("wall.doorShut");
    expect(packed.ids).not.toContain("wall.over");
    expect(packed.ids).not.toContain("wall.far");
  });
  test("a light that walls do not stop: none", () => {
    expect(spotWalls({ document: { walls: false } }, { beam: { h: 200 } }).count).toBe(0);
  });
});

describe("glass that carries a light sense", () => {
  const glass = { ...edge("wall.plain"), id: "wall.glass", a: { x: 300, y: 465 }, b: { x: 700, y: 465 }, lightFilter: { color: "#80c0ff", transmission: 1, diffusion: 0 } };
  beforeAll(() => { levelEdges.set(glass.id, glass); });
  afterAll(() => { levelEdges.delete(glass.id); });
  const swept = () => ({ edges: new Set([...sweepEdges(), glass]) });

  test("casts nothing in the mask, a directional light's shape, Bounce or a beam's air", () => {
    const source = { ...lamp(), shape: swept() };
    const { from, edges } = lightEdges(source, TALL, spec);
    expect(edgesToSegments(edges, from, TALL, false, level).some(s => s.ay === 465)).toBe(false);
    expect(collectSegments(swept(), 90, levelEdges).segments.map(s => s.edge)).not.toContain(glass);
    expect(lightWalls().map(s => s.id)).not.toContain(glass.id);
    spotWalls({ document: { elevation: LAMP.z, walls: true }, lightSource: { level } }, { beam: { h: 200 }, origin: [LAMP.x, LAMP.y], rect: [0, 0, 1000, 1000], mask: null });
    expect(beamInput.map(w => w.id)).not.toContain(glass.id);
  });
});

describe("the level each collector reads", () => {
  beforeAll(() => { globalThis.canvas = sceneCanvas(viewedEdges); wallProfile.defaultHeight = 10; });
  afterAll(() => { globalThis.canvas = sceneCanvas(); wallProfile.defaultHeight = 0; });
  const raised = { id: "L", edges: levelEdges, elevation: { base: 5 } };
  const HIGH = { z: 20, floor: 5 };

  test("Soft Shadows reads the lamp's level, and counts Default Wall Height from its floor", () => {
    const { from, edges } = lightEdges(lamp({ on: raised }), HIGH, spec);
    const got = byId(edgesToSegments(edges, from, HIGH, false, raised));
    expect(got["wall.viewed"]).toBeUndefined();
    expect(got["wall.plain"].topA).toBe(15 * UNITS);
    expect(idsOf(roomSegments(lamp({ on: raised }), HIGH, spec).segs)).not.toContain("wall.viewed");
  });
  test("Volumetrics reads the lamp's level, and counts Default Wall Height from its floor", () => {
    const light = { document: { elevation: 20, walls: true }, lightSource: { level: raised } };
    spotWalls(light, { beam: { h: 200 }, origin: [LAMP.x, LAMP.y], rect: [0, 0, 1000, 1000], mask: null });
    expect(beamInput.map(w => w.id)).not.toContain("wall.viewed");
    expect(beamInput.find(w => w.id === "wall.plain").top).toBe(15);
  });
  test("Directional reads the edges it is handed: its source's level", () => {
    expect(idsOf(collectSegments(null, 90, raised.edges).segments)).not.toContain("wall.viewed");
  });
  test("a source with no level: the level in view", () => {
    expect(byId(edgesToSegments(lightEdges(lamp({ sweep: false, on: null }), HIGH, spec).edges, "level", HIGH))).toHaveProperty(["wall.viewed"]);
    expect(idsOf(collectSegments(null, 90).segments)).toStrictEqual(["wall.viewed"]);
  });
  test("Bounce reads the level in view for both lists, and asks for bounds with no level", () => {
    expect(lightWalls().map(({ id, bottom, top }) => ({ id, bottom, top }))).toStrictEqual([{ id: "wall.viewed", bottom: -Infinity, top: 10 }]);
    expect(idsOf(areaWalls().walls)).toStrictEqual(["wall.doorOpen", "wall.doorShut", "wall.viewed"]);
  });
});
