// Projected animations (scripts/projection.js): the source rewrite, the affine
// map, the pool frame, and the rewritten shader compiled and rendered in WebGL
// (a helper function above main() reading vUvs gets the projected position).
// Run: node test/render/projection.test.mjs   (PLAYWRIGHT_PATH to override)
import { createRequire } from "node:module";
import { projectUvs, projMap, poolFrame } from "../../scripts/projection.js";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? "playwright");
let fails = 0, passes = 0;
const check = (ok, msg) => { if (ok) passes++; else { fails++; console.log("FAIL", msg); } };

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
check(out !== anim && out.includes("vec2 pnUvs;") && out.includes("return pnUvs;") && out.includes("distance(pnUvs, vec2(0.5))"), "every vUvs after its declaration reads pnUvs");
check(/void main\(\) \{\n  pnUvs = pnProjOn > 0\.5 \? vec2\(dot\(pnProjA\.xy, vUvs\), dot\(pnProjA\.zw, vUvs\)\) \+ pnProjB : vUvs;/.test(out), "pnUvs set from the real vUvs at the start of main()");
check(projectUvs(out) === out, "projecting twice changes nothing");
{
  // Soft Shadows' mask (and the spot's cone) injected before this rewrite: their calls keep the real vUvs.
  const masked = projectUvs("precision mediump float;\nvarying vec2 vUvs;\nfloat penumbraVisibility(vec2 uv) { return uv.x; }\nfloat penumbraSpot(vec2 uv) { return uv.y; }\nvoid main() {\n  gl_FragColor = vec4(vUvs, 0.0, 1.0);\n  gl_FragColor *= penumbraVisibility(vUvs);\n  gl_FragColor *= penumbraSpot( vUvs );\n}");
  check(masked.includes("penumbraVisibility(vUvs)") && masked.includes("penumbraSpot(vUvs)") && masked.includes("gl_FragColor = vec4(pnUvs, 0.0, 1.0);"),
    "patches injected earlier (mask, cone) keep the real position: shadows don't move with the animation");
}
check(projectUvs("void main() { gl_FragColor = vec4(1.0); }") === "void main() { gl_FragColor = vec4(1.0); }", "a shader without vUvs is left alone");
const es3 = projectUvs("#version 300 es\nprecision mediump float;\nin vec2 vUvs;\nout vec4 c;\nvoid main() { c = vec4(vUvs, 0.0, 1.0); }");
check(es3.includes("c = vec4(pnUvs, 0.0, 1.0);") && es3.includes("in vec2 vUvs;"), "GLSL 3 (in vec2 vUvs) too");

// The map: a light at (100, 200) of radius 500; a frame centred at (400, 300), turned 30°, half extents 120 × 80.
const L = { x: 100, y: 200, r: 500 };
const t = 30 * Math.PI / 180, F = { cx: 400, cy: 300, ux: Math.cos(t), uy: Math.sin(t), a: 120, b: 80 };
const M = projMap(L, F);
const uvOf = (wx, wy) => [(wx - (L.x - L.r)) / (2 * L.r), (wy - (L.y - L.r)) / (2 * L.r)];
const apply = ([u, v]) => [M.pnProjA[0] * u + M.pnProjA[1] * v + M.pnProjB[0], M.pnProjA[2] * u + M.pnProjA[3] * v + M.pnProjB[1]];
const near = (p, q) => Math.abs(p[0] - q[0]) < 1e-6 && Math.abs(p[1] - q[1]) < 1e-6;
check(near(apply(uvOf(F.cx, F.cy)), [0.5, 0.5]), "the frame's centre → (0.5, 0.5)");
check(near(apply(uvOf(F.cx + F.a * F.ux, F.cy + F.a * F.uy)), [1, 0.5]), "its end along the axis → (1, 0.5)");
check(near(apply(uvOf(F.cx - F.b * F.uy, F.cy + F.b * F.ux)), [0.5, 1]), "its side across → (0.5, 1)");

// The pool frame: an oval 300 × 200 centred at (1000, 0), the beam from (0, 0) along +x.
const oval = []; for (let i = 0; i < 32; i++) { const a = 2 * Math.PI * i / 32; oval.push([1000 + 300 * Math.cos(a), 200 * Math.sin(a)]); }
const P = poolFrame(oval, 0, 0, 900, 0);
check(Math.abs(P.cx - 1000) < 1e-6 && Math.abs(P.cy) < 1e-6 && P.ux === 1 && P.uy === 0 && Math.abs(P.a - 300) < 1e-6 && Math.abs(P.b - 200) < 1e-6, `pool frame: middle, beam direction, half length and width (${JSON.stringify(P)})`);
check(poolFrame(oval, 5, 5, 5, 5).ux === 1, "straight down (no direction on the floor): any axis");

// WebGL: render the projected shader over the light's square, read pnUvs back.
const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage();
const N = 64;
const res = await page.evaluate(([fs, N, A, B]) => {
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
await browser.close();
if (res.error) check(false, `GLSL: ${res.error}`);
else {
  // readPixels row j is vUvs.y = (j + 0.5) / N (the vertex shader maps clip y up to vUvs.y up).
  let worst = 0, counted = 0;
  for (const [i, j] of [[8, 8], [32, 40], [50, 20], [60, 60], [51, 38], [48, 36], [53, 40]]) {
    const uv = [(i + 0.5) / N, (j + 0.5) / N], want = apply(uv), o = (j * N + i) * 4;
    if (want.every(w => w >= 0 && w <= 1)) counted++, worst = Math.max(worst, Math.abs(res.px[o] / 255 - want[0]), Math.abs(res.px[o + 1] / 255 - want[1]));
  }
  check(counted >= 3 && worst < 0.01, `WebGL: the helper above main() reads the projected position (${counted} texels, worst ${worst.toFixed(4)})`);
}

console.log(fails ? `projection: ${fails} FAILED` : `projection: ${passes} passed`);
process.exit(fails ? 1 : 0);
