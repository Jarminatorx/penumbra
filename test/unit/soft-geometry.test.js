// scripts/core/soft-shadows/geometry.js: the mask maths (what the GPU computes) against brute-force ray casting
// of a sampled light disc, on scenes built to stress the hard cases.
import { describe, expect, test } from "vitest";
import { bruteVisibility, litShare, maskVisibility, segmentOcclusion, stableMaskRect, texelFactor } from "../../scripts/core/soft-shadows/geometry.js";
import { buildWallGraph, locateLight } from "../../scripts/core/soft-shadows/wall-graph.js";
import { pointInPolygon } from "../../scripts/core/polygon.js";
import { scenes, box, directional } from "../soft-scenes.mjs";
import { parallelLitPolygon } from "../../scripts/core/directional-geometry.js";

const rnd = (a, b) => a + Math.random() * (b - a);

test("face sides: a point just on the cross > 0 side of an edge is in its left face", () => {
  let bad = 0, tested = 0;
  for (const scene of scenes()) {
    const g = buildWallGraph(scene.walls);
    for (const e of g.edges) {
      if (e.left < 0) continue;
      const mx = (e.ax + e.bx) / 2, my = (e.ay + e.by) / 2;
      const L = Math.hypot(e.bx - e.ax, e.by - e.ay);
      const nx = -(e.by - e.ay) / L, ny = (e.bx - e.ax) / L;   // cross(b - a, n) > 0
      for (const [s, want] of [[1, e.left], [-1, e.right]]) {
        const got = locateLight(g, mx + nx * s * 0.25, my + ny * s * 0.25).face;
        tested++;
        if (got !== want) bad++;
      }
    }
  }
  expect(bad, `face sides: ${bad} of ${tested} wrong`).toBe(0);
});

describe("structure of simple cases", () => {
  test("square: one face, edges between 0 and 1", () => {
    const g = buildWallGraph(box(0, 0, 100, 100));
    expect(g.faces).toHaveLength(1);
    for (const e of g.edges) expect([e.left, e.right].sort().join()).toBe("0,1");
  });
  test("pillar in room: two faces, light in the room", () => {
    const room = buildWallGraph([...box(0, 0, 1000, 1000), ...box(400, 400, 100, 100)]);
    const loc = locateLight(room, 200, 200);
    expect(room.faces).toHaveLength(2);
    expect(loc.face).not.toBe(0);
  });
  test("lone wall: same face both sides", () => {
    const lone = buildWallGraph([{ ax: 0, ay: 0, bx: 100, by: 0 }]);
    expect(lone.edges[0].left).toBe(lone.edges[0].right);
  });
});

test("single segment far from the light: our profile vs brute force", () => {
  let worst = 0;
  for (let k = 0; k < 3000; k++) {
    const light = { x: 0, y: 0, r: rnd(5, 60), range: 1e9 };
    const ax = rnd(-400, 400), ay = rnd(150, 300), bx = ax + rnd(-300, 300), by = ay + rnd(-50, 50);
    const px = rnd(-800, 800), py = rnd(320, 900);
    const ours = 1 - Math.min(1, segmentOcclusion(px, py, light, { ax, ay, bx, by }));
    const truth = bruteVisibility([{ ax, ay, bx, by }], light, { x: px, y: py }, 2048);
    worst = Math.max(worst, Math.abs(ours - truth));
  }
  expect(worst, `single segment: worst error ${worst}`).toBeLessThan(0.05);
});

