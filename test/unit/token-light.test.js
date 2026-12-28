// Whether a token in a soft shadow shows: by how much of the bulb its whole space sees, not by its best-lit corner.
import { beforeEach, describe, expect, test } from "vitest";
import { buildWallGraph, locateLight } from "../../scripts/core/soft-shadows/wall-graph.js";
import { litTest, patchDetection } from "../../scripts/effects/soft-shadows/detection.js";
import { KEY } from "../../scripts/effects/soft-shadows/state.js";
import { shadeHides, tokenAt } from "../../scripts/effects/soft-shadows/token-light.js";

class Shape {
  constructor(points) { this.points = points; }
  contains() { return this.points.length > 0; }
}

// 100 px a square, 5 ft. Jeremy's screenshots of 2026-12-28: a lamp 16 ft up, bulb 2.75 squares wide, and a pillar one
// square wide 3.5 squares east of it.
const PILLAR = [[350, -50, 450, -50], [450, -50, 450, 50], [450, 50, 350, 50], [350, 50, 350, -50]];
const down = (radius, z) => Math.sqrt(radius ** 2 - z ** 2) * 20;
function lamp({ x = 0, y = 0, dim = down(47.5, 16), bright = down(23.75, 16), bulb = 137.5, z = 320, walls = PILLAR, attenuation = 0.5 } = {}) {
  const graph = buildWallGraph(walls.map(([ax, ay, bx, by]) => ({ ax, ay, bx, by, weight: 1, oneWay: 0, topA: Infinity, topB: Infinity, botA: -Infinity, botB: -Infinity })));
  const part = { graph, loc: locateLight(graph, x, y) }, whole = new Shape([0, 0, 1, 0, 1, 1]);
  const source = { active: true, data: { x, y, dim, bright, radius: dim, attenuation }, radius: dim, shape: whole };
  source[KEY] = {
    on: true, heights: { finite: 0 }, hardShape: new Shape([0, 0, 1, 0, 1, 1]), detectShape: new Shape([0, 0, 1, 0, 1, 1]),
    wideShape: { contains: (px, py) => Math.hypot(px - x, py - y) < dim },
    maskParts: { light: { x, y, r: bulb, range: dim, z, floor: 0, dir: null }, rooms: part, walls: [part], roofs: null }
  };
  return source;
}
// By the middle of its square.
const token = (x, y) => ({ w: 100, h: 100, document: { x: x - 50, y: y - 50, elevation: 0, width: 1, height: 1, flags: {} } });

const lights = (...list) => { canvas.effects.lightSources = new Map(list.map((l, i) => [i, l])); };
beforeEach(() => {
  globalThis.game = { settings: { get: () => undefined, settings: new Map() }, modules: new Map([["wall-profile", { api: { eye: d => d.elevation + 5 } }]]) };
  globalThis.canvas = { dimensions: { distance: 5, size: 100, distancePixels: 20 }, grid: { size: 100, distance: 5 }, environment: { weights: { dim: 0.25 } }, effects: { lightSources: new Map() }, tokens: { placeables: [] } };
});
const PLACES = { openInDim: token(700, -300), nearTheEdge: token(800, -300), downTheShadow: token(700, 0), behindThePillar: token(500, 0) };

const hides = t => shadeHides(t, litTest);

describe("a token in soft shadow shows when it sees 3% of the bulb", () => {
  test("the four places in the screenshots: only the one right behind the pillar is hidden", () => {
    lights(lamp());
    expect(Object.entries(PLACES).filter(([, t]) => hides(t)).map(([k]) => k)).toEqual(["behindThePillar"]);
  });
  test("the guided check's wide bulb: hidden right behind the pillar, seen from one square further on", () => {
    const pillar = PILLAR.map(([ax, ay, bx, by]) => [ax - 100, ay, bx - 100, by]);
    lights(lamp({ dim: 800, bright: 400, bulb: 100, z: Infinity, walls: pillar }));
    expect([400, 500, 600].map(x => hides(token(x, 0)))).toEqual([true, false, false]);
  });
  test("a token in the blurry edge is lit, however far from the lamp and however faint it is there", () => {
    lights(lamp({ attenuation: 1 }));
    // Half in the pillar's shadow, and at the very end of the light's radius.
    expect([token(700, 130), token(840, 200), token(0, -845), token(0, -935)].map(hides)).toEqual([false, false, false, false]);
  });
  test("lights add up: slivers of two bulbs show a token that one leaves hidden", () => {
    const spot = token(530, 0);
    lights(lamp({ bulb: 120 }));
    expect(hides(spot)).toBe(true);
    lights(...Array.from({ length: 3 }, () => lamp({ bulb: 120 })));
    expect(hides(spot)).toBe(false);
  });
  test("asked again when the token or a light changes", () => {
    lights(lamp());
    const t = token(500, 0);
    expect(hides(t)).toBe(true);
    t.document.x += 200;
    expect(hides(t)).toBe(false);
    t.document.x -= 200;
    lights(lamp(), lamp({ x: 500, y: 600 }));
    expect(hides(t)).toBe(false);
  });
});

describe("what Foundry's test answers", () => {
  // As Foundry: any light whose shape holds the point.
  function ask(t, { corner = [-49, -49], options } = {}) {
    let wrap;
    patchDetection({ wrap: (target, fn) => { if (target.endsWith("testInsideLight")) wrap = fn; } });
    canvas.tokens.placeables = [t];
    const foundry = () => [...canvas.effects.lightSources.values()].some(s => s.shape.contains());
    return wrap(foundry, { x: t.document.x + 50 + corner[0], y: t.document.y + 50 + corner[1], elevation: 0 }, ...(options ? [options] : []));
  }
  test("a point Foundry calls lit no longer shows a token that stands in the dark", () => {
    const source = lamp();
    lights(source);
    const shape = source.shape;
    expect(ask(PLACES.behindThePillar)).toBe(false);
    expect(ask(PLACES.downTheShadow)).toBe(true);
    expect(source.shape, "the light's shape is put back").toBe(shape);
  });
  test("a light with hard shadows still shows it, as the scene's own light does", () => {
    lights(lamp(), { active: true, data: {}, shape: new Shape([0, 0, 1, 0, 1, 1]) });
    expect(ask(PLACES.behindThePillar)).toBe(true);
  });
  test("a question about chosen sources, or a point with no token, gets Foundry's answer", () => {
    lights(lamp());
    expect(ask(PLACES.behindThePillar, { options: { condition: () => true } })).toBe(true);
    expect(tokenAt(5000, 5000, 0)).toBeNull();
  });
});
