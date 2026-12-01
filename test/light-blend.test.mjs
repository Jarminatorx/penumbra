// Lights adding up (0.49): Foundry's illumination shader, hooked by injectMask (soft-geometry.js), drawn as Foundry
// does (brightest wins) with each light's companion just before it (shared.js), over a darkness colour, in headless
// Chromium / PIXI 7, at several values of the slider.
// Run: node test/light-blend.test.mjs
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { injectMask } from "../scripts/soft-geometry.js";

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? "ok  " : "FAIL"} ${msg}`); if (!ok) fails++; };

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
check(frag && frag.includes("penumbraMix(computedBackgroundColor, finalColor, depth)") && !/=\s*vec4\(mix\(computedBackgroundColor/.test(frag), "the hook replaces Foundry's mix with penumbraMix");
check(!injectMask(FOUNDRY.replace("mix(computedBackgroundColor, finalColor, depth)", "vec3(1.0)")).includes("penumbraMix"), "a shader without that mix is left as it was (no penumbraMix)");

const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? "playwright");
const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage();
page.on("pageerror", e => console.log("page error:", e.message));
await page.route("http://test/**", route => {
  const path = new URL(route.request().url()).pathname;
  if (path === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" });
  const file = path === "/pixi.js" ? join(root, "node_modules/pixi.js/dist/pixi.min.js") : join(root, path);
  route.fulfill({ contentType: "text/javascript", body: fs.readFileSync(file) });
});
await page.goto("http://test/");
await page.addScriptTag({ url: "http://test/pixi.js" });
const res = await page.evaluate(async ({ frag }) => {
  const { makeCompanion, placeCompanion, BLEND_IDS } = await import("http://test/scripts/shared.js");
  const app = new PIXI.Application({ width: 8, height: 8 });
  const r = app.renderer, gl = r.gl;
  r.state.blendModes[30] = [gl.ONE, gl.ONE, gl.ONE, gl.ONE, gl.MAX, gl.MAX];   // core's MAX_COLOR (30 in v14, the user's console)
  // 0.50.29: Soft Shadows' overlay registers its own modes (soft-shadows.js maxBlendMode) on the same renderer, as in
  // Foundry once the overlay has drawn: the companions must keep their own (they shared 7172 with the overlay's MAX).
  const overlay = () => {
    r.state.blendModes[BLEND_IDS.overlaySoft] = [gl.ONE, gl.ONE, gl.ONE_MINUS_DST_ALPHA, gl.ONE, gl.MAX, gl.FUNC_ADD];
    r.state.blendModes[BLEND_IDS.overlayKeep] = [gl.ONE, gl.ONE, gl.ZERO, gl.ONE, gl.MAX, gl.FUNC_ADD];
  };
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
    ...(() => { overlay(); return { overlaid: run(1, [g(0.55), g(0.55)]), shadowed: run(1, [g(0.0), g(0.55)]) }; })(),
    quarter: run(0, [g(1)], 0.25), quarterTwo: run(1, [g(1), g(1)], 0.25), half: run(1, [g(1), g(1)], 0.5)
  };
}, { frag });
await browser.close();
const near = (a, b) => Math.abs(a - b) < 0.012, J = Object.entries(res).filter(([, x]) => x?.v).map(([k, x]) => `${k} ${x.v[0]}`).join(", ");
const v = k => res[k].v[0];
check(near(v("core"), 0.55), `0: two overlapping lights look like one, as in core (${J})`);
check(near(v("one"), 0.55) && near(v("oneHalf"), 0.55), `a light on its own looks as in core at any value (${J})`);
check(near(v("two"), 0.775), `1: two half lights give three quarters of the way above the darkness (0.1 + 0.9 × 0.75) (${J})`);
check(near(v("twoHalf"), 0.1 + 0.9 * (0.5 + 0.5 * 0.5 * 0.5)), `0.5: half way between (0.1 + 0.9 × 0.625) (${J})`);
check(v("dimOverBright") >= 0.82 && v("brightOverDim") >= 0.82 && near(v("dimOverBright"), v("brightOverDim")), `a dim light over a bright one never darkens it, in either order (${J})`);
{ const c = res.colours.v; check(c[0] >= 0.81 && c[2] >= 0.81 && c[1] > 0.5, `colours mix: orange and blue keep their own channels and add where both have light (green 0.37 + 0.37 → ${c[1]}) (${JSON.stringify(c)})`); }
check(near(v("quarter"), 0.1 + 0.9 * 0.25), `Brightness curve: a full light at level 0.25 shows a quarter of the way above the darkness (${J})`);
check(near(v("quarterTwo"), 0.1 + 0.9 * (1 - 0.75 * 0.75)) && near(v("half"), 0.775), `Brightness curve with Lights add up: two lights at 0.25 give 0.44 of the way, two at half three quarters (${J})`);
check(near(v("none"), 0.1), `a light no brighter than the darkness adds nothing (${J})`);
check(new Set(res.ids).size === res.ids.length, `Penumbra's blend mode numbers are all different (${res.ids})`);
check(near(res.overlaid.v[0], 0.775) && near(res.shadowed.v[0], 0.55),
  `with Soft Shadows' overlay modes registered (as in Foundry), lights still add up: two half lights three quarters; where one is in shadow, only the other (the shadow shows) (${res.overlaid.v[0]}, ${res.shadowed.v[0]})`);
check(res.two.order === "cLcL" && res.two.after === "0/30,0/30", `each companion just before its light; the light itself left as core (${J})`);
console.log(fails ? `${fails} FAILED` : "light blend checks passed");
process.exit(fails ? 1 : 0);
