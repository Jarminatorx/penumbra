// The shade patch in WebGL: what each layer draws under a texel of another module's shade.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { launchGL, newPage } from "./browser.mjs";
import { BLEND_PATCH } from "../../scripts/core/light-mix.js";
import { SHADE_PATCH } from "../../scripts/core/shade-patch.js";
import { MASK_PATCH } from "../../scripts/core/soft-shadows/mask-meshes.js";
import { patchSource, registerPatch } from "../../scripts/host/render/shader-patch.js";

for (const patch of [BLEND_PATCH, MASK_PATCH, SHADE_PATCH]) registerPatch({ ...patch, uniforms: () => ({}) });

const LIGHT = [0.8, 0.6, 0.4], DARK = [0.1, 0.1, 0.2];
const PLAIN = "precision highp float;\nvarying vec2 vUvs;\nuniform vec3 uCol;\nvoid main() { gl_FragColor = vec4(uCol, 1.0); }";
const ILLUMINATION = "precision highp float;\nvarying vec2 vUvs;\nuniform vec3 uCol; uniform vec3 uBg;\nvoid main() {\n  vec3 computedBackgroundColor = uBg; vec3 finalColor = uCol; float depth = 1.0;\n  gl_FragColor = vec4(mix(computedBackgroundColor, finalColor, depth), 1.0);\n}";

// Draws one pixel at the light's centre. The shade is a 1 × 1 texel over `rect` of the light's square.
function draw({ source, uniforms, texel }) {
  const canvas = document.createElement("canvas"); canvas.width = canvas.height = 1;
  const gl = canvas.getContext("webgl", { preserveDrawingBuffer: true, premultipliedAlpha: true });
  const program = gl.createProgram();
  for (const [type, text] of [[gl.VERTEX_SHADER, "attribute vec2 aPos; varying vec2 vUvs; void main() { vUvs = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }"], [gl.FRAGMENT_SHADER, source]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, text); gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return { error: gl.getShaderInfoLog(shader) };
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program); gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.bindAttribLocation(program, 0, "aPos"); gl.vertexAttribPointer(gl.getAttribLocation(program, "aPos"), 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(texel.map(v => Math.round(v * 255))));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  for (const [name, value] of Object.entries(uniforms)) {
    const values = [value].flat();
    gl[`uniform${values.length}f`](gl.getUniformLocation(program, name), ...values);
  }
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  const pixel = new Uint8Array(4);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  return { pixel: [...pixel].map(v => v / 255) };
}

let browser, page;
beforeAll(async () => { browser = await launchGL(); page = await newPage(browser); });
afterAll(async () => { await browser?.close(); });

const texelOf = (passes, solid = 0) => { const a = 1 - solid / 2; return [...passes.map(v => v * a), a]; };

async function drawn(source, patches, texel, uniforms = {}) {
  const on = { uCol: LIGHT, uBg: DARK, pnShadeOn: 1, pnShadeRect: [0, 0, 1, 1], pnShadeGain: 1, pnShadeLevel: 1, pnShadeFloor: DARK };
  const { pixel, error } = await page.evaluate(draw, { source: patchSource(source, patches), uniforms: { ...on, ...uniforms }, texel });
  expect(error, "GLSL").toBeUndefined();
  return pixel;
}

function expectColour(pixel, wanted) {
  wanted.forEach((value, i) => expect(pixel[i], `channel ${i}`).toBeCloseTo(value, 1.7));
}

describe("a layer the shade takes light from", () => {
  test("each channel passes its own share, and the alpha the largest", async () => {
    expectColour(await drawn(PLAIN, ["shade"], texelOf([0.5, 0.25, 0])), [0.4, 0.15, 0, 0.5]);
  });
  test("a part as solid as a wall passes nothing", async () => {
    expectColour(await drawn(PLAIN, ["shade"], texelOf([0, 0, 0], 1)), [0, 0, 0, 0]);
  });
  test("a part half solid reads the share that passes, whatever its alpha", async () => {
    expectColour(await drawn(PLAIN, ["shade"], texelOf([0.5, 0.5, 0.5], 0.5)), [0.4, 0.3, 0.2, 0.5]);
  });
  test("outside the shade's rect the light is whole", async () => {
    expectColour(await drawn(PLAIN, ["shade"], texelOf([0, 0, 0]), { pnShadeRect: [0.6, 0, 0.4, 1] }), [...LIGHT, 1]);
  });
  test("Glow lifts a pure colour by its gain and leaves grey as it is", async () => {
    expectColour(await drawn(PLAIN, ["shade"], texelOf([0.4, 0, 0]), { pnShadeGain: 2 }), [0.64, 0, 0, 0.8]);
    expectColour(await drawn(PLAIN, ["shade"], texelOf([0.4, 0.4, 0.4]), { pnShadeGain: 2 }), [0.32, 0.24, 0.16, 0.4]);
  });
  test("a layer that shows half the shade loses half as much", async () => {
    expectColour(await drawn(PLAIN, ["shade"], texelOf([0, 0, 0]), { pnShadeLevel: 0.5 }), [0.4, 0.3, 0.2, 0.5]);
  });
});

describe("the illumination layer", () => {
  const half = texelOf([0.5, 0.5, 0.5]), floor = { pnShadeFloorOn: 1 };
  const towardsDark = LIGHT.map((v, i) => (v + DARK[i]) / 2), halfLight = LIGHT.map(v => v / 2);

  test("with no shadow mask it fades towards the scene's darkness", async () => {
    expectColour(await drawn(ILLUMINATION, ["blend", "shade"], half, floor), [...towardsDark, 1]);
  });
  test("beside the shadow mask it loses light, as in a wall's shadow", async () => {
    expectColour(await drawn(ILLUMINATION, ["blend", "mask", "shade"], half, floor), [...halfLight, 0.5]);
  });
  test("the draw that adds lights up holds the light's share alone, so the darkness stays out of it", async () => {
    const share = LIGHT.map((v, i) => (v - DARK[i]) / (1 - DARK[i]) / 2);
    expectColour(await drawn(ILLUMINATION, ["blend", "shade"], half, { ...floor, penumbraAdd: 1 }), [...share, 0.5]);
  });
  test("the overexposure's sum loses the share the shade stops", async () => {
    expectColour(await drawn(ILLUMINATION, ["blend", "shade"], half, { ...floor, penumbraExpo: 1 }), [0.4, 0.4, 0.4, 0.4]);
  });
});