// Big bulbs right next to walls (the bulb beside the wall, not only behind it): our occlusion vs brute force,
// full-height and finite walls.
test("bulb next to wall: occlusion vs brute force", () => {
  let worst = 0, sum = 0, n = 0;
  for (let k = 0; k < 2000; k++) {
    const ax = rnd(-300, 300), ay = rnd(-120, 120), bx = rnd(-300, 300), by = rnd(-120, 120);
    const dist = Math.hypot(bx - ax, by - ay) > 1 ? null : 1;
    if (dist) continue;
    // A light near the wall, its bulb up to 0.95 of the way to it.
    const lx = rnd(-200, 200), ly = rnd(-200, 200);
    const dW = (() => { const ex = bx - ax, ey = by - ay, t = Math.max(0, Math.min(1, ((lx - ax) * ex + (ly - ay) * ey) / (ex * ex + ey * ey))); return Math.hypot(ax + ex * t - lx, ay + ey * t - ly); })();
    if (dW < 5) continue;
    const r = rnd(0.3, 0.95) * dW, H = rnd(80, 300);
    const finite = Math.random() < 0.5;
    const top = finite ? rnd(0.2, 0.9) * H : Infinity;
    const light = { x: lx, y: ly, r, z: finite ? H : undefined, floor: 0, range: 1e9 };
    const px = rnd(-600, 600), py = rnd(-600, 600);
    if (Math.hypot(px - lx, py - ly) < r * 1.05) continue;   // under the bulb itself: out of scope
    const ours = 1 - Math.min(1, segmentOcclusion(px, py, light, { ax, ay, bx, by, topA: top, topB: top }));
    const truth = bruteVisibility([{ ax, ay, bx, by, topA: top, topB: top }], { ...light, z: finite ? H : Infinity }, { x: px, y: py }, 2048);
    const e = Math.abs(ours - truth);
    worst = Math.max(worst, e); sum += e; n++;
  }
  expect(sum / n, `bulb next to wall: mean ${sum / n}`).toBeLessThan(0.003);
  expect(worst, `bulb next to wall: worst ${worst}`).toBeLessThan(0.06);
});

describe("finite walls (heights)", () => {
  test("our profile vs 3D brute force", () => {
    let worst = 0, sum = 0, n = 0;
    for (let k = 0; k < 2000; k++) {
      const H = rnd(50, 400);
      const light = { x: 0, y: 0, r: rnd(5, 60), z: H, floor: 0, range: 1e9 };
      const ax = rnd(-300, 300), ay = rnd(150, 300), bx = ax + rnd(-200, 200), by = ay + rnd(-50, 50);
      // Tops (sometimes none), bottoms (sometimes raised: hanging walls), sloped or level.
      const pick = () => rnd(0.1, 1.3) * H;
      let tA = Math.random() < 0.25 ? Infinity : pick(), tB = Math.random() < 0.5 ? tA : (tA === Infinity ? Infinity : pick());
      let bA = Math.random() < 0.5 ? -Infinity : rnd(0, 0.8) * H, bB = Math.random() < 0.5 ? bA : (bA === -Infinity ? -Infinity : rnd(0, 0.8) * H);
      if (Number.isFinite(tA) && Number.isFinite(bA)) { tA = Math.max(tA, bA + 1); tB = Math.max(tB, bB + 1); }
      const px = rnd(-700, 700), py = rnd(320, 900);
      const ours = 1 - Math.min(1, segmentOcclusion(px, py, light, { ax, ay, bx, by, topA: tA, topB: tB, botA: bA, botB: bB }));
      const truth = bruteVisibility([{ ax, ay, bx, by, topA: tA, topB: tB, botA: bA, botB: bB }], light, { x: px, y: py }, 2048);
      const e = Math.abs(ours - truth);
      worst = Math.max(worst, e); sum += e; n++;
    }
    expect(worst, `finite walls: worst error ${worst}`).toBeLessThan(0.03);
    expect(sum / n, `finite walls: mean ${sum / n}`).toBeLessThan(0.002);
  });

  // Behind a 60 px wall 200 px from a light 150 px up, the shadow of a point light ends at 200·60/(150 − 60) ≈ 133 px past the wall.
  test("shadow length", () => {
    const L = { x: 0, y: 100, r: 0.5, z: 150, floor: 0, range: 1e9 };
    const vis = y => 1 - Math.min(1, segmentOcclusion(0, y, L, { ax: -120, ay: -100, bx: 120, by: -100, topA: 60, topB: 60 }));
    expect(vis(-100 - 120), `vis at 120 px ${vis(-220)}`).toBeLessThan(0.01);
    expect(vis(-100 - 146), `vis at 146 px ${vis(-246)}`).toBeGreaterThan(0.99);
  });
});

