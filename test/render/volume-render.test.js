// Renders the Volumetrics shader in headless Chromium (WebGL, raw — no PIXI) over a dark mock floor: a point light with
// a wall cutting its shape, a spotlight, a directional light through two openings. Checks the shader compiles and that
// each element draws something. With PENUMBRA_SHOTS set, writes a PNG to look at. (From penumbra-volumes 0.5.0.)
import { beforeAll, expect, test } from "vitest";
import { VERTEX, FRAGMENT, defaultUniforms } from "../../scripts/effects/volumes/shader.js";
import { volumeFrame, normalizeVolume, falloffDistance, FALLOFF, beamNorm, tintRGB, fanApex } from "../../scripts/core/volume-geometry.js";
import { chromium, newPage, shotPath, writeDataUrl } from "./browser.mjs";

const time = Number(process.env.VOLUME_TIME ?? 7.3);

// Scene: 3 panels of 600 x 600 (grid 100 px), then a row of the six falloff curves.
const W = 1800, H = 900, G = 100;

// Point light at (300, 300) r 280, a wall from (380, 120) to (380, 330) shadows its east side.
function pointShape() {
  const pts = [];
  for (let i = 0; i < 64; i++) {
    const a = (i / 64) * Math.PI * 2;
    let r = 280;
    const c = Math.cos(a), s = Math.sin(a);
    if (c > 0) {
      const tw = 80 / c, y = 300 + s * tw;
      if (y >= 120 && y <= 330 && tw < r) r = tw;
    }
    pts.push(300 + c * r, 300 + s * r);
  }
  return pts;
}
// Spot: light low in the panel's corner at 300 px up, aimed at the middle; cone 50° + 8° penumbra.
// VARIANT=mist: the spotlight low and throwing far, mist only. VARIANT=motes / mistscale: other bottom rows.
const VARIANT = process.env.VARIANT ?? "";
// VARIANT=beam: a narrow beam from high up (30 ft), default volumetrics: the beam's core.
const SPOT = VARIANT === "beam"
  ? { x: 720, y: 560, h: 600, tx: 950, ty: 260, inner: 9 * Math.PI / 180, outer: 13 * Math.PI / 180 }
  : VARIANT === "mist"
  ? { x: 1140, y: 560, h: 330, tx: 830, ty: 230, inner: 12 * Math.PI / 180, outer: 18 * Math.PI / 180 }
  : { x: 1130, y: 560, h: 300, tx: 880, ty: 300, inner: 25 * Math.PI / 180, outer: 33 * Math.PI / 180 };
function spotBeam() {
  const dx = SPOT.tx - SPOT.x, dy = SPOT.ty - SPOT.y, len = Math.hypot(dx, dy, SPOT.h);
  return { h: SPOT.h, axis: [dx / len, dy / len, -SPOT.h / len], inner: SPOT.inner, outer: SPOT.outer, dropoff: 0, dist: len };
}
function poolShape() {
  const { axis: a } = spotBeam();
  let u = [a[1], -a[0], 0]; const ul = Math.hypot(u[0], u[1]); u = u.map(v => v / ul);
  const w = [a[1] * u[2] - a[2] * u[1], a[2] * u[0] - a[0] * u[2], a[0] * u[1] - a[1] * u[0]];
  const c = Math.cos(SPOT.outer), sn = Math.sin(SPOT.outer), pts = [];
  for (let i = 0; i < 64; i++) {
    const p = 2 * Math.PI * i / 64;
    const d = [0, 1, 2].map(k => c * a[k] + sn * (Math.cos(p) * u[k] + Math.sin(p) * w[k]));
    const t = SPOT.h / -d[2];
    pts.push(Math.min(1200, Math.max(600, SPOT.x + d[0] * t)), Math.min(600, Math.max(0, SPOT.y + d[1] * t)));
  }
  return pts;
}
// Directional, travelling south-east (rotation -45): lit everywhere in its panel except
// behind a wall with two gaps → a polygon with two shafts below the wall.
function dirShape() {
  const k = 420;
  return [
    1200, 0, 1800, 0, 1800, 180,
    1640, 180, 1640 + k, 180 + k, 1560 + k, 180 + k, 1560, 180,
    1440, 180, 1440 + k, 180 + k, 1380 + k, 180 + k, 1380, 180,
    1200, 180
  ];
}

