// Gobos (scripts/gobo.js, projection.js injectGobo): settings, built-in images (seamless), placement, and the
// injected shader in WebGL (tiled: repeats; single: dark outside the image; its call reads the real vUvs).
// Run: node test/gobo.test.mjs   (PLAYWRIGHT_PATH to override)
import { createRequire } from "node:module";
globalThis.canvas = { dimensions: { size: 100, sceneRect: { x: 0, y: 0, width: 2000, height: 1000 } } };
const { goboConfig, builtinPixels, directionalGoboFrame, zoomFrame } = await import("../scripts/gobo.js");
const { injectGobo, projectSource, projMap } = await import("../scripts/projection.js");
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? "playwright");
let fails = 0, passes = 0;
const check = (ok, msg) => { if (ok) passes++; else { fails++; console.log("FAIL", msg); } };
const doc = gobo => ({ flags: { penumbra: { gobo } } });

check(goboConfig(doc(undefined)) === null && goboConfig(doc({ image: "none" })) === null && goboConfig(doc({ image: "custom", path: "" })) === null, "no image, none, or custom without a path: no gobo");
check(goboConfig(doc({ image: "stained", strength: 0 })) === null, "strength 0: no gobo");
const c = goboConfig(doc({ image: "stained" }));
check(c.scale === 6 && c.strength === 1, "defaults: 6 squares, full strength");

for (const name of ["stained", "window", "leaves"]) {
  const N = 64, px = builtinPixels(name, N);
  let seam = 0, inner = 0;
  // Across the wrap (column N-1 → 0) the image changes no more than between neighbours inside it.
  for (let y = 0; y < N; y++) {
    const a = (y * N + N - 1) * 4, b = (y * N) * 4, m1 = (y * N + 30) * 4, m2 = (y * N + 31) * 4;
    seam += Math.abs(px[a] - px[b]); inner += Math.abs(px[m1] - px[m2]);
  }
  check(px.length === N * N * 4 && seam <= inner * 3 + N * 10, `${name}: seamless enough (wrap ${seam}, inside ${inner})`);
  check(builtinPixels(name, N).every((v, i) => v === px[i]), `${name}: the same on every client`);
}

const f = directionalGoboFrame(doc({ image: "stained", scale: 4 }), { toLight: 0, altitude: 30 });
check(f.cx === 1000 && f.cy === 500 && Math.abs(f.b - 200) < 1e-9 && Math.abs(f.a - 400) < 1e-9 && f.ux === 1, `directional frame: scene centre, 4 squares, ×2 along the light at 30° (${JSON.stringify(f)})`);
check(Math.abs(directionalGoboFrame(doc({ image: "stained", scale: 4 }), { toLight: 0, altitude: 5 }).a - 600) < 1e-9, "low light: stretch capped at ×3");

const cfg = goboConfig(doc({ image: "window", zoom: 2, tile: true, blur: 3, gain: "1.5" }));
check(cfg.zoom === 2 && cfg.tile === true && cfg.blur === 1 && cfg.gain === 1.5, `Scale (spot), Tile, Blur (clamped to 1), Brightness read (${JSON.stringify(cfg)})`);
const zf = zoomFrame(doc({ image: "window", zoom: 2 }), { cx: 0, cy: 0, ux: 1, uy: 0, a: 10, b: 5 });
check(zf.a === 20 && zf.b === 10, "spotlight Scale 2: the image's frame twice as big");
const dflt = goboConfig(doc({ image: "window" }));
check(dflt.zoom === 1 && dflt.tile === false && dflt.blur === 0 && dflt.gain === 1, "defaults: as before (fills the pool once, sharp, brightness 1)");

const frag = `precision mediump float;
varying vec2 vUvs;
void main() { gl_FragColor = vec4(1.0); }`;
const out = injectGobo(frag);
check(out.includes("gl_FragColor.rgb *= penumbraGobo(vUvs);") && injectGobo(out) === out, "injected at the end of main, once");
const both = projectSource("precision mediump float;\nvarying vec2 vUvs;\nvoid main() { gl_FragColor = vec4(vUvs, 0.0, 1.0); }");
check(both.includes("penumbraGobo(vUvs)") && both.includes("vec4(pnUvs, 0.0, 1.0)"), "with a projected animation: the gobo still reads the real position");

