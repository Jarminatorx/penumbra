import { expect, test } from "vitest";
import { beamUniforms } from "../../scripts/light/types/spot/shader.js";

const geom = { frame: { h: 300, axis: [0.6, 0, -0.8], targetDist: 500 }, inner: 0.3, outer: 0.5, range: 900 };

test("the beam's lengths are in units of the light's radius", () => {
  const u = beamUniforms(geom, { dropoff: 2, falloff: 0.5 }, 600);
  expect([...u.spotLight]).toEqual([0, 0, 0.5]);
  expect(u.spotTargetDist).toBeCloseTo(500 / 600);
  expect(u.spotRange).toBe(1.5);
  expect(u.spotCosInner).toBeCloseTo(Math.cos(0.3));
  expect(u.spotCosOuter).toBeCloseTo(Math.cos(0.5));
  expect(u.spotEnabled).toBe(1);
});

test("dropoff never goes below 0 and falloff stays within 0 and 1", () => {
  expect(beamUniforms(geom, { dropoff: -3, falloff: 4 }, 600)).toMatchObject({ spotDropoff: 0, spotFalloff: 1 });
  expect(beamUniforms(geom, { dropoff: "x", falloff: -1 }, 600)).toMatchObject({ spotDropoff: 0, spotFalloff: 0 });
});
