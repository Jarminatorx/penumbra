// A mural's glass and a moving door's shadow in one light: both patches on one shader, in their real order, for every
// pixel of a row the door's edge crosses. What the wall or door stops and what the glass stops multiply.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { launchGL, newPage } from "./browser.mjs";
import { BLEND_PATCH } from "../../scripts/core/light-mix.js";
import { SHADE_PATCH } from "../../scripts/core/shade-patch.js";
import { MASK_PATCH } from "../../scripts/core/soft-shadows/mask-meshes.js";
import { patchSource, registerPatch } from "../../scripts/host/render/shader-patch.js";

for (const patch of [BLEND_PATCH, MASK_PATCH, SHADE_PATCH]) registerPatch({ ...patch, uniforms: () => ({}) });

const N = 256, SOFT = 24;
const ILLUMINATION = `precision highp float;
varying vec2 vUvs;
uniform float ratio; uniform float attenuation; uniform vec3 uBg;
vec3 computedBackgroundColor;
vec3 switchColor(in vec3 a, in vec3 b, in float d) { return mix(a, b, smoothstep(ratio * 0.8, ratio * 1.2, d)); }
void main() {
  computedBackgroundColor = uBg;
  float dist = abs(vUvs.x - 0.5) * 2.0;
  vec3 finalColor = switchColor(vec3(0.9, 0.8, 0.7), vec3(0.6, 0.5, 0.4), dist);
  float depth = smoothstep(0.0, 1.0, clamp((1.0 - dist) / attenuation, 0.0, 1.0));
  gl_FragColor = vec4(mix(computedBackgroundColor, finalColor, depth), 1.0);
}`;
const COLORATION = "precision highp float;\nvarying vec2 vUvs;\nuniform vec3 uBg;\nvoid main() { gl_FragColor = vec4(0.8, 0.6, 0.4, 1.0) * (1.0 - abs(vUvs.x - 0.5)); }";

// One row of a light. `mask` and `shade` are rows of texels, [r, g, b, a] in 0–255.
function drawRow({ N, source, uniforms, mask, shade }) {
  const canvas = document.createElement("canvas"); canvas.width = N; canvas.height = 1;
  const gl = canvas.getContext("webgl", { preserveDrawingBuffer: true, premultipliedAlpha: true }), program = gl.createProgram();
  for (const [type, text] of [[gl.VERTEX_SHADER, "attribute vec2 aPos; varying vec2 vUvs; void main() { vUvs = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }"], [gl.FRAGMENT_SHADER, source]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, text); gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return { error: gl.getShaderInfoLog(shader) };
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program); gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const at = gl.getAttribLocation(program, "aPos"); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
  for (const [unit, name, row] of [[0, "penumbraMask", mask], [1, "pnShade", shade]]) {
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, N, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(row.flat()));
    for (const k of ["MIN_FILTER", "MAG_FILTER"]) gl.texParameteri(gl.TEXTURE_2D, gl[`TEXTURE_${k}`], gl.NEAREST);
    for (const k of ["WRAP_S", "WRAP_T"]) gl.texParameteri(gl.TEXTURE_2D, gl[`TEXTURE_${k}`], gl.CLAMP_TO_EDGE);
    gl.uniform1i(gl.getUniformLocation(program, name), unit);
  }
  for (const [name, value] of Object.entries(uniforms)) { const v = [value].flat(); gl[`uniform${v.length}f`](gl.getUniformLocation(program, name), ...v); }
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  const px = new Uint8Array(N * 4); gl.readPixels(0, 0, N, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  return { row: Array.from({ length: N }, (_, i) => [...px.slice(i * 4, i * 4 + 4)]) };
}

let browser, page;
beforeAll(async () => { browser = await launchGL(); page = await newPage(browser); }, 60000);
afterAll(async () => { await browser?.close(); });

// The door has slid to `edge`: shadow left of it, light right of it, with a soft edge between.
const doorMask = edge => Array.from({ length: N }, (_, i) => [Math.round(255 * Math.min(1, Math.max(0, (edge + SOFT / 2 - i) / SOFT))), 0, 0, 255]);
// Panes 16 px wide with 2 px of lead between them, over the middle of the light.
const PANES = [[1, 0.25, 0.25], [0.25, 0.5, 1], [0.9, 0.9, 0.9]];
const passes = i => (i < 32 || i >= 224 ? [1, 1, 1] : i % 16 < 2 ? [0, 0, 0] : PANES[Math.floor(i / 16) % 3]);
const glass = Array.from({ length: N }, (_, i) => { const lead = passes(i).every(v => v === 0), a = lead ? 0.5 : 1; return [...passes(i).map(v => Math.round(v * a * 255)), Math.round(a * 255)]; });

async function light(source, edge, shaded, uniforms = {}) {
  const base = { ratio: 0.5, attenuation: 0.3, uBg: [0.1, 0.1, 0.2], penumbraEnabled: 1, penumbraRect: [0, 0, 1, 1], pnShadeOn: shaded ? 1 : 0, pnShadeRect: [0, 0, 1, 1], pnShadeGain: 1, pnShadeLevel: 1, pnShadeFloorOn: source === ILLUMINATION ? 1 : 0, pnShadeFloor: [0.1, 0.1, 0.2] };
  const { row, error } = await page.evaluate(drawRow, { N, source: patchSource(source, ["blend", "mask", "shade"]), uniforms: { ...base, ...uniforms }, mask: doorMask(edge), shade: glass });
  expect(error, "GLSL").toBeUndefined();
  return row;
}

describe.each([["illumination", ILLUMINATION], ["coloration", COLORATION]])("glass beside a door's shadow, %s", (_name, source) => {
  test.each([40, 100, 160, 210])("with the door's edge at %i, every pixel is the door's shadow times the glass", async edge => {
    const [door, both] = [await light(source, edge, false), await light(source, edge, true)];
    for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) expect(Math.abs(both[i][c] - door[i][c] * passes(i)[c]), `pixel ${i}, channel ${c}`).toBeLessThanOrEqual(2);
  });
  test("no light, tint or grey shows where the door stops it, even at the strongest Glow", async () => {
    const row = await light(source, 160, true, { pnShadeGain: 4 });
    for (let i = 0; i < 160 - SOFT; i++) expect(row[i], `pixel ${i}`).toEqual([0, 0, 0, 0]);
  });
  test("outside the glass the light is as it was", async () => {
    const [door, both] = [await light(source, 20, false), await light(source, 20, true)];
    for (let i = 224; i < N; i++) expect(both[i]).toEqual(door[i]);
  });
});