// WebGL: a 2×2 checker gobo (red / blue), placed by a map from the light's square.
const L = { x: 0, y: 0, r: 100 };
const frame = { cx: 0, cy: 0, ux: 1, uy: 0, a: 25, b: 25 };   // one copy 50 px wide, centred on the light
const M = projMap(L, frame);
const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage();
const run = (tile, fx = [0, 1]) => page.evaluate(([fs, A, B, tile, fx]) => {
  const N = 64, cv = document.createElement("canvas"); cv.width = cv.height = N;
  const gl = cv.getContext("webgl", { preserveDrawingBuffer: true });
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return gl.getShaderParameter(o, gl.COMPILE_STATUS) ? [o, null] : [o, gl.getShaderInfoLog(o)]; };
  const [v, ve] = sh(gl.VERTEX_SHADER, "attribute vec2 aPos; varying vec2 vUvs; void main() { vUvs = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }");
  const [f, fe] = sh(gl.FRAGMENT_SHADER, fs);
  if (ve || fe) return { error: ve || fe };
  const p = gl.createProgram(); gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p); gl.useProgram(p);
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(p, "aPos"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255, 0, 0, 255, 255, 255, 0, 0, 255]));
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  gl.uniform1i(gl.getUniformLocation(p, "pnGobo"), 0);
  gl.uniform1f(gl.getUniformLocation(p, "pnGoboOn"), 1);
  gl.uniform1f(gl.getUniformLocation(p, "pnGoboTile"), tile);
  gl.uniform4fv(gl.getUniformLocation(p, "pnGoboA"), A);
  gl.uniform2fv(gl.getUniformLocation(p, "pnGoboB"), B);
  gl.uniform2fv(gl.getUniformLocation(p, "pnGoboFx"), fx);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  const px = new Uint8Array(N * N * 4); gl.readPixels(0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, px);
  return { px: [...px] };
}, [out, [...M.pnProjA], [...M.pnProjB], tile, fx]);
// Light square: 200 px over 64 texels. World (wx, wy) → texel.
const at = (res, wx, wy) => { const i = Math.floor((wx + 100) / 200 * 64), j = Math.floor((wy + 100) / 200 * 64), o = (j * 64 + i) * 4; return [res.px[o], res.px[o + 1], res.px[o + 2]]; };
const tiled = await run(1), single = await run(0), dimmer = await run(1, [0, 0.5]), blurred = await run(1, [5, 1]);
await browser.close();
if (tiled.error || single.error) check(false, `GLSL: ${tiled.error || single.error}`);
else {
  const isRed = p => p[0] > 200 && p[2] < 50, isBlue = p => p[2] > 200 && p[0] < 50, isDark = p => p.every(v => v < 20);
  check(isRed(at(tiled, -12, -12)) && isBlue(at(tiled, 12, -12)), `inside the copy: the image (${at(tiled, -12, -12)} / ${at(tiled, 12, -12)})`);
  check(isRed(at(tiled, -62, -12)) && isRed(at(tiled, 38, 38)), `tiled: it repeats every 50 px (${at(tiled, -62, -12)}, ${at(tiled, 38, 38)})`);
  check(isRed(at(single, -12, -12)) && isDark(at(single, -62, -12)) && isDark(at(single, 60, 60)), `single (spotlight): dark outside the image (${at(single, -62, -12)})`);
  const d = at(dimmer, -12, -12), bl = at(blurred, -12, -12);
  check(Math.abs(d[0] - 128) < 8 && d[2] < 20, `Brightness 0.5: half the light through the image (${d})`);
  check(bl[0] > 90 && bl[0] < 170 && bl[2] > 90 && bl[2] < 170, `Blur: a blurrier level of the image (red and blue mixed: ${bl})`);
}
console.log(fails ? `gobo: ${fails} FAILED` : `gobo: ${passes} passed`);
process.exit(fails ? 1 : 0);
