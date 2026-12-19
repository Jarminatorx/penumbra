import { beforeAll, describe, expect, test } from "vitest";
import { projectUvs, projMap, poolFrame } from "../../scripts/projection.js";
import { launchGL, newPage } from "./browser.mjs";

// A stand-in for an animated Foundry light shader: a helper above main() reading vUvs.
const anim = `precision mediump float;
varying vec2 vUvs;
uniform float time;
vec2 where() { return vUvs; }
void main() {
  vec2 p = where();
  float dist = distance(vUvs, vec2(0.5)) * 2.0;
  gl_FragColor = vec4(p, dist * 0.5, 1.0);
}`;
const out = projectUvs(anim);

describe("the source rewrite", () => {
  test("every vUvs after its declaration reads pnUvs", () => {
    expect(out).not.toBe(anim);
    expect(out).toContain("vec2 pnUvs;");
    expect(out).toContain("return pnUvs;");
    expect(out).toContain("distance(pnUvs, vec2(0.5))");
  });
  test("pnUvs set from the real vUvs at the start of main()", () => {
    expect(out).toMatch(/void main\(\) \{\n  pnUvs = pnProjOn > 0\.5 \? vec2\(dot\(pnProjA\.xy, vUvs\), dot\(pnProjA\.zw, vUvs\)\) \+ pnProjB : vUvs;/);
  });
  test("projecting twice changes nothing", () => {
    expect(projectUvs(out)).toBe(out);
  });
  test("patches injected earlier (mask, cone) keep the real position: shadows don't move with the animation", () => {
    // Soft Shadows' mask (and the spot's cone) injected before this rewrite: their calls keep the real vUvs.
    const masked = projectUvs("precision mediump float;\nvarying vec2 vUvs;\nfloat penumbraVisibility(vec2 uv) { return uv.x; }\nfloat penumbraSpot(vec2 uv) { return uv.y; }\nvoid main() {\n  gl_FragColor = vec4(vUvs, 0.0, 1.0);\n  gl_FragColor *= penumbraVisibility(vUvs);\n  gl_FragColor *= penumbraSpot( vUvs );\n}");
    expect(masked).toContain("penumbraVisibility(vUvs)");
    expect(masked).toContain("penumbraSpot(vUvs)");
    expect(masked).toContain("gl_FragColor = vec4(pnUvs, 0.0, 1.0);");
  });
  test("a shader without vUvs is left alone", () => {
    expect(projectUvs("void main() { gl_FragColor = vec4(1.0); }")).toBe("void main() { gl_FragColor = vec4(1.0); }");
  });
  test("GLSL 3 (in vec2 vUvs) too", () => {
    const es3 = projectUvs("#version 300 es\nprecision mediump float;\nin vec2 vUvs;\nout vec4 c;\nvoid main() { c = vec4(vUvs, 0.0, 1.0); }");
    expect(es3).toContain("c = vec4(pnUvs, 0.0, 1.0);");
    expect(es3).toContain("in vec2 vUvs;");
  });
});

// The map: a light at (100, 200) of radius 500; a frame centred at (400, 300), turned 30°, half extents 120 × 80.
const L = { x: 100, y: 200, r: 500 };
const t = 30 * Math.PI / 180, F = { cx: 400, cy: 300, ux: Math.cos(t), uy: Math.sin(t), a: 120, b: 80 };
const M = projMap(L, F);
const uvOf = (wx, wy) => [(wx - (L.x - L.r)) / (2 * L.r), (wy - (L.y - L.r)) / (2 * L.r)];
const apply = ([u, v]) => [M.pnProjA[0] * u + M.pnProjA[1] * v + M.pnProjB[0], M.pnProjA[2] * u + M.pnProjA[3] * v + M.pnProjB[1]];
const near = (p, q) => {
  expect(Math.abs(p[0] - q[0])).toBeLessThan(1e-6);
  expect(Math.abs(p[1] - q[1])).toBeLessThan(1e-6);
};

describe("the affine map", () => {
  test("the frame's centre → (0.5, 0.5)", () => {
    near(apply(uvOf(F.cx, F.cy)), [0.5, 0.5]);
  });
  test("its end along the axis → (1, 0.5)", () => {
    near(apply(uvOf(F.cx + F.a * F.ux, F.cy + F.a * F.uy)), [1, 0.5]);
  });
  test("its side across → (0.5, 1)", () => {
    near(apply(uvOf(F.cx - F.b * F.uy, F.cy + F.b * F.ux)), [0.5, 1]);
  });
});

describe("the pool frame", () => {
  // An oval 300 × 200 centred at (1000, 0), the beam from (0, 0) along +x.
  const oval = []; for (let i = 0; i < 32; i++) { const a = 2 * Math.PI * i / 32; oval.push([1000 + 300 * Math.cos(a), 200 * Math.sin(a)]); }
  test("middle, beam direction, half length and width", () => {
    const P = poolFrame(oval, 0, 0, 900, 0);
    expect(Math.abs(P.cx - 1000)).toBeLessThan(1e-6);
    expect(Math.abs(P.cy)).toBeLessThan(1e-6);
    expect(P.ux).toBe(1);
    expect(P.uy).toBe(0);
    expect(Math.abs(P.a - 300)).toBeLessThan(1e-6);
    expect(Math.abs(P.b - 200)).toBeLessThan(1e-6);
  });
  test("straight down (no direction on the floor): any axis", () => {
    expect(poolFrame(oval, 5, 5, 5, 5).ux).toBe(1);
  });
});

// The projected shader rendered over the light's square in WebGL, pnUvs read back.
const N = 64;
let res;
beforeAll(async () => {
  const browser = await launchGL();
  try {
    const page = await newPage(browser);
    res = await page.evaluate(([fs, N, A, B]) => {
  const cv = document.createElement("canvas"); cv.width = cv.height = N;
  const gl = cv.getContext("webgl", { preserveDrawingBuffer: true });
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return gl.getShaderParameter(o, gl.COMPILE_STATUS) ? [o, null] : [o, gl.getShaderInfoLog(o)]; };
  const [v, ve] = sh(gl.VERTEX_SHADER, "attribute vec2 aPos; varying vec2 vUvs; void main() { vUvs = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }");
  const [f, fe] = sh(gl.FRAGMENT_SHADER, fs);
  if (ve || fe) return { error: ve || fe };
  const p = gl.createProgram(); gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p); gl.useProgram(p);
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(p, "aPos"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.uniform1f(gl.getUniformLocation(p, "pnProjOn"), 1);
  gl.uniform4fv(gl.getUniformLocation(p, "pnProjA"), A);
  gl.uniform2fv(gl.getUniformLocation(p, "pnProjB"), B);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  const px = new Uint8Array(N * N * 4); gl.readPixels(0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, px);
  return { px: [...px] };
}, [out, N, [...M.pnProjA], [...M.pnProjB]]);
  } finally {
    await browser.close();
  }
});

test("WebGL: the helper above main() reads the projected position", () => {
  expect(res.error, "GLSL").toBeUndefined();
  // readPixels row j is vUvs.y = (j + 0.5) / N (the vertex shader maps clip y up to vUvs.y up).
  let worst = 0, counted = 0;
  for (const [i, j] of [[8, 8], [32, 40], [50, 20], [60, 60], [51, 38], [48, 36], [53, 40]]) {
    const uv = [(i + 0.5) / N, (j + 0.5) / N], want = apply(uv), o = (j * N + i) * 4;
    if (want.every(w => w >= 0 && w <= 1)) counted++, worst = Math.max(worst, Math.abs(res.px[o] / 255 - want[0]), Math.abs(res.px[o + 1] / 255 - want[1]));
  }
  expect(counted, "texels inside the frame").toBeGreaterThanOrEqual(3);
  expect(worst).toBeLessThan(0.01);
});