// Directional (far bulb): shadow length of a low wall is h / tan(altitude), and full-height walls cast parallel
// shadows of constant width.
describe("directional far bulb", () => {
  const view = { x0: -400, y0: -400, x1: 400, y1: 400 };
  test("shadow length", () => {
    // Light from the south (90°) at 30°: a 60 px wall along y = 0 shades up to 60/tan 30° ≈ 104 px north of it.
    const L = directional(view, 90, { altitude: 30, size: 0.01 });
    const vis = y => 1 - Math.min(1, segmentOcclusion(0, y, L, { ax: -200, ay: 0, bx: 200, by: 0, topA: 60, topB: 60 }));
    expect(vis(-95), `vis at 95 px ${vis(-95)}`).toBeLessThan(0.01);
    expect(vis(-113), `vis at 113 px ${vis(-113)}`).toBeGreaterThan(0.99);
  });
  test("parallel shadow, no fanning", () => {
    // Full-height wall: the umbra keeps the wall's width far behind it (parallel, not fanning).
    const F = directional(view, 90, { size: 0.01 });
    const at = (x, y) => 1 - Math.min(1, segmentOcclusion(x, y, F, { ax: -100, ay: 0, bx: 100, by: 0 }));
    expect(at(-95, -350)).toBeLessThan(0.01);
    expect(at(95, -350)).toBeLessThan(0.01);
    expect(at(-106, -350)).toBeGreaterThan(0.99);
    expect(at(106, -350)).toBeGreaterThan(0.99);
  });
});

describe("whole scenes: mask vs brute force on a grid", () => {
  for (const scene of scenes()) {
    scene.lights.forEach((light, index) => {
      test(`${scene.name}, light ${index + 1}`, { timeout: 120_000 }, () => {
        const g = buildWallGraph(scene.walls);
        const loc = locateLight(g, light.x, light.y);
        const errs = [];
        let leaks = 0, overDark = 0;
        const { x0, y0, x1, y1 } = scene.view, N = scene.grid ?? 70;
        for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
          const px = x0 + (i + 0.5) / N * (x1 - x0), py = y0 + (j + 0.5) / N * (y1 - y0);
          if (Math.hypot(px - light.x, py - light.y) > light.range) continue;
          const ours = maskVisibility({ graph: g, loc }, light, px, py);
          const truth = bruteVisibility(scene.walls, light, { x: px, y: py }, 512);
          errs.push(Math.abs(ours - truth));
          if (truth < 0.02 && ours > 0.1) leaks++;
          if (truth > 0.98 && ours < 0.9) overDark++;
        }
        const mean = errs.reduce((s, e) => s + e, 0) / errs.length;
        expect(leaks, `${scene.name}: ${leaks} leaks (dark in truth, lit by us)`).toBe(0);
        if (!scene.allowOverDark) expect(overDark, `${scene.name}: ${overDark} points lit in truth but dark in ours`).toBe(0);
        expect(mean, `${scene.name}: mean error ${mean}`).toBeLessThan(scene.meanTol ?? 0.01);
      });
    });
  }
});

