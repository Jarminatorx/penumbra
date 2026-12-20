// The injectors stacked as each kind of light stacks them, compiled and drawn in WebGL. With every patch switched
// off (uniforms at zero) a stack must draw what Foundry's own source draws.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { launchGL, newPage } from "./browser.mjs";

globalThis.PIXI ??= { Texture: { WHITE: null } };
globalThis.Hooks ??= { on() {}, once() {} };
const { injectSpot } = (await import("../../scripts/spot.js?expose=injectSpot")).__exposed;
const { projectUvs, injectGobo, projectSource } = await import("../../scripts/projection.js");
const { MASK_PATCH } = await import("../../scripts/core/soft-geometry.js");
const { patchSource } = await import("../../scripts/host/shader-patch.js");
const injectMask = src => patchSource(src, [MASK_PATCH]);

const SOURCES = {
  "GLSL 100, Foundry's illumination mix": "precision mediump float;\nuniform vec3 uBg; uniform vec3 uCol; uniform float uDepth;\nvarying vec2 vUvs;\nvec3 computedBackgroundColor;\nvoid main() {\n  computedBackgroundColor = uBg;\n  vec3 finalColor = uCol;\n  float depth = uDepth * vUvs.x;\n  gl_FragColor = vec4(mix(computedBackgroundColor, finalColor, depth), 1.0);\n}",
  "GLSL 100, a helper above main() reads vUvs": "precision mediump float;\nvarying vec2 vUvs;\nuniform float uDepth;\nvec2 where() { return vUvs; }\nvoid main(void) {\n  float dist = distance(vUvs, vec2(0.5)) * 2.0;\n  gl_FragColor = vec4(where(), dist * uDepth, 1.0);\n}",
  "GLSL 300 es": "#version 300 es\nprecision mediump float;\nuniform vec3 uCol;\nin vec2 vUvs;\nout vec4 fragColor;\nvoid main() { fragColor = vec4(vUvs, uCol.b, 1.0); }"
};

// Today's routes: a layer's default shader reaches Spot and Directional through _layers (their patch first, the mask
// after); an animation's shader reaches them through _configureShaders (gobo and mask first).
const STACKS = {
  "point light": s => injectMask(injectGobo(s)),
  "point light, Soft Shadows off": s => injectGobo(s),
  "spotlight, layer default": s => injectMask(injectSpot(projectSource(s))),
  "spotlight, animation": s => injectSpot(projectSource(injectMask(injectGobo(s)))),
  "spotlight, Soft Shadows off": s => injectSpot(projectSource(s)),
  "spotlight, animation, Soft Shadows off": s => injectSpot(projectSource(injectGobo(s))),
  "directional light, layer default": s => injectMask(projectSource(s)),
  "directional light, animation": s => projectSource(injectMask(injectGobo(s))),
  "directional light, Soft Shadows off": s => projectSource(s),
  "projection alone": s => projectUvs(s)
};

const N = 16;
function draw([fs, N]) {
  const es3 = fs.startsWith("#version 300 es");
  const cv = document.createElement("canvas"); cv.width = cv.height = N;
  const gl = cv.getContext(es3 ? "webgl2" : "webgl", { preserveDrawingBuffer: true });
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return gl.getShaderParameter(o, gl.COMPILE_STATUS) ? [o, null] : [o, gl.getShaderInfoLog(o)]; };
  const [v, ve] = sh(gl.VERTEX_SHADER, es3
    ? "#version 300 es\nin vec2 aPos; out vec2 vUvs; void main() { vUvs = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }"
    : "attribute vec2 aPos; varying vec2 vUvs; void main() { vUvs = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }");
  const [f, fe] = sh(gl.FRAGMENT_SHADER, fs);
  if (ve || fe) return { error: ve || fe };
  const p = gl.createProgram(); gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return { error: gl.getProgramInfoLog(p) };
  gl.useProgram(p);
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(p, "aPos"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.uniform3f(gl.getUniformLocation(p, "uBg"), 0.2, 0.3, 0.4);
  gl.uniform3f(gl.getUniformLocation(p, "uCol"), 0.9, 0.8, 0.7);
  gl.uniform1f(gl.getUniformLocation(p, "uDepth"), 0.5);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  const px = new Uint8Array(N * N * 4); gl.readPixels(0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, px);
  return { px: [...px] };
}

let browser, page;
beforeAll(async () => { browser = await launchGL(); page = await newPage(browser); });
afterAll(async () => { await browser?.close(); });

for (const [label, src] of Object.entries(SOURCES)) {
  describe(label, () => {
    let plain;
    beforeAll(async () => { plain = await page.evaluate(draw, [src, N]); });
    test("the source itself compiles and draws something", () => {
      expect(plain.error, "GLSL").toBeUndefined();
      expect(plain.px.some((v, i) => i % 4 < 3 && v > 0)).toBe(true);
    });
    for (const [stack, build] of Object.entries(STACKS)) {
      test(`${stack}: compiles, links, and draws the plain picture while every patch is off`, async () => {
        const frag = build(src);
        expect(frag).not.toBe(src);
        const got = await page.evaluate(draw, [frag, N]);
        expect(got.error, "GLSL").toBeUndefined();
        let worst = 0;
        for (let i = 0; i < plain.px.length; i++) worst = Math.max(worst, Math.abs(got.px[i] - plain.px[i]));
        expect(worst, "largest channel difference, of 255").toBeLessThanOrEqual(1);
      });
    }
  });
}
