// Overexposure (0.50.32): lights' levels summed (exposure.js) and the scene shown × the total where it's past 1, in
// headless Chromium / PIXI 7, over Foundry's illumination shader as hooked by injectMask (soft-geometry.js).
// Also the light level curve (shared.js lightLevel, brightnessScale).
// Run: node test/render/exposure.test.mjs
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { injectMask } from "../../scripts/soft-geometry.js";

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
let fails = 0;
const check = (ok, msg) => { console.log(`${ok ? "ok  " : "FAIL"} ${msg}`); if (!ok) fails++; };
const near = (a, b, e = 0.02) => Math.abs(a - b) < e;

// The curve, at several Lighting Multipliers.
{
  const shared = await import("../../scripts/shared.js");
  const at = (L, v) => { globalThis.game = { settings: { get: () => L } }; return shared.lightLevel(v); };
  const sc = (L, v) => { globalThis.game = { settings: { get: () => L } }; return shared.brightnessScale(v); };
  check(near(at(0.5, 0.5), 0.5) && near(at(0.5, 0.75), 1) && near(at(0.5, 1), 2), `Multiplier 0.5: Brightness 0.5 half, 0.75 the map, 1 twice (${at(0.5, 0.5)}, ${at(0.5, 0.75)}, ${at(0.5, 1)})`);
  check(near(at(0.1, 1), 0.4) && near(at(1, 1), 4) && near(at(0.25, 1), 1), `the Multiplier scales Brightness 1 too: 0.1 → 0.4, 0.25 → 1, 1 → 4`);
  check(near(at(1, 0.25), 0.5) && near(at(0.3, 0.25), Math.pow(0.25, Math.log(0.3) / Math.log(0.5))), "up to Brightness 0.5 as before (core's 2v at 1; v^p below)");
  check(near(sc(0.5, 0.25), 0.5) && near(sc(0.5, 0.6), Math.min(1, 0.5 * Math.pow(4, 0.2))) && sc(0.5, 1) === 1 && sc(1, 0.8) === 1, "what a light shows below full follows the level, never past 1");
  delete globalThis.game;
}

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
check(frag.includes("penumbraExpo") && frag.includes(".a = gl_FragColor.r"), "the illumination hook can draw a light's shape × its level into the sum");

const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? "playwright");
const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage();
page.on("pageerror", e => console.log("page error:", e.message));
page.on("console", m => { if (m.type() === "error") console.log("console:", m.text()); });
await page.route("http://test/**", route => {
  const path = new URL(route.request().url()).pathname;
  if (path === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" });
  const file = path === "/pixi.js" ? join(root, "node_modules/pixi.js/dist/pixi.min.js") : join(root, path);
  route.fulfill({ contentType: "text/javascript", body: fs.readFileSync(file) });
});
await page.goto("http://test/");
await page.addScriptTag({ url: "http://test/pixi.js" });
const res = await page.evaluate(async ({ frag }) => {
  const { makeExposurePass } = await import("http://test/scripts/exposure.js");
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
  return {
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
await browser.close();
const J = JSON.stringify(res);
check(res.half.left === 0.4 && !res.half.drawn && res.half.exp[0] === 0, `a light under full: nothing drawn, the scene as it was; Foundry's own overexposure off for it (${J})`);
check(near(res.two.left, 0.8) && res.two.drawn, `a light at level 2: the scene twice as bright (0.4 → ${res.two.left}; float sum ${res.two.float})`);
check(near(res.twoByte.left, 0.8, 0.03), `the same without a float sum (${res.twoByte.left})`);
check(near(res.pair.left, 0.6) && near(res.pairCore.left, 0.4), `two lights at 0.75 add to 1.5 (0.4 → ${res.pair.left}); with Lights add up 0 only the brightest counts (${res.pairCore.left})`);
check(res.six.left >= 0.99, `six half lights over each other blow out (3 × the scene: ${res.six.left})`);
check(near(res.edge.left, 0.6), `the light's falloff counts: level 3 at half its depth → 1.5 (${res.edge.left})`);
check(near(res.split.left, 0.8) && near(res.split.right, 0.4), `only where the light is (${res.split.left}, ${res.split.right})`);
check(res.huge.left >= 0.99, `level 4 past white stays white (${res.huge.left})`);
check(res.two.after[0] === "0/0", `the light's own uniform and blend put back (${res.two.after})`);
console.log(fails ? `${fails} FAILED` : "exposure checks passed");
process.exit(fails ? 1 : 0);