const lights = [
  { frame: volumeFrame("point", { x: 300, y: 300, radius: 280, shape: pointShape() }), color: [1, 0.72, 0.4], seed: 0.13 },
  { frame: volumeFrame("spot", { x: SPOT.x, y: SPOT.y, target: { x: SPOT.tx, y: SPOT.ty }, shape: poolShape(), beam: spotBeam() }), color: [1, 0.97, 0.9], seed: 0.57,
    vol: VARIANT === "beam" ? JSON.parse(process.env.BEAM_VOL ?? "{}") : VARIANT === "mist"
      ? { rays: { brightness: 0 }, motes: { brightness: 0 }, mist: { brightness: 1.65, scale: 0.25, drift: 0.3, density: Number(process.env.MIST_DENSITY ?? 0.5) } }
      : { rays: { brightness: 1.9, scale: Number(process.env.RAY_SCALE ?? 0.25), density: Number(process.env.RAY_DENSITY ?? 0.5), drift: 0.3 }, motes: { brightness: 0.7, density: 0.45, scale: 0.25, drift: 0.3 }, mist: { brightness: 1.65, scale: 0.25, drift: 0.3 } } },
  { frame: volumeFrame("directional", { rotation: -45, sceneRect: [1200, 0, 600, 600], shape: dirShape(), icon: [1500, 300] }), color: [1, 0.95, 0.8], seed: 0.91,
    vol: { fan: Number(process.env.FAN ?? 2), rays: { brightness: 1.5, density: Number(process.env.DIR_DENSITY ?? 0.5), scale: Number(process.env.DIR_SCALE ?? 1) },
      motes: { tint: process.env.MOTE_TINT ?? null }, mist: { tint: process.env.MIST_TINT ?? null } } }
];
const MOTES = [[0.25, 1], [1, 1], [2, 1], [4, 1], [2, 0.2], [2, 3]];   // [scale, density]
const ring = (x, y) => Array.from({ length: 48 }, (_, k) => [x + 140 * Math.cos(k / 48 * 2 * Math.PI), y + 140 * Math.sin(k / 48 * 2 * Math.PI)]).flat();
if (VARIANT === "motes") MOTES.forEach(([scale, density], i) => {
  const x = 150 + i * 300, y = 750;
  lights.push({ frame: volumeFrame("point", { x, y, radius: 140, shape: ring(x, y) }), color: [1, 0.9, 0.7], seed: 0.3 + i * 0.07,
    vol: { falloff: "constant", sourceGlow: 0, rays: { brightness: 0 }, mist: { brightness: 0 }, motes: { brightness: 2, scale, density } }, label: `scale ${scale}, density ${density}` });
});
else if (VARIANT === "mistscale") [0.05, 0.2, 0.5, 1, 1.5, 2].forEach((scale, i) => {
  const x = 150 + i * 300, y = 750;
  lights.push({ frame: volumeFrame("point", { x, y, radius: 140, shape: ring(x, y) }), color: [0.8, 0.9, 1], seed: 0.3,
    vol: { falloff: "constant", sourceGlow: 0, rays: { brightness: 0 }, motes: { brightness: 0 }, mist: { brightness: 2.5, scale } }, label: `mist scale ${scale}` });
});
else Object.keys(FALLOFF).forEach((mode, i) => {
  const x = 150 + i * 300, y = 750;
  lights.push({ frame: volumeFrame("point", { x, y, radius: 140, shape: ring(x, y) }), color: [1, 0.85, 0.6], seed: 0.3 + i * 0.07, vol: { falloff: mode }, label: mode });
});
const tv = hex => (hex ? [...tintRGB(hex), 1] : [1, 1, 1, 0]);
for (const l of lights) {
  if (!l.frame) throw new Error("no frame");
  const v = normalizeVolume({ enabled: true, ...(l.vol ?? {}) });
  const el = k => [v[k].brightness, v[k].density, v[k].scale, v[k].drift];
  const bm = l.frame.beam;
  l.u = { uBeamOn: bm ? 1 : 0, uBeamAxis: bm?.axis ?? [0, 0, -1], uBeamH: bm?.h ?? 1, uBeamCos: bm ? [Math.cos(bm.inner), Math.cos(bm.outer)] : [0.95, 0.9], uBeamDrop: bm?.dropoff ?? 0, uFalloff: FALLOFF[v.falloff], uDistance: falloffDistance(v, l.frame, G / 5), uRays: el("rays"), uMotes: el("motes"), uMist: el("mist"),
    uBeamNorm: bm ? beamNorm(bm) : 1, uBlur: l.frame.lightType === 2 ? 0 : v.sourceBlur * G, uGlow: l.frame.lightType === 2 ? 0 : v.sourceGlow,
    uTintR: tv(v.rays.tint), uTintM: tv(v.motes.tint), uTintF: tv(v.mist.tint),
    uFanDist: fanApex(l.frame, v.fan).dist, uFanApex: fanApex(l.frame, v.fan).apex };
}

