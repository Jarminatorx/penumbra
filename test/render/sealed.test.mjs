// Sealed rooms (0.50.34): a closed room the light is outside of gets none of its light (the mask's blue), whatever
// its shadow darkness; behind a single wall (red only) the shadow darkness still lets its share through.
// (Header kept from exposure.test.mjs:) Overexposure (0.50.32): lights' levels summed (exposure.js) and the scene shown × the total where it's past 1, in
// headless Chromium / PIXI 7, over Foundry's illumination shader as hooked by injectMask (soft-geometry.js).
// Also the light level curve (shared.js lightLevel, brightnessScale).
// Run: node test/exposure.test.mjs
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
const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? "playwright");
const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage();
page.on("pageerror", e => console.log("page error:", e.message));
await page.route("http://test/**", route => {
  const path = new URL(route.request().url()).pathname;
  if (path === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" });
  route.fulfill({ contentType: "text/javascript", body: fs.readFileSync(join(root, "node_modules/pixi.js/dist/pixi.min.js")) });
});
await page.goto("http://test/");
await page.addScriptTag({ url: "http://test/pixi.js" });
const res = await page.evaluate(({ frag }) => {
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
await browser.close();
check(res.open > 0.98, `lit where nothing blocks (${res.open})`);
check(Math.abs(res.wall - 0.15) < 0.02, `behind a wall: shadow darkness 0.85 lets 15% through (${res.wall})`);
check(res.sealed < 0.01, `a closed room the light is outside of: none of it (${res.sealed})`);
console.log(fails ? `${fails} FAILED` : "sealed checks passed");
process.exit(fails ? 1 : 0);
