import { beforeEach, describe, expect, test, vi } from "vitest";

// Foundry's hooks, canvas and region list, as far as host/scene/surfaces.js reads them.
const square = (x, y) => [{ points: [x, y, x + 100, y, x + 100, y + 100, x, y + 100] }];
const region = (id, bottom, polygons, more = {}) => ({ id, elevation: { bottom, top: bottom + 5 }, levels: [], polygons, ...more });

let surfaces, hooks, run, roof, now;
beforeEach(async () => {
  vi.resetModules();
  now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  hooks = {};
  const callbacks = [];
  globalThis.Hooks = { on: (name, fn) => { (hooks[name] ??= []).push(fn); }, once: () => {} };
  roof = region("roof", 10, square(0, 0));
  const other = region("other", 30, square(500, 0));
  globalThis.canvas = {
    ready: true, app: { ticker: { add: fn => callbacks.push(fn) } },
    scene: { getSurfaces: () => [{ key: "roof.bottom", elevation: roof.elevation.bottom, region: roof }, { key: "roof.top", elevation: roof.elevation.top, region: roof }, { key: "other", elevation: 30, region: other }] }
  };
  run = ms => { now += ms; callbacks.forEach(fn => fn()); };
  surfaces = await import("../../scripts/host/scene/surfaces.js");
});
const fire = (name, ...args) => (hooks[name] ?? []).forEach(fn => fn(...args));
const heights = () => surfaces.lightSurfaces().map(s => s.elevation);
const copyOf = (doc, changes) => ({ isPreview: true, document: { ...doc, ...changes } });

describe("light surfaces while a region is edited", () => {
  let told;
  beforeEach(() => { told = 0; surfaces.onLightSurfacesChanged("test", () => { told++; }); fire("canvasReady"); });

  test("a copy with a new height and shape stands in for its region, and leaves the others", () => {
    fire("refreshRegion", copyOf(roof, { elevation: { bottom: 20, top: 25 }, polygons: square(50, 50) }));
    run(16);
    expect(told).toBe(1);
    expect(heights()).toEqual([20, 25, 30]);
    expect(surfaces.lightSurfaces()[0].rings).toEqual([square(50, 50)[0].points]);
  });
  test("a refresh that changes nothing, or of the region itself, tells nobody", () => {
    fire("refreshRegion", copyOf(roof));
    fire("refreshRegion", { isPreview: false, document: { ...roof, elevation: { bottom: 99, top: 99 } } });
    run(16);
    expect(told).toBe(0);
    expect(heights()).toEqual([10, 15, 30]);
  });
  test("cancelled: the saved roof comes back", () => {
    const copy = copyOf(roof, { elevation: { bottom: 20, top: 25 } });
    fire("refreshRegion", copy); run(16);
    fire("destroyRegion", copy); run(16);
    expect(told, "not at once").toBe(1);
    run(200);
    expect(told).toBe(2);
    expect(heights()).toEqual([10, 15, 30]);
  });
  test("saved: the old roof doesn't flash before the change arrives", () => {
    const copy = copyOf(roof, { elevation: { bottom: 20, top: 25 } });
    fire("refreshRegion", copy); run(16);
    fire("destroyRegion", copy); run(50);
    roof.elevation = { bottom: 20, top: 25 };
    fire("updateRegion", roof); run(16); run(200);
    expect(told).toBe(1);
    expect(heights()).toEqual([20, 25, 30]);
  });
  test("a canvas torn down with a copy open leaves nothing behind", () => {
    const copy = copyOf(roof, { elevation: { bottom: 20, top: 25 } });
    fire("refreshRegion", copy); run(16);
    canvas.ready = false; fire("destroyRegion", copy); run(200);
    expect(told).toBe(1);
    canvas.ready = true; fire("canvasReady");
    expect(heights()).toEqual([10, 15, 30]);
  });
});
