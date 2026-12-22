// Volumetrics (0.50.13): walls in a spotlight's beam. Renders the shader (raw WebGL, headless Chromium) for a beam
// pointing south with and without a wall across it, mist only, and compares the same pixels (same noise) so only the
// wall's effect is measured:
// - a wall as tall as the sky: the air past it is dark;
// - a low wall (70% of the lamp's height): just past it the low air is shaded, and less so further on, where the
//   light passes over it;
// - a raised wall (from 70% of the lamp's height up): the light passes under it close by;
// - the air before the wall is untouched.
// Also beamWalls (volume-geometry.js): which walls are fed and in what units. With PENUMBRA_SHOTS set, writes a PNG.
import { beforeAll, describe, expect, test } from "vitest";
import { VERTEX, FRAGMENT, defaultUniforms, MAX_WALLS } from "../../scripts/effects/volumes/shader.js";
import { volumeFrame, normalizeVolume, falloffDistance, FALLOFF, beamNorm, beamWalls } from "../../scripts/core/volume-geometry.js";
import { projMap } from "../../scripts/light/projection.js";
import { launchGL, newPage, shotPath } from "./browser.mjs";

describe("beamWalls", () => {
  const lamp = { x: 300, y: 100, z: 30 };   // 30 ft up, floor at 0
  const walls = [
    { ax: 0, ay: 250, bx: 600, by: 250, bottom: -Infinity, top: Infinity },   // full
    { ax: 0, ay: 400, bx: 600, by: 400, bottom: 0, top: 9 },                  // low
    { ax: 0, ay: 300, bx: 600, by: 300, bottom: 40, top: 60 },                // above the lamp: no part of the beam
    { ax: 5000, ay: 5000, bx: 5100, by: 5000, bottom: 0, top: 10 },           // outside the rect
    { ax: 0, ay: 150, bx: 600, by: 150, bottom: -20, top: -5 }                // below the floor
  ];
  const w = beamWalls(walls, lamp, 30, [0, 0, 600, 600], MAX_WALLS);
  test("only the walls the beam can meet", () => {
    expect(w.count).toBe(2);
  });
  test("arrays sized for the shader", () => {
    expect(w.seg).toHaveLength(4 * MAX_WALLS);
    expect(w.z).toHaveLength(2 * MAX_WALLS);
  });
  test("nearest first, relative to the lamp, a full wall ±1e4", () => {
    expect([...w.seg.slice(0, 4)].join()).toBe("-300,150,300,150");
    expect(w.z[0]).toBe(-1e4);
    expect(w.z[1]).toBe(1e4);
  });
  test("a low wall in the beam's units (floor −1, its top −0.7)", () => {
    expect(Math.abs(w.z[2] - -1)).toBeLessThan(1e-6);
    expect(Math.abs(w.z[3] - -0.7)).toBeLessThan(1e-6);
  });
  // Only walls that cross the beam's hull count (a wall in its rect but off to the side doesn't take a slot).
  test("walls off the beam's hull are left out", () => {
    const hull = [300, 100, 200, 500, 400, 500];
    const side = beamWalls([{ ax: 0, ay: 120, bx: 60, by: 160, bottom: -Infinity, top: Infinity }, { ax: 250, ay: 300, bx: 350, by: 300, bottom: -Infinity, top: Infinity }], lamp, 30, [0, 0, 600, 600], MAX_WALLS, hull);
    expect(side.count).toBe(1);
    expect(side.seg[1]).toBe(200);
  });
  test("the same wall twice counts once", () => {
    const twice = beamWalls([walls[0], { ...walls[0] }], lamp, 30, [0, 0, 600, 600], MAX_WALLS);
    expect(twice.count).toBe(1);
  });
  test(`at most ${MAX_WALLS}, the nearest kept`, () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ ax: 0, ay: 120 + i * 10, bx: 600, by: 120 + i * 10, bottom: -Infinity, top: Infinity }));
    const m = beamWalls(many, lamp, 30, [0, 0, 600, 600], MAX_WALLS);
    expect(m.count).toBe(MAX_WALLS);
    expect(m.seg[1]).toBe(20);
  });
});

