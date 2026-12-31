// The shade of the ground (effects/soft-shadows/terrain.js) against rays followed one by one.
import { beforeAll, describe, expect, test } from "vitest";
import { launchGL, newPage, serve } from "./browser.mjs";

// 20 px in a unit. A shadow's edge is out by up to a cell, so the cells are small here.
const K = 20, CELL = 5, COLS = 240, ROWS = 180, SCENE = [0, 0, 1200, 900];
// A block with sheer sides, 10 units tall, and a ramp that rises 1 in 4 towards the east.
const BLOCK = { x0: 500, y0: 400, x1: 600, y1: 500, h: 10 };
const heightAt = (x, y) => (x >= BLOCK.x0 && x < BLOCK.x1 && y >= BLOCK.y0 && y < BLOCK.y1 ? BLOCK.h : y < 200 ? Math.round(Math.min(x, 800) / 4 / K / 0.2) * 0.2 : 0);

const VIEWS = {
  low: { toLight: 205, altitude: 30, size: 2 },
  wide: { toLight: 90, altitude: 40, size: 10 },
  sharp: { toLight: 180, altitude: 45, size: 0.02 },
  west: { toLight: 180, altitude: 30, size: 1 },
  east: { toLight: 0, altitude: 30, size: 1 }
};

// The share of the disc that ground hides from a point, by many rays over the disc.
function brute(x, y, { toLight, altitude, size }) {
  const rad = Math.PI / 180, h0 = heightAt(x, y) * K;
  let hidden = 0, n = 0;
  for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) {
    if (i * i + j * j > 36) continue;
    n++;
    const a = toLight * rad + i / 6 * size * rad / Math.cos(altitude * rad), slope = Math.tan((altitude + j / 6 * size) * rad);
    for (let t = CELL; t < 700; t += 4) if (heightAt(x + Math.cos(a) * t, y + Math.sin(a) * t) * K > h0 + t * slope) { hidden++; break; }
  }
  return hidden / n;
}

// Lamps, their heights from the ground they stand on: on the floor west of the block, wide and high, and on top of the block.
const LAMPS = {
  small: { x: 380, y: 430, elevation: 7, bulb: 6 }, big: { x: 420, y: 620, elevation: 14, bulb: 50 }, onTop: { x: 550, y: 450, elevation: 8, bulb: 6 }
};
const BULB_Z = lamp => (heightAt(lamp.x, lamp.y) + lamp.elevation) * K;

// The share of a lamp's bulb that ground hides from a point, by rays over the disc that faces it.
function bruteLamp(x, y, lamp) {
  const h0 = heightAt(x, y) * K, z = BULB_Z(lamp), far = Math.hypot(lamp.x - x, lamp.y - y), nx = -(lamp.y - y) / far, ny = (lamp.x - x) / far;
  let hidden = 0, n = 0;
  for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) {
    if (i * i + j * j > 36) continue;
    n++;
    const dx = lamp.x + nx * i / 6 * lamp.bulb - x, dy = lamp.y + ny * i / 6 * lamp.bulb - y, dz = z + j / 6 * lamp.bulb - h0, len = Math.hypot(dx, dy);
    for (let t = CELL; t < len; t += 3) if (heightAt(x + dx * t / len, y + dy * t / len) * K > h0 + dz * t / len) { hidden++; break; }
  }
  return hidden / n;
}

let shown;
beforeAll(async () => {
  const browser = await launchGL();
  try {
    const page = await newPage(browser);
    await serve(page, "http://t", "<!doctype html><body></body><script src=\"/pixi.js\"></script>");
    await page.goto("http://t/");
    const h = Array.from({ length: COLS * ROWS }, (_, n) => heightAt((n % COLS + 0.5) * CELL, (Math.floor(n / COLS) + 0.5) * CELL));
    shown = await page.evaluate(async ({ h, CELL, COLS, ROWS, SCENE, VIEWS, LAMPS }) => {
      const { setUp } = await pageImport("http://t/test/render/terrain-page.js");
      const field = { x0: 0, y0: 0, cell: CELL, cols: COLS, rows: ROWS, h: Float32Array.from(h), floor: 0, max: Math.max(...h), tolerance: 0.5 };
      const { draw, k } = await setUp(field, { scene: SCENE }), whole = { rect: SCENE, w: 240, h: 180 }, out = { k };
      for (const [name, view] of Object.entries(VIEWS)) out[name] = draw({ ...view, ...whole });
      for (const [name, lamp] of Object.entries(LAMPS)) out[name] = draw({ lamp, ...whole });
      const near = { x: 380, y: 430, bulb: 6 };
      out.onGround = draw({ lamp: { ...near, elevation: 0 }, ...whole });
      out.aSquareUp = draw({ lamp: { ...near, elevation: 5 }, ...whole });
      out.held = draw({ lamp: { ...LAMPS.onTop, elevation: 18, token: true }, ...whole });
      out.inCave = draw({ lamp: { ...LAMPS.onTop, elevation: 4, token: true }, ...whole });
      out.under = draw({ lamp: { ...near, elevation: -10 }, ...whole });
      out.faraway = draw({ lamp: { ...near, elevation: 5 }, ...whole, lit: [5000, 5000, 400, 400] });
      out.again = draw({ ...VIEWS.low, ...whole });
      out.fade = draw({ toLight: 90, altitude: 25, size: 19, rect: [400, 220, 150, 1], w: 150, h: 1 });
      out.overWalls = draw({ ...VIEWS.low, ...whole, mask: [0.5, 0.25, 0] });
      // A ramp of 1 in 8 whose steps of grey are 13 cells wide, as on a large map.
      const wide = { ...field, h: Float32Array.from(h, (_, n) => Math.round((n % COLS + 0.5) * CELL / 8 / k / 0.4) * 0.4), max: 8 };
      out.wideSteps = (await setUp(wide, { scene: SCENE })).draw({ toLight: 0, altitude: 9, size: 1, ...whole });
      return out;
    }, { h, CELL, COLS, ROWS, SCENE, VIEWS, LAMPS });
  } finally { await browser.close(); }
});