// Mask rect for a moving area (a spotlight's pool as its target is dragged): covers what's asked, texels on one
// world grid, texture rarely resized.
describe("litShare: the share of a light at a point, from the parts its mask is drawn from", () => {
  const partsOf = (light, settled, moving = []) => {
    const at = segments => { const graph = buildWallGraph(segments); return { graph, loc: locateLight(graph, light.x, light.y) }; };
    const walls = [at(settled), ...(moving.length ? [at(moving)] : [])];
    return { light, rooms: walls[0], walls };
  };
  const seg = (ax, ay, bx, by, more = {}) => ({ ax, ay, bx, by, weight: 1, oneWay: 0, topA: Infinity, topB: Infinity, botA: -Infinity, botB: -Infinity, ...more });

  test("on the floor it is the mask's own value, on every scene", () => {
    for (const scene of scenes()) {
      for (const light of scene.lights) {
        const parts = partsOf(light, scene.walls);
        for (let k = 0; k < 100; k++) {
          const px = rnd(scene.view.x0, scene.view.x1), py = rnd(scene.view.y0, scene.view.y1);
          expect(litShare(parts, px, py), `${scene.name} at ${px},${py}`).toBe(maskVisibility(parts.rooms, light, px, py));
        }
      }
    }
  });

  test("on the floor it is the mask's own value for a directional light", () => {
    const view = { x0: -400, y0: -400, x1: 400, y1: 400 };
    const walls = [seg(-200, 0, 200, 0, { topA: 240, topB: 240 }), seg(100, -300, 300, -250), seg(-300, 200, -250, 380, { botA: 60, botB: 60 })];
    for (const toLight of [90, 200, 315]) {
      const parts = partsOf(directional(view, toLight, { altitude: 45, size: 2 }), walls);
      for (let k = 0; k < 200; k++) {
        const px = rnd(-400, 400), py = rnd(-400, 400);
        expect(litShare(parts, px, py), `${toLight}° at ${px},${py}`).toBe(maskVisibility(parts.rooms, parts.light, px, py));
      }
    }
  });

  test("a moving wall's graph casts beside the settled walls'", () => {
    const light = { x: 0, y: 0, r: 10, range: 1e9 };
    const settled = [seg(-400, -300, 400, -300)], panel = [seg(-50, 100, 50, 100)];
    expect(litShare(partsOf(light, settled), 0, 200)).toBe(1);
    expect(litShare(partsOf(light, settled, panel), 0, 200)).toBe(0);
    expect(litShare(partsOf(light, settled, panel), 300, 200)).toBe(1);
  });

  test("a closed room the light stands outside of is dark, and all else is dark from inside one", () => {
    const light = { x: 0, y: 0, r: 10, range: 1e9 };
    const parts = partsOf(light, box(200, 200, 100, 100));
    expect(litShare(parts, 250, 250)).toBe(0);
    const inside = partsOf({ ...light, x: 250, y: 250 }, box(200, 200, 100, 100));
    expect(litShare(inside, 250, 260)).toBe(1);
    expect(litShare(inside, 0, 0)).toBe(0);
  });

  // A lamp 400 px up at (0, 0) and a 200 px wall across y = 100: the floor is shadowed from the wall to y = 200.
  describe("a lamp's short wall", () => {
    const lamp = { x: 0, y: 0, r: 1, z: 400, floor: 0, range: 1e9 };
    const low = partsOf(lamp, [seg(-50, 100, 50, 100, { topA: 200, topB: 200 })]);
    const hang = partsOf(lamp, [seg(-50, 100, 50, 100, { botA: 160, botB: 160 })]);
    test("the floor is shaded to twice the wall's distance", () => {
      expect(litShare(low, 0, 150)).toBe(0);
      expect(litShare(low, 0, 197)).toBe(0);
      expect(litShare(low, 0, 203)).toBe(1);
      expect(litShare(low, 0, 300, 0)).toBe(1);
    });
    test("before the wall and beside it: lit", () => {
      expect(litShare(low, 0, 90)).toBe(1);
      expect(litShare(low, 80, 150)).toBe(1);
    });
    test("at y = 150 the shadow's top is 100 px up: a point above it is lit", () => {
      expect(litShare(low, 0, 150, 96)).toBe(0);
      expect(litShare(low, 0, 150, 104)).toBe(1);
    });
    test("a point as high as the bulb, or higher, is lit over the wall", () => {
      expect(litShare(low, 0, 150, 400)).toBe(1);
      expect(litShare(low, 0, 150, 900)).toBe(1);
    });
    test("under a wall hanging from 160 px the floor is lit and the shadow starts above", () => {
      expect(litShare(hang, 0, 150)).toBe(1);
      expect(litShare(hang, 0, 150, 120)).toBe(0);
      expect(litShare(hang, 0, 150, 20)).toBe(1);
    });
    test("a wall with no top shades a point at any height", () => {
      const tall = partsOf(lamp, [seg(-50, 100, 50, 100)]);
      expect(litShare(tall, 0, 150, 390)).toBe(0);
      expect(litShare(tall, 0, 150, 900)).toBe(0);
    });
  });

  // Light from the south (90°) at 45°: a 240 px wall along y = 0 shades the floor 240 px north of it.
  describe("a directional light's short wall", () => {
    const view = { x0: -400, y0: -400, x1: 400, y1: 400 };
    const sun = { ...directional(view, 90, { altitude: 45, size: 0.01 }), range: 1e9 };
    const parts = partsOf(sun, [seg(-200, 0, 200, 0, { topA: 240, topB: 240 })]);
    test("its shadow is the wall's height long", () => {
      expect(litShare(parts, 0, -100)).toBe(0);
      expect(litShare(parts, 0, -400)).toBe(1);
      expect(litShare(parts, 0, 100)).toBe(1);
    });
    test("the shadow's top falls with distance: 140 px up at 100 px, 40 px up at 200 px", () => {
      expect(litShare(parts, 0, -100, 120)).toBe(0);
      expect(litShare(parts, 0, -100, 160)).toBe(1);
      expect(litShare(parts, 0, -200, 120)).toBe(1);
      expect(litShare(parts, 0, -200, 20)).toBe(0);
    });
  });
});

