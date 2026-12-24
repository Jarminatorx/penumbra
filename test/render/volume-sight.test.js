// The air's edge against a token's vision (shader.js, uSight*): the sight is a small texture of the whole scene, so its
// edge steps from texel to texel. Drawn in raw WebGL with the brightest air a light can have.
import { beforeAll, expect, test } from "vitest";
import { launchGL, newPage, shotPath } from "./browser.mjs";
import { FRAGMENT, VERTEX, defaultUniforms } from "../../scripts/effects/volumes/shader.js";

const W = 600, H = 400, TEXEL = 6;
// Seen: everything left of a slanted line.
const edgeX = y => 200 + y * 0.45;
const uniforms = {
  ...Object.fromEntries(Object.entries(defaultUniforms()).filter(([, v]) => typeof v === "number" || v instanceof Float32Array).map(([k, v]) => [k, typeof v === "number" ? [v] : [...v]])),
  uLightType: [2], uGlow: [0], uRays: [0, 0.5, 1, 0], uMotes: [0, 0.5, 1, 0], uMist: [5, 3, 1, 0], uAlpha: [4], uGrid: [100],
  uSightOn: [1], uSightRect: [0, 0, W, H], uSightTexel: [TEXEL]
};

let shot;
beforeAll(async () => {
  const browser = await launchGL();
  try {
    const page = await newPage(browser);
    shot = await page.evaluate(({ VERTEX, FRAGMENT, uniforms, W, H, TEXEL }) => {
      const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
      const gl = cv.getContext("webgl", { preserveDrawingBuffer: true });
      const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
      const vert = VERTEX.replace("gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0);",
        `gl_Position = vec4(aVertexPosition.x / ${W / 2}.0 - 1.0, 1.0 - aVertexPosition.y / ${H / 2}.0, 0.0, 1.0);`);
      const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vert)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FRAGMENT)); gl.linkProgram(p); gl.useProgram(p);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, W, 0, 0, H, W, H]), gl.STATIC_DRAW);
      gl.vertexAttrib1f(gl.getAttribLocation(p, "aDepthValue"), 1);
      const loc = gl.getAttribLocation(p, "aVertexPosition"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      const setters = { [gl.FLOAT]: "uniform1fv", [gl.FLOAT_VEC2]: "uniform2fv", [gl.FLOAT_VEC3]: "uniform3fv", [gl.FLOAT_VEC4]: "uniform4fv" };
      for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
        const u = gl.getActiveUniform(p, i), v = uniforms[u.name.replace("[0]", "")];
        if (v && setters[u.type]) gl[setters[u.type]](gl.getUniformLocation(p, u.name), v);
      }
      const texture = (unit, name, w, h, data) => {
        gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
        for (const [k, v] of [["MIN_FILTER", gl.LINEAR], ["MAG_FILTER", gl.LINEAR], ["WRAP_S", gl.CLAMP_TO_EDGE], ["WRAP_T", gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, gl[`TEXTURE_${k}`], v);
        const at = gl.getUniformLocation(p, name); if (at) gl.uniform1i(at, unit);
      };
      // Every texel is seen or not, as PIXI fills a polygon into it.
      const tw = Math.ceil(W / TEXEL), th = Math.ceil(H / TEXEL), seen = new Uint8Array(tw * th * 4);
      for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) seen.fill((x + 0.5) * TEXEL < 200 + (y + 0.5) * TEXEL * 0.45 ? 255 : 0, (y * tw + x) * 4, (y * tw + x) * 4 + 4);
      texture(1, "uSightTex", tw, th, seen);
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      const px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const rows = []; for (let y = 0; y < H; y++) { const o = (H - 1 - y) * W * 4, row = []; for (let x = 0; x < W; x++) row.push(px[o + x * 4]); rows.push(row); }
      return { rows, url: cv.toDataURL() };
    }, { VERTEX, FRAGMENT, uniforms, W, H, TEXEL });
    const out = shotPath("penumbra-volume-sight.png");
    if (out) { const pg = await newPage(browser, { viewport: { width: W, height: H } }); await pg.setContent(`<body style="margin:0;background:#000"><img src="${shot.url}">`); await pg.screenshot({ path: out }); }
  } finally { await browser.close(); }
}, 60000);

// Where each row falls to a tenth of its own brightness, against the true line: 0 on it, below 0 inside the seen side.
const reach = () => shot.rows.map((row, y) => { const full = row[Math.floor(edgeX(y)) - 60]; let x = row.length - 1; while (x > 0 && row[x] < full * 0.1) x--; return x - edgeX(y); }).slice(20, -20);

test("the air ends before the edge of what the token sees", () => {
  expect(Math.max(...reach())).toBeLessThan(0);
});
test("its edge runs smooth, with no steps from the small sight texture", () => {
  const at = reach();
  expect(Math.max(...at) - Math.min(...at)).toBeLessThan(TEXEL * 0.6);
});
test("well inside its sight the air is as bright as without a token", () => {
  const mean = row => row.reduce((a, b) => a + b, 0) / row.length;
  expect(mean(shot.rows[200].slice(150, 200))).toBeGreaterThan(200);
});