const at = (view, x, y, channel = "dark") => view[channel][Math.floor(y / 5) * 240 + Math.floor(x / 5)];

test("the test's px in a unit are the page's", () => { expect(shown.k).toBe(K); });

for (const name of ["low", "wide", "sharp"]) test(`the block's shadow matches rays followed one by one: ${name}`, () => {
  let sum = 0, n = 0, off = 0;
  // Away from the ramp, whose slope is shaded too, and from the block's own rim, a cell wide.
  for (let y = 252.5; y < 900; y += 15) for (let x = 2.5; x < 1200; x += 15) {
    if (x > BLOCK.x0 - 30 && x < BLOCK.x1 + 30 && y > BLOCK.y0 - 30 && y < BLOCK.y1 + 30) continue;
    const e = Math.abs(at(shown[name], x, y) - brute(x, y, VIEWS[name]));
    sum += e; n++;
    if (e > 0.35) off++;
  }
  expect(shown[name].error).toBe(0);
  // Part of this is the ramp's lowest ledge, smoothed as a slope for it is lower than the picture's tolerance.
  expect(sum / n).toBeLessThan(0.013);
  expect(off / n).toBeLessThan(0.01);
});

for (const name of Object.keys(LAMPS)) test(`the block's shadow from a lamp matches rays followed one by one: ${name}`, () => {
  let sum = 0, n = 0;
  for (let y = 302.5; y < 900; y += 15) for (let x = 2.5; x < 1200; x += 15) {
    if (x > BLOCK.x0 - 30 && x < BLOCK.x1 + 30 && y > BLOCK.y0 - 30 && y < BLOCK.y1 + 30) continue;
    sum += Math.abs(at(shown[name], x, y) - bruteLamp(x, y, LAMPS[name])); n++;
  }
  expect(shown[name].error).toBe(0);
  // From a lamp on the block, its edge lands over twice as far out on the floor, and so does what the edge is out by.
  expect(sum / n).toBeLessThan(name === "onTop" ? 0.02 : 0.015);
});

test("a lamp's height counts from the ground under it, and is a square at least; a token's light is where it is on the map", () => {
  expect(shown.held.dark).toEqual(shown.onTop.dark);
  expect(shown.onGround.dark).toEqual(shown.aSquareUp.dark);
});

test("no shade for a light under the ground or away from it", () => {
  expect(shown.inCave).toBe(null);
  expect(shown.under).toBe(null);
  expect(shown.faraway).toBe(null);
});

describe("slopes", () => {
  const along = () => Array.from({ length: 80 }, (_, i) => at(shown.east, 200 + 5 * i, 100));
  test("level ground in the light keeps all of it", () => {
    for (const name of ["low", "wide", "sharp", "west", "east"]) expect(at(shown[name], 100, 700)).toBe(0);
  });
  test("a slope that faces away is darker, one that faces the light is not", () => {
    // The ramp rises eastwards at 1 in 4 = 0.25, against tan 30° = 0.577 for the light.
    expect(Math.abs(along().reduce((t, v) => t + v, 0) / 80 - 0.25 / 0.577)).toBeLessThan(0.02);
    expect(at(shown.west, 400, 100)).toBe(0);
  });
  test("a slope drawn in steps of grey is shaded evenly", () => {
    expect(Math.max(...along()) - Math.min(...along())).toBeLessThan(0.15);
  });
});

test("a slope is shaded evenly where its steps of grey are many cells wide", () => {
  const along = Array.from({ length: 120 }, (_, i) => at(shown.wideSteps, 200 + 5 * i, 450));
  expect(Math.max(...along) - Math.min(...along)).toBeLessThan(0.15);
});

test("the top of a cliff stays lit to its edge on the side away from the light", () => {
  // The light is in the west; the block's top ends at x = 600.
  for (const x of [560, 580, 588]) expect(at(shown.west, x, 450)).toBeLessThan(0.05);
  expect(at(shown.west, 612, 450)).toBeGreaterThan(0.95);
});

test("the side of a wide light's shadow fades without steps", () => {
  // A px a texel across one side of the block's shadow. In steps, dark would come in bursts with nothing between them.
  const { dark } = shown.fade, gained = dark.slice(12).map((v, i) => v - dark[i]);
  const from = dark.findIndex(v => v > 0.15), to = dark.findIndex(v => v > 0.7);
  expect(to - from).toBeGreaterThan(30);
  const ripple = Math.max(...gained.slice(from, to - 12)) / Math.max(1e-3, Math.min(...gained.slice(from, to - 12)));
  expect(ripple).toBeLessThan(3);
});

test("a light that turns away and back draws the same shade", () => {
  expect(shown.again.dark).toEqual(shown.low.dark);
});

test("over the walls' shadow it takes its share of what they leave, and a limited wall keeps its own", () => {
  const lit = [100, 700], dark = [640, 470];
  expect(at(shown.low, ...dark)).toBeGreaterThan(0.95);
  expect(at(shown.overWalls, ...lit)).toBeCloseTo(0.5, 1);
  expect(at(shown.overWalls, ...dark)).toBeGreaterThan(0.95);
  expect(at(shown.overWalls, ...dark, "green")).toBeCloseTo(0.25, 1);
});
