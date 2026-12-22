import { beforeAll, describe, expect, test } from "vitest";
import { spotGeometry } from "../../scripts/core/spot-geometry.js";
import { launchGL, newPage, shotPath } from "./browser.mjs";

globalThis.PIXI ??= { Texture: { WHITE: null } };
globalThis.Hooks ??= { on() {}, once() {} };
await import("../../scripts/light/types/spot/index.js");
const { patchSource } = await import("../../scripts/host/render/shader-patch.js");
const injectSpot = source => patchSource(source, ["spot"]);
// penumbraSpot (SPOT_GLSL) worked out in JS, at a floor point (px, py) in units of the source radius: the shader must agree with it.
function spotIntensity(v, px, py) {
  const [lx, ly, lz] = v.spotLight, [ax, ay, az] = v.spotAxis;
  const dx = px - lx, dy = py - ly, dz = -lz;
  const len = Math.max(Math.hypot(dx, dy, dz), 1e-6);
  const c = (dx * ax + dy * ay + dz * az) / len;
  const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a || 1e-9))); return t * t * (3 - 2 * t); };
  let f = ss(v.spotCosOuter, v.spotCosInner, c);
  f *= Math.pow(Math.max(c, 1e-4), v.spotDropoff);
  const phys = Math.pow(v.spotTargetDist / len, 3);
  f *= 1 + (phys - 1) * v.spotFalloff;
  f *= 1 - ss(0.9 * v.spotRange, v.spotRange, Math.hypot(px, py));
  return Math.min(1, Math.max(0, f));
}

// A stand-in for a Foundry light fragment shader. Foundry's convention: vUvs spans the source's bounding square
// (0.5, 0.5 = source position, 0/1 = ±radius).
const base = `precision mediump float;
varying vec2 vUvs;
uniform float brightness;
void main() {
  vec3 finalColor = vec3(1.0);
  if (brightness < 0.0) { finalColor = vec3(0.5); }
  gl_FragColor = vec4(finalColor, 1.0);
}`;
const frag = injectSpot(base);

// Also check injection into a GLSL 300 es style shader.
const base300 = `#version 300 es
precision mediump float;
in vec2 vUvs;
out vec4 fragColor;
void main() { fragColor = vec4(1.0); }`;
const frag300 = injectSpot(base300);

const cases = [
  { name: "straight down", lx: 0, ly: 0, lz: 400, tx: 0, ty: 0, tz: 0, cone: 40, penumbra: 6, dropoff: 2, falloff: 0.5, range: 3000 },
  { name: "45° tilt", lx: 0, ly: 0, lz: 400, tx: 400, ty: 0, tz: 0, cone: 30, penumbra: 6, dropoff: 2, falloff: 0.5, range: 3000 },
  { name: "low and long", lx: 0, ly: 0, lz: 200, tx: 500, ty: 300, tz: 0, cone: 25, penumbra: 8, dropoff: 2, falloff: 1, range: 1400 }
];
const payload = cases.map(c => {
  const g = spotGeometry(c);
  const r = g.radius * 1.05;
  return {
    name: c.name, r,
    outer: g.outerPts.map(([x, y]) => [x - c.lx, y - c.ly]),
    target: [c.tx - c.lx, c.ty - c.ly],
    u: {
      spotEnabled: 1, spotLight: [0, 0, g.frame.h / r], spotAxis: g.frame.axis,
      spotCosInner: Math.cos(g.inner), spotCosOuter: Math.cos(g.outer),
      spotDropoff: c.dropoff, spotFalloff: c.falloff, spotTargetDist: g.frame.targetDist / r, spotRange: g.range / r
    }
  };
});

