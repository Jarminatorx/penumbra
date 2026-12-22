import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildBuffers, buildHullBuffers, FILL_FRAG, FILL_VERT, MASK_PATCH, MAX_CONTAINING, WEDGE_FRAG, WEDGE_VERT, WEDGE_VERT_HULL } from "../../scripts/core/soft-shadows/mask-meshes.js";
import { maskVisibility } from "../../scripts/core/soft-shadows/geometry.js";
import { buildWallGraph, locateLight } from "../../scripts/core/soft-shadows/wall-graph.js";
import { patchSource, registerPatch } from "../../scripts/host/render/shader-patch.js";
registerPatch({ ...MASK_PATCH, uniforms: () => ({}) });
const injectMask = src => patchSource(src, ["mask"]);
import { scenes } from "../soft-scenes.mjs";
import { launchGL, newPage, shotPath, writeDataUrl } from "./browser.mjs";

const require = createRequire(import.meta.url);
const earcut = require(process.env.EARCUT_PATH ?? "earcut");

const N = 256;   // mask texels per side

// Debugging: WHERE=1 lists mismatching texels; ERRMAP=<scene name prefix> prints an ASCII map of them.
const jobsOf = () => {
  const jobs = [];
  for (const scene of scenes()) {
    const graph = buildWallGraph(scene.walls);
    const buffers = buildBuffers(graph, earcut);
    for (const light of scene.lights) {
      const loc = locateLight(graph, light.x, light.y);
      // Far (directional) lights: the mask covers the view, coverage from wall hulls.
      const v = scene.view;
      const rect = light.far ? [v.x0, v.y0, v.x1 - v.x0, v.y1 - v.y0]
        : [light.x - light.range, light.y - light.range, 2 * light.range, 2 * light.range];
      const wedge = light.far ? buildHullBuffers(graph, light, rect) : buffers.wedge;
      const ref = new Float32Array(N * N);
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        ref[j * N + i] = maskVisibility({ graph, loc }, light, rect[0] + (i + 0.5) / N * rect[2], rect[1] + (j + 0.5) / N * rect[3]);
      }
      const skip = new Array(MAX_CONTAINING).fill(-1);
      loc.containing.slice(0, MAX_CONTAINING).forEach((id, k) => { skip[k] = id; });
      jobs.push({
        name: `${scene.name} R=${light.r}`, light, rect, ref: [...ref],
        cFace: loc.face, skip, walls: scene.walls,
        far: !!light.far,
        wedge: { aSegment: [...wedge.aSegment], aInfo: [...wedge.aInfo], aFaces: [...wedge.aFaces], aBounds: [...wedge.aBounds], aPos: wedge.aPos ? [...wedge.aPos] : null, index: [...wedge.index] },
        fill: { aPos: [...buffers.fill.aPos], aFace: [...buffers.fill.aFace], index: [...buffers.fill.index] }
      });
      // Finite shadows (a light with a height) at Quality 1's strip cap: still = the CPU reference (24 strips).
      if (light.z != null) jobs.push({ ...jobs.at(-1), name: `${jobs.at(-1).name} [8 strips]`, maxSteps: 8 });
    }
  }
  return jobs;
};

const jobNames = [];
for (const scene of scenes()) for (const light of scene.lights) {
  jobNames.push(`${scene.name} R=${light.r}`);
  if (light.z != null) jobNames.push(`${scene.name} R=${light.r} [8 strips]`);
}

