import { afterAll, beforeAll, describe, expect, test } from "vitest";
import * as shared from "../../scripts/host/render/brightness.js";
import { BLEND_PATCH } from "../../scripts/core/light-mix.js";
import { MASK_PATCH } from "../../scripts/core/soft-shadows/mask-meshes.js";
import { patchSource, registerPatch } from "../../scripts/host/render/shader-patch.js";
registerPatch({ ...MASK_PATCH, uniforms: () => ({}) });
registerPatch({ ...BLEND_PATCH, uniforms: () => ({}) });
const injectMask = src => patchSource(src, ["blend", "mask"]);
import { launchGL, newPage, serve } from "./browser.mjs";

const near = (a, b, e = 0.02) => expect(Math.abs(a - b)).toBeLessThan(e);

describe("the light level curve at several Lighting Multipliers", () => {
  const at = (L, v) => { globalThis.game = { settings: { get: () => L } }; return shared.lightLevel(v); };
  const sc = (L, v) => { globalThis.game = { settings: { get: () => L } }; return shared.brightnessScale(v); };
  afterAll(() => {
    delete globalThis.game;
  });
  test("Multiplier 0.5: Brightness 0.5 half, 0.75 the map, 1 twice", () => {
    near(at(0.5, 0.5), 0.5);
    near(at(0.5, 0.75), 1);
    near(at(0.5, 1), 2);
  });
  test("the Multiplier scales Brightness 1 too: 0.1 → 0.4, 0.25 → 1, 1 → 4", () => {
    near(at(0.1, 1), 0.4);
    near(at(1, 1), 4);
    near(at(0.25, 1), 1);
  });
  test("up to Brightness 0.5 as before (core's 2v at 1; v^p below)", () => {
    near(at(1, 0.25), 0.5);
    near(at(0.3, 0.25), Math.pow(0.25, Math.log(0.3) / Math.log(0.5)));
  });
  test("what a light shows below full follows the level, never past 1", () => {
    near(sc(0.5, 0.25), 0.5);
    near(sc(0.5, 0.6), Math.min(1, 0.5 * Math.pow(4, 0.2)));
    expect(sc(0.5, 1)).toBe(1);
    expect(sc(1, 0.8)).toBe(1);
  });
});

const FOUNDRY = `precision mediump float;
uniform vec3 uBg; uniform vec3 uCol; uniform float uDepth;
varying vec2 vUvs;
vec3 computedBackgroundColor;
void main() {
  computedBackgroundColor = uBg;
  vec3 finalColor = uCol;
  float depth = uDepth;
  gl_FragColor = vec4(mix(computedBackgroundColor, finalColor, depth), 1.0);
}`;
const frag = injectMask(FOUNDRY);

test("the illumination hook can draw a light's shape × its level into the sum", () => {
  expect(frag).toContain("penumbraExpo");
  expect(frag).toContain(".a = gl_FragColor.r");
});