// ---- The shader ----
// Lamp at (300, 100), 600 px up, aimed south at (300, 520): the pool's far side well past y 500.
const L = { x: 300, y: 100, h: 600, tx: 300, ty: 520 };
const dx = L.tx - L.x, dy = L.ty - L.y, len = Math.hypot(dx, dy, L.h);
const beam = { h: L.h, axis: [dx / len, dy / len, -L.h / len], inner: 14 * Math.PI / 180, outer: 19 * Math.PI / 180, dropoff: 0, dist: len };
const pool = [];
for (let i = 0; i < 48; i++) { const a = 2 * Math.PI * i / 48; pool.push(300 + 170 * Math.cos(a), 520 + 260 * Math.sin(a)); }
const frame = volumeFrame("spot", { x: L.x, y: L.y, target: { x: L.tx, y: L.ty }, shape: pool, beam });
const v = normalizeVolume({ enabled: true, sourceGlow: 0, rays: { brightness: 0 }, motes: { brightness: 0 }, mist: { brightness: 2, density: 1 } });
const base = {
  ...Object.fromEntries(Object.entries(defaultUniforms()).filter(([, val]) => typeof val === "number" || val instanceof Float32Array).map(([k, val]) => [k, typeof val === "number" ? val : [...val]])),
  uLightType: 1, uOrigin: frame.origin, uAxis: frame.axis, uLength: frame.length, uSpread: frame.spread,
  uBeamOn: 1, uBeamAxis: frame.beam.axis, uBeamH: frame.beam.h, uBeamCos: [Math.cos(frame.beam.inner), Math.cos(frame.beam.outer)], uBeamDrop: 0,
  uBeamNorm: beamNorm(frame.beam), uBlur: 0, uGlow: 0, uFalloff: FALLOFF[v.falloff], uDistance: falloffDistance(v, frame, 20),
  uColor: [1, 1, 1], uRays: [0, 0.5, 1, 0], uMotes: [0, 0.5, 1, 0], uMist: [2, 1, 1, 0], uGrid: 100, uTime: 3, uAlpha: 1, uPx: 1, uOctaves: 2, uSamples: 16, uSeed: 0.4, pnGoboOn: 0
};
const wall = (top, bottom = -1e4) => ({ uWallCount: 1, uWallSeg: [-300, 150, 300, 150, ...new Array(4 * MAX_WALLS - 4).fill(0)], uWallZ: [bottom, top, ...new Array(2 * MAX_WALLS - 2).fill(0)] });
// 0.50.14: a single slide (no Repeat) over the pool, white inside: the beam between lamp and pool keeps its air
// (it takes the image where its light lands; read where the air was, it went dark outside the pool's frame).
const R = 700, M = projMap({ x: L.x, y: L.y, r: R }, { cx: 300, cy: 520, ux: 0, uy: 1, a: 280, b: 190 });
const slide = { pnGoboOn: 1, pnGoboTile: 0, pnGoboMode: 0, pnGoboA: [...M.pnProjA], pnGoboB: [...M.pnProjB], uGoboRect: [L.x - R, L.y - R, 2 * R], whiteGobo: 1 };
const offSlide = { ...slide, pnGoboB: [M.pnProjB[0] + 5, M.pnProjB[1]] };   // the image moved right off the pool
const cases = { none: {}, full: wall(1e4), low: wall(-0.3), raised: wall(1e4, -0.3), slide, offSlide, behind: { uWallCount: 1, uWallSeg: [-300, 700, 300, 700, ...new Array(4 * MAX_WALLS - 4).fill(0)], uWallZ: [-1e4, 1e4, ...new Array(2 * MAX_WALLS - 2).fill(0)] } };