let jobs, results, browser;
beforeAll(async () => {
  jobs = jobsOf();
  browser = await launchGL();
  try {
    const page = await newPage(browser);
    await page.setContent("<html><body></body></html>");
    results = await page.evaluate(([jobs, N, src]) => {
  const cv = document.createElement("canvas"); cv.width = cv.height = N;
  const gl = cv.getContext("webgl2", { preserveDrawingBuffer: true, premultipliedAlpha: false, alpha: true, antialias: false });
  const errors = [];
  const compile = (vs, fs) => {
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o);
      if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) errors.push(gl.getShaderInfoLog(o)); return o; };
    const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) errors.push(gl.getProgramInfoLog(p));
    return p;
  };
  const wedgeP = compile(src.wv, src.wf), hullP = compile(src.wvh, src.wf), fillP = compile(src.fv, src.ff);
  if (errors.length) return { errors };
  // PIXI's render-texture projection: texel (0, 0) top-left, y down, clip y = 2y/h - 1.
  const proj = new Float32Array([2 / N, 0, 0, 0, 2 / N, 0, -1, -1, 1]);
  const attr = (p, name, data, size) => {
    const loc = gl.getAttribLocation(p, name); if (loc < 0) return;
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
  };
  const disableAll = () => { for (let i = 0; i < 8; i++) gl.disableVertexAttribArray(i); };
  const common = (p, job) => {
    gl.useProgram(p);
    gl.uniformMatrix3fv(gl.getUniformLocation(p, "projectionMatrix"), false, proj);
    gl.uniform4fv(gl.getUniformLocation(p, "uRect"), job.rect);
    gl.uniform2f(gl.getUniformLocation(p, "uSize"), N, N);
  };
  const out = [];
  gl.viewport(0, 0, N, N);
  for (const job of jobs) {
    // Clear: dark if the light sits in a closed room, else clear.
    gl.disable(gl.BLEND);
    gl.clearColor(job.cFace ? 1 : 0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    const drawFill = only => {
      disableAll(); common(fillP, job);
      gl.uniform1fv(gl.getUniformLocation(fillP, "uSkip"), job.skip);
      gl.uniform1f(gl.getUniformLocation(fillP, "uOnly"), only);
      attr(fillP, "aPos", job.fill.aPos, 2); attr(fillP, "aFace", job.fill.aFace, 1);
      const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(job.fill.index), gl.STATIC_DRAW);
      gl.drawElements(gl.TRIANGLES, job.fill.index.length, gl.UNSIGNED_SHORT, 0);
    };
    if (job.fill.index.length) {
      if (job.cFace) { gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA); drawFill(job.cFace); }   // PIXI ERASE
      gl.blendFunc(gl.ONE, gl.ONE); drawFill(-1);                                              // PIXI ADD
    }
    gl.blendFunc(gl.ONE, gl.ONE);
    const wp = job.far ? hullP : wedgeP;
    disableAll(); common(wp, job);
    gl.uniform4f(gl.getUniformLocation(wp, "uLight"), job.light.x, job.light.y, job.light.r, job.light.range);
    gl.uniform1f(gl.getUniformLocation(wp, "uCFace"), job.cFace);
    gl.uniform3fv(gl.getUniformLocation(wp, "uFar"), job.light.dir ?? [0, 0, 0]);
    gl.uniform1f(gl.getUniformLocation(wp, "uLightZ"), job.light.z ?? 1e30);
    gl.uniform1f(gl.getUniformLocation(wp, "uFloor"), job.light.floor ?? 0);
    gl.uniform1f(gl.getUniformLocation(wp, "uMaxSteps"), job.maxSteps ?? 24);
    attr(wp, "aSegment", job.wedge.aSegment, 4); attr(wp, "aInfo", job.wedge.aInfo, 4); attr(wp, "aFaces", job.wedge.aFaces, 2); attr(wp, "aBounds", job.wedge.aBounds, 4);
    if (job.far) attr(wp, "aPos", job.wedge.aPos, 2);
    const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(job.wedge.index), gl.STATIC_DRAW);
    gl.drawElements(gl.TRIANGLES, job.wedge.index.length, gl.UNSIGNED_SHORT, 0);
    const px = new Uint8Array(N * N * 4); gl.readPixels(0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, px);
    // Row 0 of readPixels is clip y = -1 = texel row 0 = top of the rect.
    const vis = new Array(N * N);
    for (let k = 0; k < N * N; k++) {
      const r = px[k * 4] / 255, g = px[k * 4 + 1] / 255;
      vis[k] = (1 - r) * (1 - Math.min(1, Math.max(0, 2 * g - 1)));
    }
    out.push(vis);
  }
  return { errors, out };
}, [jobs.map(j => ({ ...j, ref: undefined, walls: undefined })), N, { wv: WEDGE_VERT, wvh: WEDGE_VERT_HULL, wf: WEDGE_FRAG, fv: FILL_VERT, ff: FILL_FRAG }]);

    const outPath = shotPath("soft-shader.png");
    if (outPath && !results.errors.length) {
      const panels = jobs.map((job, k) => ({ name: job.name, vis: results.out[k], walls: job.walls, rect: job.rect, light: job.light }));
      const shot = await browser.newPage();
      const cols = 3, P = N, rows = Math.ceil(panels.length / cols);
      await shot.setViewportSize({ width: cols * P, height: rows * P });
      await shot.setContent(`<body style="margin:0;background:#000"><canvas id="c" width="${cols * P}" height="${rows * P}"></canvas></body>`);
      await shot.evaluate(([panels, N, cols]) => {
        const ctx = document.getElementById("c").getContext("2d");
        panels.forEach((p, k) => {
          const ox = (k % cols) * N, oy = Math.floor(k / cols) * N;
          const img = ctx.createImageData(N, N);
          for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
            const x = p.rect[0] + (i + 0.5) / N * p.rect[2], y = p.rect[1] + (j + 0.5) / N * p.rect[3];
            const d = p.light.far ? 0 : Math.hypot(x - p.light.x, y - p.light.y) / p.light.range;
            const fall = Math.max(0, 1 - d * d);                     // a plain light falloff, for looks
            const v = 255 * p.vis[j * N + i] * fall, o = (j * N + i) * 4;
            img.data[o] = 18 + v * 0.93; img.data[o + 1] = 18 + v * 0.88; img.data[o + 2] = 22 + v * 0.78; img.data[o + 3] = 255;
          }
          ctx.putImageData(img, ox, oy);
          const toPx = (x, y) => [ox + (x - p.rect[0]) / p.rect[2] * N, oy + (y - p.rect[1]) / p.rect[3] * N];
          ctx.strokeStyle = "#4ad"; ctx.lineWidth = 1.5;
          for (const w of p.walls) {
            ctx.setLineDash(w.weight === 0.5 ? [4, 3] : w.oneWay ? [1, 2] : []);
            ctx.beginPath(); ctx.moveTo(...toPx(w.ax, w.ay)); ctx.lineTo(...toPx(w.bx, w.by)); ctx.stroke();
          }
          ctx.setLineDash([]);
          const [lx, ly] = toPx(p.light.x, p.light.y);
          ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(lx, ly, Math.max(1.5, p.light.r / p.rect[2] * N), 0, 7); ctx.fill();
          ctx.fillStyle = "#ccc"; ctx.font = "11px sans-serif"; ctx.fillText(p.name, ox + 5, oy + 13);
          ctx.strokeStyle = "#333"; ctx.strokeRect(ox + 0.5, oy + 0.5, N - 1, N - 1);
        });
      }, [panels, N, cols]);
      await shot.screenshot({ path: outPath });
    }
  } finally {
    await browser.close();
  }
});

