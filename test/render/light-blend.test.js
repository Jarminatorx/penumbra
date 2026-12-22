import { beforeAll, expect, test } from "vitest";
import { BLEND_PATCH } from "../../scripts/core/light-mix.js";
import { MASK_PATCH } from "../../scripts/core/soft-shadows/mask-meshes.js";
import { patchSource, registerPatch } from "../../scripts/host/render/shader-patch.js";
registerPatch({ ...MASK_PATCH, uniforms: () => ({}) });
registerPatch({ ...BLEND_PATCH, uniforms: () => ({}) });
const injectMask = src => patchSource(src, ["blend", "mask"]);
import { launchGL, newPage, serve } from "./browser.mjs";

// The tail of v14's illumination shader (as printed in Foundry), cut down.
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
const near = (a, b) => expect(Math.abs(a - b)).toBeLessThan(0.012);

let res;
beforeAll(async () => {
  const browser = await launchGL();
  try {
    const page = await newPage(browser);
    await serve(page, "http://test", "<!doctype html><body></body>");
    await page.goto("http://test/");
    await page.addScriptTag({ url: "http://test/pixi.js" });
    res = await page.evaluate(async ({ frag }) => {
  const { makeCompanion, placeCompanion, BLEND_IDS } = await pageImport("http://test/scripts/host/render/companion.js");
  const app = new PIXI.Application({ width: 8, height: 8 });
  const r = app.renderer, gl = r.gl;
  r.state.blendModes[30] = [gl.ONE, gl.ONE, gl.ONE, gl.ONE, gl.MAX, gl.MAX];   // core's MAX_COLOR (30 in v14, the user's console)
  const vert = `precision highp float; attribute vec2 aVertexPosition; attribute vec2 aTextureCoord; uniform mat3 projectionMatrix; uniform mat3 translationMatrix; varying vec2 vUvs;
    void main() { vUvs = aTextureCoord; gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0); }`;
  const quad = new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array([0, 0, 8, 0, 8, 8, 0, 8]), 2)
    .addAttribute("aTextureCoord", new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2).addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
  const bg = [0.1, 0.1, 0.1];
  // How much lights add up: the setting, as the companions read it.
  globalThis.game = { settings: { get: () => globalThis.__k } };
  const run = (k, cols, level = 1) => {
    globalThis.__k = k;
    const box = new PIXI.Container();
    for (const c of cols) {
      const m = new PIXI.Mesh(quad, PIXI.Shader.from(vert, frag, { uBg: new Float32Array(bg), uCol: new Float32Array(c), uDepth: 1, penumbraAdd: 0, penumbraLevelCut: 1 - level, penumbraTintCut: 0, penumbraEnabled: 0, penumbraMask: PIXI.Texture.WHITE, penumbraRect: new Float32Array([0, 0, 1, 1]) }));
      m.blendMode = 30;
      box.addChild(m);
      placeCompanion(makeCompanion(m, "penumbraAdd"));
    }
    const rt = PIXI.RenderTexture.create({ width: 8, height: 8 });
    rt.baseTexture.clear.setValue([...bg, 1]);
    r.render(box, { renderTexture: rt, clear: true });
    const p = r.extract.pixels(rt);
    rt.destroy(true);
    const order = box.children.map(c => (c._pnCompanion ? "c" : "L")).join("");
    const after = box.children.filter(c => !c._pnCompanion).map(m => m.shader.uniforms.penumbraAdd + "/" + m.blendMode).join(",");
    return { v: [p[0], p[1], p[2]].map(x => +(x / 255).toFixed(3)), order, after };
  };
  const g = v => [v, v, v];
  return {
    core: run(0, [g(0.55), g(0.55)]), one: run(1, [g(0.55)]), oneHalf: run(0.5, [g(0.55)]),
    two: run(1, [g(0.55), g(0.55)]), twoHalf: run(0.5, [g(0.55), g(0.55)]),
    dimOverBright: run(1, [g(0.82), g(0.19)]), brightOverDim: run(1, [g(0.19), g(0.82)]),
    colours: run(1, [[0.82, 0.37, 0.1], [0.1, 0.37, 0.82]]), none: run(1, [g(0.1), g(0.1)]),
    ids: Object.values(BLEND_IDS),
    shadowed: run(1, [g(0.0), g(0.55)]),
    quarter: run(0, [g(1)], 0.25), quarterTwo: run(1, [g(1), g(1)], 0.25), half: run(1, [g(1), g(1)], 0.5)
  };
}, { frag });
  } finally {
    await browser.close();
  }
});
const v = k => res[k].v[0];

test("the hook replaces Foundry's mix with penumbraMix", () => {
  expect(frag).toContain("penumbraMix(computedBackgroundColor, finalColor, depth)");
  expect(frag).not.toMatch(/=\s*vec4\(mix\(computedBackgroundColor/);
});
test("a shader without that mix is left as it was (no penumbraMix)", () => {
  expect(injectMask(FOUNDRY.replace("mix(computedBackgroundColor, finalColor, depth)", "vec3(1.0)"))).not.toContain("penumbraMix");
});
test("0: two overlapping lights look like one, as in core", () => {
  near(v("core"), 0.55);
});
test("a light on its own looks as in core at any value", () => {
  near(v("one"), 0.55);
  near(v("oneHalf"), 0.55);
});
test("1: two half lights give three quarters of the way above the darkness (0.1 + 0.9 × 0.75)", () => {
  near(v("two"), 0.775);
});
test("0.5: half way between (0.1 + 0.9 × 0.625)", () => {
  near(v("twoHalf"), 0.1 + 0.9 * (0.5 + 0.5 * 0.5 * 0.5));
});
test("a dim light over a bright one never darkens it, in either order", () => {
  expect(v("dimOverBright")).toBeGreaterThanOrEqual(0.82);
  expect(v("brightOverDim")).toBeGreaterThanOrEqual(0.82);
  near(v("dimOverBright"), v("brightOverDim"));
});
test("colours mix: orange and blue keep their own channels and add where both have light (green 0.37 + 0.37)", () => {
  const c = res.colours.v;
  expect(c[0]).toBeGreaterThanOrEqual(0.81);
  expect(c[2]).toBeGreaterThanOrEqual(0.81);
  expect(c[1]).toBeGreaterThan(0.5);
});
test("Brightness curve: a full light at level 0.25 shows a quarter of the way above the darkness", () => {
  near(v("quarter"), 0.1 + 0.9 * 0.25);
});
test("Brightness curve with Lights add up: two lights at 0.25 give 0.44 of the way, two at half three quarters", () => {
  near(v("quarterTwo"), 0.1 + 0.9 * (1 - 0.75 * 0.75));
  near(v("half"), 0.775);
});
test("a light no brighter than the darkness adds nothing", () => {
  near(v("none"), 0.1);
});
test("Penumbra's blend mode numbers are all different", () => {
  expect(new Set(res.ids).size).toBe(res.ids.length);
});
test("where one light is in shadow, only the other shows (the shadow shows)", () => {
  near(res.shadowed.v[0], 0.55);
});
test("each companion just before its light; the light itself left as core", () => {
  expect(res.two.order).toBe("cLcL");
  expect(res.two.after).toBe("0/30,0/30");
});