let res;
beforeAll(async () => {
  const browser = await launchGL();
  try {
    const page = await newPage(browser);
    res = await page.evaluate(({ VERTEX, FRAGMENT, base, cases }) => {
      const W = 600, H = 800, out = {};
      const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
      const gl = cv.getContext("webgl", { preserveDrawingBuffer: true });
      const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
      const vert = VERTEX.replace("gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0);",
        "gl_Position = vec4(aVertexPosition.x / 300.0 - 1.0, 1.0 - aVertexPosition.y / 400.0, 0.0, 1.0);");
      let p;
      try { p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vert)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FRAGMENT)); gl.linkProgram(p); gl.useProgram(p); }
      catch (err) { return { error: String(err.message) }; }
      const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, W, 0, 0, H, 0, H, W, 0, W, H]), gl.STATIC_DRAW);
      gl.vertexAttrib1f(gl.getAttribLocation(p, "aDepthValue"), 1); const loc = gl.getAttribLocation(p, "aVertexPosition"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      const set = (k, val) => {
        const info = [...Array(gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS)).keys()].map(i => gl.getActiveUniform(p, i)).find(u => u.name === k || u.name === `${k}[0]`);
        if (!info) return;
        const l = gl.getUniformLocation(p, info.name);
        const T = info.type, a = Array.isArray(val) ? val : [val];
        if (T === gl.FLOAT) gl.uniform1fv(l, a); else if (T === gl.FLOAT_VEC2) gl.uniform2fv(l, a); else if (T === gl.FLOAT_VEC3) gl.uniform3fv(l, a); else if (T === gl.FLOAT_VEC4) gl.uniform4fv(l, a);
      };
      // A white 1 × 1 gobo image on unit 0 (the sampler's default).
      const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      const shots = [];
      for (const [name, c] of Object.entries(cases)) {
        for (const [k, val] of Object.entries({ ...base, pnGoboOn: 0, ...c })) set(k, val);
        gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        const px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
        // Mean brightness in bands across the beam (rows y0–y1, x 260–340), rows flipped (readPixels starts at the bottom).
        const band = (y0, y1) => { let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = 260; x < 340; x++) { const o = ((H - 1 - y) * W + x) * 4; s += px[o]; n++; } return s / n; };
        out[name] = { before: band(170, 240), near: band(262, 300), mid: band(330, 380), far: band(470, 540) };
        shots.push(cv.toDataURL("image/png"));
      }
      return { out, shots };
    }, { VERTEX, FRAGMENT, base, cases });
    if (!res.error) {
      const out = shotPath("penumbra-volume-walls.png");
      if (out) {
        // A contact sheet: none, full, low, raised side by side.
        const sheet = `<html><body style="margin:0;background:#000">${res.shots.slice(0, 4).map(s => `<img src="${s}">`).join("")}</body></html>`;
        const pg = await newPage(browser, { viewport: { width: 2400, height: 800 } });
        await pg.setContent(sheet);
        await pg.screenshot({ path: out });
      }
    }
  } finally {
    await browser.close();
  }
});

const ratio = (c, k) => res.out[c][k] / Math.max(1e-3, res.out.none[k]);

test("the shader compiles and links", () => {
  expect(res.error).toBeUndefined();
});
test("the beam draws past the wall's line without a wall", () => {
  expect(res.out.none.near).toBeGreaterThan(20);
  expect(res.out.none.far).toBeGreaterThan(10);
});
test("before the wall: untouched", () => {
  for (const c of ["full", "low", "raised", "behind"]) expect(Math.abs(ratio(c, "before") - 1), c).toBeLessThan(0.03);
});
test("a wall as tall as the sky: the air past it dark", () => {
  expect(ratio("full", "near")).toBeLessThan(0.05);
  expect(ratio("full", "far")).toBeLessThan(0.05);
});
test("a low wall: the low air just past it shaded, coming back as the light passes over it", () => {
  expect(ratio("low", "near")).toBeLessThan(0.9);
  expect(ratio("low", "near")).toBeGreaterThan(0.2);
  expect(ratio("low", "near")).toBeLessThan(ratio("low", "mid"));
  expect(ratio("low", "mid")).toBeLessThan(ratio("low", "far"));
  expect(ratio("low", "far")).toBeGreaterThan(0.6);
});
test("a raised wall: light under it close by, less further on", () => {
  expect(ratio("raised", "near")).toBeGreaterThan(0.2);
  expect(ratio("raised", "near")).toBeLessThan(0.95);
  expect(ratio("raised", "far")).toBeLessThan(ratio("raised", "near"));
});
test("a single slide (no Repeat): the beam keeps its air from the lamp on", () => {
  expect(ratio("slide", "before")).toBeGreaterThan(0.9);
  expect(ratio("slide", "near")).toBeGreaterThan(0.9);
});
test("the slide moved off the pool: the beam's air goes dark too", () => {
  expect(ratio("offSlide", "before")).toBeLessThan(0.1);
  expect(ratio("offSlide", "near")).toBeLessThan(0.1);
});
test("a wall past this column (beyond the pool): no effect", () => {
  expect(Math.abs(ratio("behind", "near") - 1)).toBeLessThan(0.03);
});
