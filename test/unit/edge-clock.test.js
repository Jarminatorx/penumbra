import { beforeAll, describe, expect, test } from "vitest";
import { fakeHost } from "./fake-host.js";
import { modulesWith, wallProfileStub } from "./wall-profile-stub.js";

const host = fakeHost();
const wallProfile = wallProfileStub();
globalThis.game = { modules: modulesWith(wallProfile) };
const once = {};
globalThis.Hooks = { once: (name, fn) => { once[name] = fn; } };

const edge = (id, ax, ay, bx, by) => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, light: 20 });
const wall = edge("wall.plain", 0, 0, 100, 0);
const lintel = { ...edge("sd.rise", 200, 0, 300, 0), heightBounds: { bottom: 4, top: Infinity } };
globalThis.canvas = { edges: new Map([[wall.id, wall], [lintel.id, lintel]]) };

const clock = await import("../../scripts/host/walls/edge-clock.js");
const { isDynamicEdge, settleEdges, edgesMovedAt, wallEpoch, onWallsChanged, feature } = clock;

describe("moving edges", () => {
  const t = 1e6;
  const panel = edge("any-module.panel", 0, 0, 50, 0);
  beforeAll(() => { settleEdges(); });

  test("edges present at the start are static, whatever their heights", () => {
    expect(isDynamicEdge(wall, t)).toBe(false);
    expect(isDynamicEdge(lintel, t)).toBe(false);
    expect(edgesMovedAt()).toBe(-Infinity);
  });
  test("a new edge is moving, and the clock records when it appeared", () => {
    expect(isDynamicEdge(panel, t)).toBe(true);
    expect(edgesMovedAt()).toBe(t);
  });
  test("it stays moving for a while", () => {
    expect(isDynamicEdge(panel, t + 100)).toBe(true);
    expect(edgesMovedAt()).toBe(t);
  });
  test("an edge that moves stays moving", () => {
    panel.b = { x: 55, y: 0 };
    expect(isDynamicEdge(panel, t + 200)).toBe(true);
    expect(edgesMovedAt()).toBe(t + 200);
    expect(isDynamicEdge(panel, t + 600)).toBe(true);
  });
  test("it folds back into the static walls once it stays put for 500 ms", () => {
    expect(isDynamicEdge(panel, t + 800)).toBe(false);
  });
  test("a static edge that moves becomes moving", () => {
    wall.b = { x: 110, y: 0 };
    expect(isDynamicEdge(wall, t + 900)).toBe(true);
    expect(edgesMovedAt()).toBe(t + 900);
  });
  test("settling counts the moved edges as static again", () => {
    settleEdges();
    expect(isDynamicEdge(wall, t + 901)).toBe(false);
    expect(edgesMovedAt()).toBe(-Infinity);
  });
  test("an edge with no end points is never moving", () => {
    expect(isDynamicEdge({ id: "broken" }, t)).toBe(false);
  });
});

describe("wall changes", () => {
  let heard = 0;
  beforeAll(() => {
    feature.init(host);
    onWallsChanged(() => { heard++; });
  });
  const after = fire => {
    const before = { epoch: wallEpoch(), heard };
    fire();
    return { epoch: wallEpoch() - before.epoch, heard: heard - before.heard };
  };

  test.each(["createWall", "updateWall", "deleteWall"])("%s advances the epoch and tells listeners once", hook => {
    expect(after(() => host.fireLightEvent(hook))).toEqual({ epoch: 1, heard: 1 });
  });
  test("Default Wall Height advances the epoch and tells listeners once", () => {
    expect(after(() => { for (const listener of host.installed.heightListeners) listener(); })).toEqual({ epoch: 1, heard: 1 });
  });
  test("an edge registered with Wall Profile changing tells listeners and leaves the epoch", () => {
    expect(after(() => { for (const listener of host.installed.edgeListeners) listener(); })).toEqual({ epoch: 0, heard: 1 });
  });
  test("at setup, before the first scene is drawn, Penumbra tells Wall Profile that it reads light edges", () => {
    once.setup();
    expect(wallProfile.providers.get("penumbra").readsLightEdges()).toBe(true);
  });
  test("a canvas torn down advances the epoch, and the next canvas's edges start static", () => {
    const door = edge("door", 0, 50, 50, 50);
    expect(isDynamicEdge(door, 2e6)).toBe(true);
    expect(after(host.installed.tearDowns.edgeClock)).toEqual({ epoch: 1, heard: 0 });
    canvas.edges.set(door.id, door);
    expect(isDynamicEdge(door, 2e6 + 1)).toBe(false);
  });
});
