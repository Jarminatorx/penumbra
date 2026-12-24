// The slope from Bright to Dim (core/light-mix.js), on a light shader that steps as Foundry's does: the shape was read
// off a lamp in Foundry 14.367 with Bright at half of Dim and Attenuation 0.5.
import { beforeAll, expect, test } from "vitest";
import { BLEND_PATCH } from "../../scripts/core/light-mix.js";
import { patchSource, registerPatch } from "../../scripts/host/render/shader-patch.js";
import { launchGL, newPage, shotPath } from "./browser.mjs";

registerPatch({ ...BLEND_PATCH, uniforms: () => ({}) });
const FOUNDRY = `precision highp float;
varying vec2 vUvs;
uniform float ratio; uniform float attenuation;
vec3 computedBackgroundColor;
vec3 switchColor(in vec3 innerColor, in vec3 outerColor, in float dist) {
  float strength = attenuation * 0.7;
  return mix(innerColor, outerColor, smoothstep(ratio * (1.0 - strength), clamp(ratio * (1.0 + strength), 0.0001, 1.0), dist));
}
void main() {
  computedBackgroundColor = vec3(0.09);
  float dist = distance(vUvs, vec2(0.5)) * 2.0;
  vec3 finalColor = switchColor(vec3(0.467), vec3(0.306), dist);
  float depth = smoothstep(0.0, 1.0, clamp((1.0 - dist) / max(attenuation, 1e-4), 0.0, 1.0));
  gl_FragColor = vec4(mix(computedBackgroundColor, finalColor, depth), 1.0);
}`;
const patched = patchSource(FOUNDRY, ["blend"]);
const LIGHTS = { third: [0.33, 0.278], half: [0.5, 0.278], none: [0, 0.278], full: [1, 0.278], sharp: [0.5, 0] };

let rows;
beforeAll(async () => {
  const browser = await launchGL();
  try {
    const page = await newPage(browser);
    const got = await page.evaluate(({ sources, lights }) => {
      const N = 400, out = {}, shots = [];
      for (const [kind, frag] of Object.entries(sources)) for (const [name, [ratio, attenuation]] of Object.entries(lights)) {
        const cv = document.createElement("canvas"); cv.width = cv.height = N;
        const gl = cv.getContext("webgl", { preserveDrawingBuffer: true }), p = gl.createProgram();
        for (const [t, s] of [[gl.VERTEX_SHADER, "attribute vec2 a; varying vec2 vUvs; void main() { vUvs = a * 0.5 + 0.5; gl_Position = vec4(a, 0.0, 1.0); }"], [gl.FRAGMENT_SHADER, frag]]) {
          const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o);
          if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o));
          gl.attachShader(p, o);
        }
        gl.linkProgram(p); gl.useProgram(p);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const at = gl.getAttribLocation(p, "a"); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
        gl.uniform1f(gl.getUniformLocation(p, "ratio"), ratio); gl.uniform1f(gl.getUniformLocation(p, "attenuation"), attenuation);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        const px = new Uint8Array(N * 4); gl.readPixels(0, N / 2, N, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        (out[name] ??= {})[kind] = Array.from({ length: N / 2 }, (_, i) => px[(N / 2 + i) * 4]);
        if (name === "third" || name === "half") shots.push(cv.toDataURL());
      }
      return { out, shots };
    }, { sources: { core: FOUNDRY, ours: patched }, lights: LIGHTS });
    rows = got.out;
    const file = shotPath("penumbra-light-slope.png");
    if (file) { const pg = await newPage(browser, { viewport: { width: 800, height: 800 } }); await pg.setContent(`<body style="margin:0;font-size:0">${got.shots.map(s => `<img src="${s}">`).join("")}`); await pg.screenshot({ path: file }); }
  } finally { await browser.close(); }
}, 60000);

const at = (row, d) => row[Math.round(d * 200)];
test("Bright and the light's outer edge stay as Foundry draws them", () => {
  for (const name of ["third", "half"]) for (const d of [0, 0.2, 0.95]) expect(Math.abs(at(rows[name].ours, d) - at(rows[name].core, d)), `${name} at ${d}`).toBeLessThanOrEqual(2);
});
test("the level part outside Bright becomes a slope that never rises", () => {
  const { core, ours } = rows.third;
  expect(at(core, 0.45) - at(core, 0.65), "level in Foundry").toBeLessThanOrEqual(1);
  expect(at(ours, 0.45) - at(ours, 0.65)).toBeGreaterThan(5);
  for (let i = 1; i < ours.length; i++) expect(ours[i], `at ${i / 200}`).toBeLessThanOrEqual(ours[i - 1] + 1);
});
test("the step at the Bright radius still shows", () => {
  const drop = (name, from, to) => at(rows[name].ours, from) - at(rows[name].ours, to);
  expect(drop("third", 0.27, 0.4)).toBeGreaterThan(2 * drop("third", 0.4, 0.53));
  expect(drop("half", 0.4, 0.6)).toBeGreaterThan(18);
});
test("no Bright circle, Bright as wide as Dim: as Foundry draws them", () => {
  expect(rows.none.ours).toEqual(rows.none.core);
  rows.full.ours.forEach((v, i) => expect(Math.abs(v - rows.full.core[i])).toBeLessThanOrEqual(8));
});
test("a shader without Foundry's step takes the blend alone", () => {
  expect(patchSource(FOUNDRY.replace(/switchColor\(vec3.*dist\)/, "vec3(0.4)"), ["blend"])).not.toContain("penumbraSwitch");
});