describe("stable mask rect", () => {
  test("a moving area: on the grid, covered, under the cap, steady size", () => {
    let prev, sizes = new Set(), dims = new Set(), offGrid = 0, uncovered = 0, overCap = 0;
    for (let i = 0; i < 200; i++) {
      const want = [rnd(-500, 500), rnd(-500, 500), 2600 + i * 2.3, 1500 + i * 1.7];
      const m = stableMaskRect(want, 2048, prev);
      prev = m.size; sizes.add(m.size); dims.add(`${m.tw}x${m.th}`);
      const [x, y, w, h] = m.rect;
      if (Math.abs(x / m.size - Math.round(x / m.size)) > 1e-6 || Math.abs(y / m.size - Math.round(y / m.size)) > 1e-6) offGrid++;
      if (x > want[0] || y > want[1] || x + w < want[0] + want[2] || y + h < want[1] + want[3]) uncovered++;
      if (m.tw > 2048 + 63 || m.th > 2048 + 63 || Math.abs(w - m.tw * m.size) > 1e-6) overCap++;
    }
    expect(offGrid, `${offGrid} rects off their texel grid`).toBe(0);
    expect(uncovered, `${uncovered} rects don't cover the area`).toBe(0);
    expect(overCap, `${overCap} textures over the cap / size mismatch`).toBe(0);
    expect(sizes.size, `texel size kept while the area grows a little (${[...sizes]})`).toBeLessThanOrEqual(2);
    expect(dims.size, `texture rarely resized over 200 frames (${dims.size} sizes)`).toBeLessThanOrEqual(12);
  });
  test("small areas one texel per px on whole px", () => {
    const small = stableMaskRect([0.4, 10.7, 200, 100], 2048);
    expect(small.size).toBe(1);
    expect(small.rect[0]).toBe(0);
    expect(small.rect[1]).toBe(10);
  });
  test("a texel below a scene pixel, for a view zoomed in: the smallest on the grid at or above the least asked for, and the cap still holds", () => {
    expect(stableMaskRect([0, 0, 600, 600], 2048, undefined, 0.5).size).toBe(0.5);
    expect(stableMaskRect([0, 0, 600, 600], 2048, undefined, 0.55).size).toBe(0.625);
    expect(stableMaskRect([0, 0, 600, 600], 2048, undefined, 0.1).size).toBe(0.3125);
    const capped = stableMaskRect([0, 0, 1200, 1200], 1536, undefined, 0.5);
    expect(capped.size).toBe(0.875);
    expect(capped.tw).toBeLessThanOrEqual(1536);
  });
  test("a fitted rect fits as itself", () => {
    const small = stableMaskRect([0.4, 10.7, 200, 100], 2048);
    const again = stableMaskRect(small.rect, 2048, small.size);
    expect(again.rect).toStrictEqual(small.rect);
  });
  test("a minimum texel size of 2 (Quality 1–3) halves the resolution, even after a 1 px size", () => {
    const half = stableMaskRect([0.4, 10.7, 200, 100], 2048, 1, 2);
    expect(half.size).toBe(2);
    expect(half.rect[2]).toBe(half.tw * 2);
  });
  test("the cap still wins over the minimum", () => {
    expect(stableMaskRect([0, 0, 8000, 8000], 1024, 0, 2).size).toBeGreaterThanOrEqual(8);
  });
});

