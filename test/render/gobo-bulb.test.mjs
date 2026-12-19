// Gobo bulb blur (0.50.36): in an ES 3 light shader, a lamp's gobo is sharp under the lamp and blurred outwards
// (pnGoboBulb: a coarser mipmap read by widening the footprint), more with a bigger bulb. 0.53.0: [edge blur, core].
// Run: node test/render/gobo-bulb.test.mjs
import { createRequire } from "node:module";
import { injectGobo } from "../../scripts/projection.js";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? "playwright");
let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? "ok  " : "FAIL"} ${msg}`); if (!ok) fails++; };
const fs = injectGobo("#version 300 es\nprecision highp float;\nin vec2 vUvs;\nout vec4 fragColor;\nvoid main() { fragColor = vec4(1.0); }");
const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage();
const run = bulb => page.evaluate(([fs, bulb]) => {
  const N = 128, cv = document.createElement("canvas"); cv.width = cv.height = N;
  const gl = cv.getContext("webgl2", { preserveDrawingBuffer: true });
  if (!gl) return { error: "no webgl2" };
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return gl.getShaderParameter(o, gl.COMPILE_STATUS) ? [o, null] : [o, gl.getShaderInfoLog(o)]; };
  const [v] = sh(gl.VERTEX_SHADER, "#version 300 es\nin vec2 aPos; out vec2 vUvs; void main() { vUvs = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }");
  const [f, fe] = sh(gl.FRAGMENT_SHADER, fs);
  if (fe) return { error: fe };
  const p = gl.createProgram(); gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p); gl.useProgram(p);
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(p, "aPos"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  // A 64 × 64 checker of 8 px cells (black / white), mipmapped, repeating.
  const T = 64, px = new Uint8Array(T * T * 4);
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) { const w = ((x >> 3) + (y >> 3)) % 2 ? 255 : 0, i = (y * T + x) * 4; px[i] = px[i + 1] = px[i + 2] = w; px[i + 3] = 255; }
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, T, T, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  const U = n => gl.getUniformLocation(p, n);
  gl.uniform1i(U("pnGobo"), 0); gl.uniform1f(U("pnGoboOn"), 1); gl.uniform1f(U("pnGoboTile"), 1); gl.uniform1f(U("pnGoboHw"), 1);
  gl.uniform2fv(U("pnGoboFx"), [0, 1]); gl.uniform1f(U("pnGoboMode"), 0);
  // The light's square is one image across (128 px for a 64 px image: sharp, not minified).
  gl.uniform4fv(U("pnGoboA"), [1, 0, 0, 1]); gl.uniform2fv(U("pnGoboB"), [0, 0]);
  gl.uniform4fv(U("pnGoboFxA"), [0, 0.8, 0, 1]); gl.uniform4fv(U("pnGoboFxB"), [0, 1, 0, -1]); gl.uniform4fv(U("pnGoboFxC"), [0.5, 0.5, 1, 1]);
  gl.uniform3fv(U("pnGoboOmni"), [1, 0, 0.8]);
  gl.uniform2fv(U("pnGoboBulb"), bulb);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  const out = new Uint8Array(N * N * 4); gl.readPixels(0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, out);
  // Contrast (max − min) in a 16 × 16 patch round a point: sharp ≈ 255, blurred down to grey.
  const contrast = (cx, cy) => { let lo = 255, hi = 0; for (let y = cy - 8; y < cy + 8; y++) for (let x = cx - 8; x < cx + 8; x++) { const v = out[(y * N + x) * 4]; lo = Math.min(lo, v); hi = Math.max(hi, v); } return hi - lo; };
  return { centre: contrast(64, 64), mid: contrast(64 + 24, 64), edge: contrast(64 + 54, 64) };
}, [fs, bulb]);
const none = await run([0, 0]), small = await run([0.05, 0.3]), big = await run([0.25, 0.3]), core = await run([0.25, 0.9]);
await browser.close();
const J = JSON.stringify({ none, small, big, core });
check(!none.error && !small.error && !big.error, `ES 3 gobo shader with the bulb's blur compiles and runs ${none.error ?? small.error ?? ""}`);
check(none.centre > 200 && none.edge > 200, `no bulb: sharp everywhere (${J})`);
check(small.centre > 200 && big.centre > 200, `sharp under the lamp, whatever the bulb (${J})`);
check(core.mid > 200 && core.centre > 200, `a wide core keeps it sharp further out (${J})`);
check(big.edge < 0.6 * none.edge && big.edge < core.edge, `blurred towards the edge past the core (${J})`);
console.log(fails ? `${fails} FAILED` : "gobo bulb checks passed");
process.exit(fails ? 1 : 0);