const html = `<html><body style="margin:0;background:#111"><script>
const vert = "attribute vec2 p; varying vec2 vUvs; void main(){ vUvs = p * 0.5 + 0.5; gl_Position = vec4(p.x, -p.y, 0.0, 1.0); }";
window.run = (frag, cases, N) => {
  const out = { errors: [], results: [], images: [] };
  for (const c of cases) {
    const cv = document.createElement("canvas"); cv.width = cv.height = N;
    const gl = cv.getContext("webgl", { preserveDrawingBuffer: true });
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o);
      if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) out.errors.push(gl.getShaderInfoLog(o)); return o; };
    const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, vert)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, frag));
    gl.linkProgram(pr); if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { out.errors.push(gl.getProgramInfoLog(pr)); return out; }
    gl.useProgram(pr);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    for (const [k, v] of Object.entries(c.u)) {
      const l = gl.getUniformLocation(pr, k);
      if (Array.isArray(v)) gl.uniform3fv(l, v); else gl.uniform1f(l, v);
    }
    gl.uniform1f(gl.getUniformLocation(pr, "brightness"), 1.0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    const px = new Uint8Array(N * N * 4); gl.readPixels(0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, px);
    // readPixels is bottom-up; we flipped y in the vertex shader so row 0 of the
    // read buffer is the bottom of the screen = largest world y.
    const at = (i, j) => px[((N - 1 - j) * N + i) * 4];   // i = column (x), j = row from top (y)
    const inside = (pts, x, y) => { let c = false; for (let a = 0, b = pts.length - 1; a < pts.length; b = a++) {
      const [xi, yi] = pts[a], [xj, yj] = pts[b]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
    let lit = 0, litOutside = 0, targetVal = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = ((i + 0.5) / N * 2 - 1) * c.r, y = ((j + 0.5) / N * 2 - 1) * c.r;
      const v = at(i, j);
      if (v > 2) { lit++; if (!inside(c.outer, x, y)) litOutside++; }
    }
    const ti = Math.floor((c.target[0] / c.r + 1) / 2 * N), tj = Math.floor((c.target[1] / c.r + 1) / 2 * N);
    targetVal = at(ti, tj);
    const samples = [];
    for (let j = 4; j < N; j += 23) for (let i = 4; i < N; i += 23) samples.push([i, j, at(i, j)]);
    out.results.push({ name: c.name, lit, litOutside, targetVal, samples });
    // Picture: pool in warm white, predicted outer pool outline in yellow, target cross.
    const pic = document.createElement("canvas"); pic.width = pic.height = N; const g2 = pic.getContext("2d");
    const img = g2.createImageData(N, N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const v = at(i, j), o = (j * N + i) * 4;
      img.data[o] = 20 + v * 0.9; img.data[o + 1] = 22 + v * 0.85; img.data[o + 2] = 30 + v * 0.7; img.data[o + 3] = 255; }
    g2.putImageData(img, 0, 0);
    const toPx = ([x, y]) => [(x / c.r + 1) / 2 * N, (y / c.r + 1) / 2 * N];
    g2.strokeStyle = "#ffe600"; g2.lineWidth = 1.5; g2.beginPath();
    c.outer.forEach((p, k) => { const [X, Y] = toPx(p); k ? g2.lineTo(X, Y) : g2.moveTo(X, Y); }); g2.closePath(); g2.stroke();
    const [TX, TY] = toPx(c.target); g2.strokeStyle = "#00d0ff"; g2.beginPath(); g2.moveTo(TX - 6, TY); g2.lineTo(TX + 6, TY); g2.moveTo(TX, TY - 6); g2.lineTo(TX, TY + 6); g2.stroke();
    g2.fillStyle = "#00d0ff"; g2.beginPath(); g2.arc(N / 2, N / 2, 4, 0, 7); g2.fill();
    g2.fillStyle = "#ddd"; g2.font = "14px sans-serif"; g2.fillText(c.name, 8, 18);
    out.images.push(pic.toDataURL());
  }
  return out;
};
</script></body></html>`;

const N = 360;
let res;
beforeAll(async () => {
  const browser = await launchGL();
  try {
    const page = await newPage(browser);
    await page.setContent(html);
    res = await page.evaluate(([f, c, n]) => window.run(f, c, n), [frag, payload, N]);
    const outPath = shotPath("spot-shader.png");
    if (outPath && res.images.length) {
      const strip = await browser.newPage();
      await strip.setViewportSize({ width: N * res.images.length, height: N });
      await strip.setContent(`<body style="margin:0;display:flex">${res.images.map(s => `<img src="${s}">`).join("")}</body>`);
      await strip.screenshot({ path: outPath });
    }
  } finally {
    await browser.close();
  }
});

describe("spot injection", () => {
  test("inject returns a shader", () => {
    expect(frag).toBeTruthy();
  });
  test("300 es injection", () => {
    expect(frag300).toContain("fragColor *= penumbraSpot(vUvs);");
  });
  test("GLSL compiles", () => {
    expect(res.errors).toEqual([]);
  });
});

describe.each(cases.map(c => c.name))("%s", name => {
  const result = () => res.results.find(r => r.name === name);
  test("shader pool stays within the predicted pool", () => {
    const r = result();
    expect(r.litOutside / Math.max(1, r.lit)).toBeLessThanOrEqual(0.01);
  });
  test("target is lit", () => {
    expect(result().targetVal).toBeGreaterThanOrEqual(100);
  });
  test("something is lit", () => {
    expect(result().lit).toBeGreaterThanOrEqual(50);
  });
  test("JS spotIntensity agrees with the shader", () => {
    const c = payload.find(p => p.name === name);
    let worst = 0;
    for (const [i, j, v] of result().samples) {
      const x = ((i + 0.5) / N * 2 - 1), y = ((j + 0.5) / N * 2 - 1);
      worst = Math.max(worst, Math.abs(spotIntensity(c.u, x, y) - v / 255));
    }
    expect(worst).toBeLessThanOrEqual(0.02);
  });
});