// At a tiny angular size the mask is the hard shape (parallelLitPolygon). With rays fanning out from a bulb 100 scene
// diagonals away, the soft edges drifted a few px per 1000 px off the hard ones: thin dark and light lines along every
// shadow edge (light mix test, two lights at 135° / 315°).
describe("directional lights: angular size ~0 mask matches the hard shape", () => {
  const g = 100, X = 300, Y = 200, rect = { x: X, y: Y, width: 2400, height: 1800 };
  const list = [[[3, 10], [8, 10]], [[8, 10], [8, 14]], [[5, 3], [5, 5]], [[18, 9], [18, 12]], [[13, 11], [14, 11]], [[20, 2], [23, 4]]];
  const walls = list.map(([a, b]) => ({ ax: X + a[0] * g, ay: Y + a[1] * g, bx: X + b[0] * g, by: Y + b[1] * g }));
  const view = { x0: rect.x, y0: rect.y, x1: rect.x + rect.width, y1: rect.y + rect.height };
  const D = 100 * Math.hypot(rect.width, rect.height);
  const graph = buildWallGraph(walls);
  for (const toLight of [225, 45, 200]) {
    test(`${toLight}°`, () => {
      const light = directional(view, toLight, { size: 0.02, D });
      const loc = locateLight(graph, light.x, light.y);
      const pts = parallelLitPolygon(rect, toLight, walls);
      const poly = [];
      for (let i = 0; i < pts.length; i += 2) poly.push([pts[i], pts[i + 1]]);
      const edgeDist = (x, y) => {
        let m = Infinity;
        for (let i = 0; i < poly.length; i++) {
          const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length];
          const ex = bx - ax, ey = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1)));
          m = Math.min(m, Math.hypot(ax + ex * t - x, ay + ey * t - y));
        }
        return m;
      };
      let bad = 0, worst = 0;
      for (let y = rect.y + 3.5; y < rect.y + rect.height; y += 7) for (let x = rect.x + 3.5; x < rect.x + rect.width; x += 7) {
        const hard = pointInPolygon(pts, x, y) ? 1 : 0;
        const soft = maskVisibility({ graph, loc }, light, x, y) > 0.5 ? 1 : 0;
        if (hard !== soft) { const e = edgeDist(x, y); worst = Math.max(worst, e); if (e > 1) bad++; }
      }
      expect(bad, `${bad} points more than 1 px off an edge disagree, worst ${worst.toFixed(1)} px`).toBe(0);
    });
  }
});

describe("the mask budget's texel factor", () => {
  const MB = 2 ** 20;
  test("masks that fit keep their texels", () => {
    expect(texelFactor(30 * MB, 64 * MB)).toBe(1);
    expect(texelFactor(64 * MB, 64 * MB)).toBe(1);
  });
  test("masks over the budget grow their texels by the root of the excess, which brings their bytes to the budget", () => {
    const factor = texelFactor(256 * MB, 64 * MB);
    expect(factor).toBe(2);
    expect(256 * MB / factor ** 2).toBe(64 * MB);
  });
});

describe("litShare among many walls", () => {
  let seed = 5;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  test("sorting walls by direction from the light changes no answer", () => {
    for (let scene = 0; scene < 6; scene++) {
      const sticks = Array.from({ length: 120 }, () => {
        const x = rnd() * 1000 - 500, y = rnd() * 1000 - 500, a = rnd() * 2 * Math.PI, L = 20 + rnd() * 90;
        return { ax: x, ay: y, bx: x + L * Math.cos(a), by: y + L * Math.sin(a), weight: rnd() < 0.3 ? 0.5 : 1, oneWay: 0 };
      });
      const graph = buildWallGraph(sticks), light = { x: 0, y: 0, r: 5 + scene * 12, range: 700 }, loc = locateLight(graph, 0, 0);
      const parts = { light, rooms: { graph, loc }, walls: [{ graph, loc }] };
      for (let i = 0; i < 300; i++) {
        const px = rnd() * 1000 - 500, py = rnd() * 1000 - 500;
        expect(litShare(parts, px, py), `scene ${scene} at ${px},${py}`).toBeCloseTo(maskVisibility({ graph, loc }, light, px, py), 9);
      }
    }
  });
});
