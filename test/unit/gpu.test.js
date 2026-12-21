import { beforeEach, describe, expect, test } from "vitest";
import { dropTarget, halfFloatTargets, sizedTarget, targetFits } from "../../scripts/host/gpu.js";

const HALF_FLOAT = 5131, UNSIGNED_BYTE = 5121;
let made;

function makeTexture({ width, height, resolution = 1, type = UNSIGNED_BYTE }) {
  const rt = {
    width, height, resolution, destroyed: false, baseTexture: { type, destroyed: false }, resizes: 0,
    resize(w, h) { this.width = w; this.height = h; this.resizes++; },
    destroy(withBase) { this.destroyed = true; this.destroyedBase = withBase; this.baseTexture = null; },
  };
  made.push(rt);
  return rt;
}

beforeEach(() => {
  made = [];
  globalThis.PIXI = { RenderTexture: { create: makeTexture } };
});

describe("a render texture of a wanted size", () => {
  test("none yet: a new one, at pixel density 1 and PIXI's own type", () => {
    const rt = sizedTarget(null, 64, 32);
    expect(rt).toMatchObject({ width: 64, height: 32, resolution: 1 });
    expect(made).toHaveLength(1);
  });
  test("the same size: the same texture, untouched", () => {
    const rt = sizedTarget(null, 64, 32);
    expect(sizedTarget(rt, 64, 32)).toBe(rt);
    expect(rt.resizes).toBe(0);
    expect(made).toHaveLength(1);
  });
  test("another size: the same texture, resized", () => {
    const rt = sizedTarget(null, 64, 32);
    expect(sizedTarget(rt, 80, 48)).toBe(rt);
    expect(rt).toMatchObject({ width: 80, height: 48, resizes: 1 });
  });
  test("a destroyed one: a new texture", () => {
    const rt = sizedTarget(null, 64, 32);
    rt.destroy(true);
    const next = sizedTarget(rt, 64, 32);
    expect(next).not.toBe(rt);
    expect(next.destroyed).toBe(false);
  });
  test.each([
    ["pixel density", { resolution: 0.5 }, { resolution: 1 }],
    ["type", { type: HALF_FLOAT }, { type: UNSIGNED_BYTE }],
  ])("another %s: a new texture, and the old one destroyed with its base", (name, first, second) => {
    const rt = sizedTarget(null, 64, 32, first);
    const next = sizedTarget(rt, 64, 32, second);
    expect(next).not.toBe(rt);
    expect(next).toMatchObject({ width: 64, height: 32 });
    expect(rt).toMatchObject({ destroyed: true, destroyedBase: true });
  });
  test("with no type asked, a texture of any type is kept", () => {
    const rt = sizedTarget(null, 64, 32, { type: HALF_FLOAT });
    expect(sizedTarget(rt, 64, 32)).toBe(rt);
  });
  test("a texture fits when it is live and of that size", () => {
    const rt = sizedTarget(null, 64, 32);
    expect(targetFits(rt, 64, 32)).toBe(true);
    expect(targetFits(rt, 64, 48)).toBe(false);
    expect(targetFits(null, 64, 32)).toBe(false);
    rt.destroy(true);
    expect(targetFits(rt, 64, 32)).toBe(false);
  });
});

describe("dropping a render texture", () => {
  test("destroys it with its base texture and answers null", () => {
    const rt = sizedTarget(null, 8, 8);
    expect(dropTarget(rt)).toBeNull();
    expect(rt).toMatchObject({ destroyed: true, destroyedBase: true });
  });
  test("leaves a destroyed one and a missing one alone", () => {
    const rt = sizedTarget(null, 8, 8);
    rt.destroy(true);
    rt.destroy = () => { throw new Error("destroyed twice"); };
    expect(dropTarget(rt)).toBeNull();
    expect(dropTarget(null)).toBeNull();
    expect(dropTarget(undefined)).toBeNull();
  });
});

describe("half-float targets", () => {
  const renderer = (webGLVersion, colorBufferFloat, extension) => ({ context: { webGLVersion, extensions: { colorBufferFloat } }, gl: { getExtension: name => (name === "EXT_color_buffer_float" ? extension : null) } });
  test("WebGL 2 with the extension PIXI found", () => expect(halfFloatTargets(renderer(2, {}, null))).toBe(true));
  test("WebGL 2 with the extension found on asking", () => expect(halfFloatTargets(renderer(2, null, {}))).toBe(true));
  test("WebGL 2 without the extension", () => expect(halfFloatTargets(renderer(2, null, null))).toBe(false));
  test("WebGL 1, whatever it offers", () => expect(halfFloatTargets(renderer(1, {}, {}))).toBe(false));
});