let result;
beforeAll(async () => {
  const browser = await chromium.launch();
  try {
    const page = await newPage(browser, { viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    await page.setContent(`<canvas id="c" width="${W}" height="${H}" style="display:block"></canvas>`);
    result = await page.evaluate(({ VERTEX, FRAGMENT, lights, W, H, G, time, uniforms }) => {
      const cv = document.getElementById("c");
      // Mock floor: dark flagstones, the light pools drawn faintly (Foundry would light them).
      const c2 = document.createElement("canvas"); c2.width = W; c2.height = H;
      const x2 = c2.getContext("2d");
      x2.fillStyle = "#14161b"; x2.fillRect(0, 0, W, H);
      for (let x = 0; x < W; x += G) for (let y = 0; y < H; y += G) {
        x2.fillStyle = (x / G + y / G) % 2 ? "#191c22" : "#16181e"; x2.fillRect(x + 2, y + 2, G - 4, G - 4);
      }
      for (const l of lights) {
        const m = l.frame.mask;
        x2.beginPath(); x2.moveTo(m[0], m[1]); for (let i = 2; i < m.length; i += 2) x2.lineTo(m[i], m[i + 1]); x2.closePath();
        const [r, g, b] = l.color.map(v => Math.round(v * 255));
        x2.fillStyle = `rgba(${r},${g},${b},0.10)`; x2.fill();
      }
      x2.strokeStyle = "#8a8f99"; x2.lineWidth = 6;
      x2.beginPath(); x2.moveTo(380, 120); x2.lineTo(380, 330);
      x2.moveTo(1200, 180); x2.lineTo(1380, 180); x2.moveTo(1440, 180); x2.lineTo(1560, 180); x2.moveTo(1640, 180); x2.lineTo(1800, 180); x2.stroke();
      x2.fillStyle = "#555"; x2.fillRect(598, 0, 4, 600); x2.fillRect(1198, 0, 4, 600); x2.fillRect(0, 598, W, 4);
      x2.font = "18px sans-serif"; x2.fillStyle = "#c8ccd4";
      for (const l of lights) if (l.label) x2.fillText(l.label, l.frame.origin[0] - 140, 625);

      const gl = cv.getContext("webgl", { stencil: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
      const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
      const prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERTEX)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAGMENT));
      gl.linkProgram(prog);
      gl.vertexAttrib1f(gl.getAttribLocation(prog, "aDepthValue"), 1);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));

      const fprog = gl.createProgram();
      gl.attachShader(fprog, sh(gl.VERTEX_SHADER, "attribute vec2 p; varying vec2 uv; void main(){ uv = p; gl_Position = vec4(p.x*2.0-1.0, 1.0-p.y*2.0, 0.0, 1.0); }"));
      gl.attachShader(fprog, sh(gl.FRAGMENT_SHADER, "precision mediump float; varying vec2 uv; uniform sampler2D t; void main(){ gl_FragColor = texture2D(t, uv); }"));
      gl.linkProgram(fprog);
      const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c2);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const buf = gl.createBuffer();
      const draw = (program, attr, data, mode = gl.TRIANGLES) => {
        gl.useProgram(program);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STREAM_DRAW);
        const loc = gl.getAttribLocation(program, attr); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
        gl.drawArrays(mode, 0, data.length / 2);
      };
      gl.viewport(0, 0, W, H);
      gl.disable(gl.BLEND);
      draw(fprog, "p", [0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]);

      const proj = new Float32Array([2 / W, 0, 0, 0, -2 / H, 0, -1, 1, 1]);
      const ident = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
      const u = n => gl.getUniformLocation(prog, n);
      const counts = [];
      for (const l of lights) {
        const f = l.frame;
        gl.enable(gl.STENCIL_TEST); gl.clear(gl.STENCIL_BUFFER_BIT);
        gl.colorMask(false, false, false, false);
        gl.stencilFunc(gl.ALWAYS, 0, 0xff); gl.stencilOp(gl.KEEP, gl.KEEP, gl.INVERT);
        gl.useProgram(prog);
        gl.uniformMatrix3fv(u("projectionMatrix"), false, proj); gl.uniformMatrix3fv(u("translationMatrix"), false, ident);
        const m = f.mask, fan = [];
        for (let i = 2; i + 3 < m.length; i += 2) fan.push(m[0], m[1], m[i], m[i + 1], m[i + 2], m[i + 3]);
        draw(prog, "aVertexPosition", fan);
        gl.colorMask(true, true, true, true);
        gl.stencilFunc(gl.NOTEQUAL, 0, 0xff); gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
        const set = { ...uniforms, uLightType: f.lightType, uOrigin: f.origin, uAxis: f.axis, uLength: f.length, uSpread: f.spread || 0.3,
          uColor: l.color, uTime: time, uGrid: G, uSeed: l.seed, uAlpha: 1, ...l.u };
        for (const [k, v] of Object.entries(set)) {
          const loc = u(k); if (!loc) continue;
          const a = Array.isArray(v) || v?.length ? Array.from(v) : [v];
          if (a.length === 1) gl.uniform1f(loc, a[0]); else if (a.length === 2) gl.uniform2fv(loc, a); else if (a.length === 3) gl.uniform3fv(loc, a); else if (a.length === 4) gl.uniform4fv(loc, a);
        }
        const [x, y, w, h] = f.rect;
        draw(prog, "aVertexPosition", [x, y, x + w, y, x, y + h, x, y + h, x + w, y, x + w, y + h]);
        gl.disable(gl.STENCIL_TEST); gl.disable(gl.BLEND);
      }
      const px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
      for (let p = 0; p < 3; p++) {
        let sum = 0, max = 0, n = 0;
        for (let y = 300; y < H; y += 2) for (let x = p * 600; x < p * 600 + 600; x += 2) {
          const i = (y * W + x) * 4, v = (px[i] + px[i + 1] + px[i + 2]) / 3; sum += v; max = Math.max(max, v); n++;
        }
        counts.push({ mean: +(sum / n).toFixed(1), max });
      }
      return { counts, png: cv.toDataURL("image/png") };
    }, { VERTEX, FRAGMENT, lights, W, H, G, time, uniforms: { ...defaultUniforms(), uOctaves: 3, uPx: 1 } });
    const out = shotPath("penumbra-volume-render.png");
    if (out) writeDataUrl(out, result.png);
  } finally {
    await browser.close();
  }
});

// The floor alone averages ~23; each panel must add light but not wash out.
test.each(["point", "spot", "directional"])("%s panel adds light without washing out", (name) => {
  const { mean, max } = result.counts[["point", "spot", "directional"].indexOf(name)];
  expect(mean).toBeGreaterThan(26);
  expect(max).toBeGreaterThan(90);
  expect(mean).toBeLessThan(140);
});