describe("injectMask accepts both GLSL flavours", () => {
  const frag100 = injectMask("precision mediump float;\nvarying vec2 vUvs;\nvoid main() {\n  gl_FragColor = vec4(1.0);\n}");
  const frag300 = injectMask("#version 300 es\nprecision mediump float;\nin vec2 vUvs;\nout vec4 fragColor;\nvoid main() { fragColor = vec4(1.0); }");
  test("GLSL 100 injection", () => {
    expect(frag100).toContain("gl_FragColor *= penumbraVisibility(vUvs);");
  });
  test("GLSL 300 es injection", () => {
    expect(frag300).toContain("fragColor *= penumbraVisibility(vUvs);");
    expect(frag300).toContain("texture(penumbraMask");
  });
});

describe("the GPU mask against the CPU reference", () => {
  test("GLSL compiles", () => {
    expect(results.errors).toEqual([]);
  });
  test.each(jobNames)("%s", (name) => {
    const k = jobs.findIndex(j => j.name === name);
    const job = jobs[k], gpu = results.out[k];
    let sum = 0, big = 0, max = 0, counted = 0;
    for (let t = 0; t < N * N; t++) {
      const i = t % N, j = Math.floor(t / N);
      const x = job.rect[0] + (i + 0.5) / N * job.rect[2], y = job.rect[1] + (j + 0.5) / N * job.rect[3];
      if (Math.hypot(x - job.light.x, y - job.light.y) > job.light.range) continue;
      const e = Math.abs(gpu[t] - job.ref[t]);
      counted++; sum += e; max = Math.max(max, e);
      if (e > 0.05) { big++; if (process.env.WHERE && big <= 12) console.log(`   ${job.name} at (${x.toFixed(0)}, ${y.toFixed(0)}) gpu ${gpu[t].toFixed(3)} cpu ${job.ref[t].toFixed(3)}`); }
    }
    if (process.env.ERRMAP) {
      const rows = [];
      for (let j = 0; j < N; j += 4) { let line = ""; for (let i = 0; i < N; i += 2) {
        let m = 0; for (let dj = 0; dj < 4; dj++) for (let di = 0; di < 2; di++) m = Math.max(m, Math.abs(gpu[(j + dj) * N + i + di] - job.ref[(j + dj) * N + i + di]));
        line += m > 0.3 ? "#" : m > 0.05 ? "+" : job.ref[j * N + i] > 0.5 ? "." : " "; } rows.push(line); }
      if (job.name.startsWith(process.env.ERRMAP)) console.log(rows.join("\n"));
    }
    const mean = sum / counted, bigFrac = big / counted;
    // Rasterisation puts face edges (closed-room fills) a texel either way; allow that.
    expect(mean, "mean error").toBeLessThanOrEqual(0.002);
    expect(bigFrac, "share of texels off by more than 0.05").toBeLessThanOrEqual(0.002);
  });
});