let res;
beforeAll(async () => {
  const browser = await launchGL();
  try {
    const page = await newPage(browser);
    await serve(page, "http://test", "<!doctype html><body></body>");
    await page.goto("http://test/");
    await page.addScriptTag({ url: "http://test/pixi.js" });
    res = await page.evaluate(async ({ frag }) => {
  const { makeExposurePass } = await pageImport("http://test/scripts/effects/exposure.js");
  const app = new PIXI.Application({ width: 8, height: 8 });
  const r = app.renderer;
  const vert = `precision highp float; attribute vec2 aVertexPosition; attribute vec2 aTextureCoord; uniform mat3 projectionMatrix; uniform mat3 translationMatrix; varying vec2 vUvs;
    void main() { vUvs = aTextureCoord; gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0); }`;
  const quad = (x0, x1) => new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array([x0, 0, x1, 0, x1, 8, x0, 8]), 2)
    .addAttribute("aTextureCoord", new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2).addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
  const scene = PIXI.RenderTexture.create({ width: 8, height: 8 });
  const grey = new PIXI.Graphics().beginFill(0x666666).drawRect(0, 0, 8, 8).endFill();   // 0.4
  r.render(grey, { renderTexture: scene });
  const light = (level, { depth = 1, col = 1, x0 = 0, x1 = 8, bgExposure = 0 } = {}) => ({
    mesh: new PIXI.Mesh(quad(x0, x1), PIXI.Shader.from(vert, frag, { uBg: new Float32Array([0.1, 0.1, 0.1]), uCol: new Float32Array([col, col, col]), uDepth: depth, penumbraAdd: 0, penumbraExpo: 0, penumbraLevelCut: 0, penumbraTintCut: 0, penumbraEnabled: 0, penumbraMask: PIXI.Texture.WHITE, penumbraRect: new Float32Array([0, 0, 1, 1]) })),
    level, background: { exposure: bgExposure }
  });
  const run = (lights, add = 1, opts = {}) => {
    const root = new PIXI.Container();
    root.addChild(new PIXI.Sprite(scene));
    const box = root.addChild(new PIXI.Container());
    const pass = makeExposurePass({ lights: () => lights, scene: () => scene, add: () => add });
    if (opts.byte) pass.noFloat = true;
    box.addChild(pass);
    const rt = PIXI.RenderTexture.create({ width: 8, height: 8 });
    r.render(root, { renderTexture: rt, clear: true });
    const p = r.extract.pixels(rt);
    rt.destroy(true);
    const px = i => +(p[i * 4] / 255).toFixed(3);
    return { left: px(8 * 4 + 1), right: px(8 * 4 + 6), drawn: pass.stats.drawn, float: pass.stats.float, exp: lights.map(l => l.background.exposure), after: lights.map(l => l.mesh.shader.uniforms.penumbraExpo + "/" + l.mesh.blendMode) };
  };
  const target = (() => {
    const pass = makeExposurePass({ lights: () => [], scene: () => scene });
    const first = pass.target(r), again = pass.target(r);
    const small = { w: first.width, h: first.height, res: first.resolution, type: first.baseTexture.type };
    r.resize(16, 12);
    const grown = pass.target(r);
    const big = { w: grown.width, h: grown.height, res: grown.resolution, type: grown.baseTexture.type, alive: !!grown.baseTexture && !grown.destroyed };
    pass.noFloat = true;
    r.resize(8, 8);
    const byte = pass.target(r);
    const out = { small, big, kept: first === again, rendererRes: r.resolution, halfFloat: PIXI.TYPES.HALF_FLOAT, unsignedByte: PIXI.TYPES.UNSIGNED_BYTE, byteType: byte.baseTexture.type, byteScale: pass.sumScale };
    pass.destroy();
    out.destroyed = byte.destroyed === true && pass.rt === null;
    return out;
  })();
  return {
    target,
    half: run([light(0.5, { bgExposure: 0.4 })]),
    two: run([light(2)]),
    twoByte: run([light(2)], 1, { byte: true }),
    pair: run([light(0.75), light(0.75)]),
    pairCore: run([light(0.75), light(0.75)], 0),
    six: run(Array.from({ length: 6 }, () => light(0.5))),
    edge: run([light(3, { depth: 0.5 })]),
    split: run([light(2, { x0: 0, x1: 4 })]),
    huge: run([light(4)])
  };
}, { frag });
  } finally {
    await browser.close();
  }
});

describe("the exposure pass", () => {
  test("a light under full: nothing drawn, the scene as it was; Foundry's own overexposure off for it", () => {
    expect(res.half.left).toBe(0.4);
    expect(res.half.drawn).toBeFalsy();
    expect(res.half.exp[0]).toBe(0);
  });
  test("a light at level 2: the scene twice as bright (0.4 → 0.8)", () => {
    near(res.two.left, 0.8);
    expect(res.two.drawn).toBeTruthy();
  });
  test("the same without a float sum", () => {
    near(res.twoByte.left, 0.8, 0.03);
  });
  test("two lights at 0.75 add to 1.5 (0.4 → 0.6); with Lights add up 0 only the brightest counts", () => {
    near(res.pair.left, 0.6);
    near(res.pairCore.left, 0.4);
  });
  test("six half lights over each other blow out (3 × the scene)", () => {
    expect(res.six.left).toBeGreaterThanOrEqual(0.99);
  });
  test("the light's falloff counts: level 3 at half its depth → 1.5", () => {
    near(res.edge.left, 0.6);
  });
  test("only where the light is", () => {
    near(res.split.left, 0.8);
    near(res.split.right, 0.4);
  });
  test("level 4 past white stays white", () => {
    expect(res.huge.left).toBeGreaterThanOrEqual(0.99);
  });
  test("the sum's texture: the screen's size at half its pixel density, kept while the screen keeps its size", () => {
    expect(res.target.small).toMatchObject({ w: 8, h: 8, res: res.target.rendererRes * 0.5, type: res.target.halfFloat });
    expect(res.target.kept).toBe(true);
  });
  test("the sum's texture follows a resized screen", () => {
    expect(res.target.big).toMatchObject({ w: 16, h: 12, res: res.target.rendererRes * 0.5, type: res.target.halfFloat, alive: true });
  });
  test("with float off, the next sum is a byte texture kept ÷ 8", () => {
    expect(res.target.byteType).toBe(res.target.unsignedByte);
    expect(res.target.byteScale).toBe(1 / 8);
  });
  test("the pass destroys its sum with itself", () => {
    expect(res.target.destroyed).toBe(true);
  });
  test("the light's own uniform and blend put back", () => {
    expect(res.two.after[0]).toBe("0/0");
  });
});
