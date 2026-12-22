// scripts/core/bounce-geometry.js: polygon helpers, Clipper pieces and a directional light's shadow bands.
import { createRequire } from "node:module";
import { describe, expect, test } from "vitest";
import * as geo from "../../scripts/core/bounce-geometry.js";
import { pointInPolygon, polygonArea } from "../../scripts/core/polygon.js";
import { parallelLitPolygon } from "../../scripts/core/directional-geometry.js";

const require = createRequire(import.meta.url);
const Clipper = require("clipper-lib");
const sq = [0, 0, 100, 0, 100, 100, 0, 100];

describe("basics", () => {
  test("area", () => {
    expect(polygonArea([0, 0, 10, 0, 10, 10, 0, 10])).toBe(100);
  });
  test("centroid", () => {
    expect(geo.polygonCentroid([0, 0, 10, 0, 10, 10, 0, 10])).toMatchObject({ x: 5, y: 5 });
  });
});

describe("pieces", () => {
  const ring = geo.pieces(geo.clip("difference", [sq], [[25, 25, 75, 25, 75, 75, 25, 75]], Clipper));
  test("pieces: a ring is one piece with a hole", () => {
    expect(ring).toHaveLength(1);
    expect(ring[0].holes).toHaveLength(1);
    expect(Math.abs(ring[0].area - 7500)).toBeLessThan(1);
  });
  test("interior point avoids the hole", () => {
    const ip = geo.interiorPoint(ring[0].outer, ring[0].holes);
    expect(pointInPolygon([25, 25, 75, 25, 75, 75, 25, 75], ip.x, ip.y)).toBe(false);
    expect(pointInPolygon(sq, ip.x, ip.y)).toBe(true);
  });
});

describe("shadow bands", () => {
  test("a wall's shadow band", () => {
    // A 10 ft wall, light at 45°, 20 px per ft: 200 px long.
    const band = geo.shadowBand({ ax: 0, ay: 0, bx: 100, by: 0 }, { x: 0, y: 1 }, 0, 200);
    expect(Math.abs(polygonArea(band) - 20000)).toBeLessThan(1e-6);
  });
  test("a 10 ft wall in a 45° light shades 200 px behind it, then light again", () => {
    const litLow = geo.directionalLitArea({ rect: { x: -500, y: -500, width: 1000, height: 1000 }, toLight: -90, altitude: 45, floor: 0, pxPerUnit: 20,
      segments: [{ ax: 0, ay: 0, bx: 100, by: 0, bottom: 0, top: 10 }], parallelLit: parallelLitPolygon, Clipper });
    expect(geo.pointInPolygons(litLow, 50, 100)).toBe(false);
    expect(geo.pointInPolygons(litLow, 50, 300)).toBe(true);
    expect(geo.pointInPolygons(litLow, 50, -100)).toBe(true);
  });
});

