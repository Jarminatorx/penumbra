// Performance bench (not a pass / fail test): Bounce's light field on a large scene (the big test scene tiled
// 2 × 2: 144 × 96 squares, every wall four times) at each Quality's resolution, in headless Chromium (software GL,
// so the numbers are only good for comparing versions and parts with each other, not for frame times on a GPU).
// Times: one feed (walls + emission + lit walls) and one frame of settling (the passes Quality runs a frame).
// Run: node test/render/perf-bench.mjs
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as geo from "../../scripts/bounce-geometry.js";
import { parallelLitPolygon } from "../../scripts/directional-geometry.js";
import { bigWalls } from "../bounce-big-scene.mjs";

const require = createRequire(import.meta.url);
const Clipper = require("clipper-lib");
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const B = JSON.parse(fs.readFileSync(join(here, "../scenes/bounce-big.json"), "utf8"));
const g = B.grid.size, W0 = B.squares[0] * g, H0 = B.squares[1] * g;
const W = 2 * W0, H = 2 * H0;
const base = bigWalls().filter(w => w.kind !== "open" && w.kind !== "window");
const walls = [];
for (const [ox, oy] of [[0, 0], [W0, 0], [0, H0], [W0, H0]]) for (const w of base) walls.push({ ...w, ax: w.ax + ox, ay: w.ay + oy, bx: w.bx + ox, by: w.by + oy, block: w.kind === "low" ? 0.5 : 1 });
const rect = { x: 0, y: 0, width: W, height: H };
const lit = geo.directionalLitArea({ rect, toLight: 135, altitude: 40, floor: 0, pxPerUnit: g / 5, segments: walls.filter(w => w.kind !== "low"), parallelLit: parallelLitPolygon, Clipper });

// The field's settings by Quality (bounce.js FIELD_QUALITY), read from the module so old and new versions compare.
const bounceSrc = fs.readFileSync(join(root, "scripts/bounce.js"), "utf8");
const fq = Function(`return ${bounceSrc.match(/export const FIELD_QUALITY = (\{[^;]*\});/)[1]}`)();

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
const rows = await page.evaluate(async ({ W, H, g, walls, lit, fq }) => {
  const mod = await import("http://test/scripts/bounce-field.js");
  const app = new PIXI.Application({ width: 16, height: 16 });
  const r = app.renderer, gl = r.gl;
  const out = [];
  for (let q = 0; q < 5; q++) {
    const cells = fq.cells[q], maxSide = Math.round(cells * fq.sidePerCell), passes = fq.passes[q];
    const opts = { texelsPerSquare: cells, maxSide };
    if (fq.keep !== undefined) opts.keep = fq.keep;
    const f = new mod.BounceField(r, { x: 0, y: 0, width: W, height: H }, g, opts);
    const glow = f.setWallGlow ? (k => f.setWallGlow(k, 1, fq.wallDirs?.[q] ?? 16)) : (k => f.setFace?.(k, 1));
    glow(1.25);
    // A one-pixel read-back waits for every queued draw (gl.finish doesn't, here).
    const px1 = new PIXI.Rectangle(0, 0, 1, 1);
    const sync = () => { for (const t of [f.E, f.W, f.F, f.texture, f.drawn]) if (t?.baseTexture) r.extract.pixels(t, px1); };
    const time = fn => { sync(); const t0 = performance.now(); fn(); sync(); return performance.now() - t0; };
    time(() => { f.setWalls(walls); f.setEmission([{ kind: "flat", polygons: lit, color: [1, 1, 1] }]); f.step(1); });   // warm up (shaders compiled)
    const wallsMs = time(() => f.setWalls(walls));
    const emitMs = time(() => f.setEmission([{ kind: "flat", polygons: lit, color: [1, 1, 1] }]));
    const litMs = time(() => (f.litWalls ? f.litWalls() : f.face?.()));
    let frame = 0; for (let k = 0; k < 3; k++) frame += time(() => f.step(passes));
    const perSq = g / f.px;
    const settle = Math.round((fq.settleUpdates ?? 40) * Math.min(10, Math.max(1, ((f.fillPerSquare ?? perSq) / 2) ** 2)));
    out.push({ q: q + 1, texels: `${f.w}×${f.h}`, fill: f.fw ? `${f.fw}×${f.fh}` : `${f.w}×${f.h}`, wallsMs, emitMs, litMs, frameMs: frame / 3, settle, settleMs: frame / 3 * settle });
    f.destroy();
  }
  return out;
}, { W, H, g, walls, lit, fq });
await browser.close();
const f1 = v => v.toFixed(1).padStart(7);
console.log(`Light field, ${W / g} × ${H / g} squares, ${walls.length} walls (software GL: compare versions, not frame times)`);
console.log("Q  texels     fill       walls ms  emit ms  litWalls ms  frame ms  frames  settle total ms");
for (const r of rows) console.log(`${r.q}  ${r.texels.padEnd(10)} ${r.fill.padEnd(10)}${f1(r.wallsMs)}  ${f1(r.emitMs)} ${f1(r.litMs)}     ${f1(r.frameMs)}  ${String(r.settle).padStart(6)} ${f1(r.settleMs)}`);
