import { beforeAll, expect, test } from "vitest";
import { MASK_PATCH } from "../../scripts/core/soft-shadows/mask-meshes.js";
import { patchSource, registerPatch } from "../../scripts/host/render/shader-patch.js";
registerPatch({ ...MASK_PATCH, uniforms: () => ({}) });
const injectMask = src => patchSource(src, ["mask"]);
import { launchGL, newPage, serve } from "./browser.mjs";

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

let res;
beforeAll(async () => {
  const browser = await launchGL();
  try {
    const page = await newPage(browser);
    await serve(page, "http://test", "<!doctype html><body></body>");
    await page.goto("http://test/");
    await page.addScriptTag({ url: "http://test/pixi.js" });
    res = await page.evaluate(({ frag }) => {
  const app = new PIXI.Application({ width: 4, height: 4 });
  const r = app.renderer;
  const vert = `precision highp float; attribute vec2 aVertexPosition; attribute vec2 aTextureCoord; uniform mat3 projectionMatrix; uniform mat3 translationMatrix; varying vec2 vUvs;
    void main() { vUvs = aTextureCoord; gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0); }`;
  const g = new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array([0, 0, 4, 0, 4, 4, 0, 4]), 2)
    .addAttribute("aTextureCoord", new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2).addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
  const maskOf = rgb => { const m = PIXI.RenderTexture.create({ width: 4, height: 4 }); r.render(new PIXI.Graphics().beginFill(rgb).drawRect(0, 0, 4, 4).endFill(), { renderTexture: m }); return m; };
  const shot = mask => {
    const m = new PIXI.Mesh(g, PIXI.Shader.from(vert, frag, { uBg: new Float32Array([0, 0, 0]), uCol: new Float32Array([1, 1, 1]), uDepth: 1,
      penumbraAdd: 0, penumbraExpo: 0, penumbraLevelCut: 0, penumbraTintCut: 0, penumbraEnabled: 2 - 0.85, penumbraMask: mask, penumbraRect: new Float32Array([0, 0, 1, 1]) }));
    const rt = PIXI.RenderTexture.create({ width: 4, height: 4 });
    r.render(m, { renderTexture: rt });
    const p = r.extract.pixels(rt);
    return +(p[0] / 255 * p[3] / 255).toFixed(3);
  };
  return { open: shot(maskOf(0x000000)), wall: shot(maskOf(0xff0000)), sealed: shot(maskOf(0xff00ff)) };
}, { frag });
  } finally {
    await browser.close();
  }
});

test("lit where nothing blocks", () => {
  expect(res.open).toBeGreaterThan(0.98);
});
test("behind a wall: shadow darkness 0.85 lets 15% through", () => {
  expect(Math.abs(res.wall - 0.15)).toBeLessThan(0.02);
});
test("a closed room the light is outside of: none of it", () => {
  expect(res.sealed).toBeLessThan(0.01);
});
