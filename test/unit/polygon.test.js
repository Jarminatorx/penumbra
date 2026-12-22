import { createRequire } from "node:module";
import { expect, test } from "vitest";
import { circle, convexHull, fromPath, offset, pairs, pointInPolygon, polygonArea, positive, segDistance, toPath, toPathPoint } from "../../scripts/core/polygon.js";

const Clipper = createRequire(import.meta.url)("clipper-lib");
const square = [0, 0, 10, 0, 10, 10, 0, 10];

test("distance to a segment: beside it, past its end, and to a segment of no length", () => {
  expect(segDistance(5, 3, 0, 0, 10, 0)).toBe(3);
  expect(segDistance(13, 4, 0, 0, 10, 0)).toBe(5);
  expect(segDistance(3, 4, 0, 0, 0, 0)).toBe(5);
});

test("a point is inside a polygon by the even-odd rule", () => {
  expect(pointInPolygon(square, 5, 5)).toBe(true);
  expect(pointInPolygon(square, 15, 5)).toBe(false);
});

test("area is the same for either winding", () => {
  expect(polygonArea(square)).toBe(100);
  expect(polygonArea(pairs(square).reverse().flat())).toBe(100);
});

test("a circle is n points at its radius", () => {
  const points = pairs(circle(3, 4, 5, 12));
  expect(points).toHaveLength(12);
  for (const [x, y] of points) expect(Math.hypot(x - 3, y - 4)).toBeCloseTo(5, 12);
});

test("the hull drops inner points and repeats none", () => {
  expect(convexHull([...pairs(square), [5, 5], [2, 7]])).toEqual([[0, 0], [10, 0], [10, 10], [0, 10]]);
});

test("a polygon survives the trip through a Clipper path to a hundredth of a pixel", () => {
  expect(toPath([1.234, 5.678, 9, 10])).toEqual([{ X: 123, Y: 568 }, { X: 900, Y: 1000 }]);
  expect(fromPath(toPath([1.234, 5.678, 9, 10]))).toEqual([1.23, 5.68, 9, 10]);
  expect(toPathPoint(1.234, 5.678)).toEqual({ X: 123, Y: 568 });
});

test("a path turned the positive way stays positive", () => {
  const backwards = toPath(pairs(square).reverse().flat());
  expect(Clipper.Clipper.Orientation(backwards)).toBe(false);
  expect(Clipper.Clipper.Orientation(positive(backwards, Clipper))).toBe(true);
});

test("offset grows a square by its distance on every side, and pulls it in by a negative one", () => {
  const path = positive(toPath(square), Clipper);
  expect(polygonArea(fromPath(offset([path], 2, Clipper)[0]))).toBeCloseTo(196, 6);
  expect(polygonArea(fromPath(offset([path], -2, Clipper)[0]))).toBeCloseTo(36, 6);
});
