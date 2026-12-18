// Bounce's Simple method (scripts/bounce-simple.js) on the big test scene (test/scenes/bounce-big.json), drawn
// in headless Chromium with PIXI 7 and its own shader: the dark scene, the lifts, then the directional light
// (and a lamp) on top. Checks the shader runs, the sealed room stays dark, shade outdoors and rooms the light gets
// into are lifted, and how long planning takes. Writes a picture.
// Run: node test/bounce-simple-look.mjs [out.png]
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as geo from "../scripts/bounce-geometry.js";
import { parallelLitPolygon } from "../scripts/directional-geometry.js";
import { simpleAreas, simplePlan, simpleLift, simpleBuffers, simpleGrid, nearness, nearAtlas, doorGlows, areaAt, REACH } from "../scripts/bounce-simple.js";
import { raySweep } from "./bounce-geometry.test.mjs";
import { bigWalls } from "./bounce-big.test.mjs";

const require = createRequire(import.meta.url);
const Clipper = require("clipper-lib");
const earcut = require("earcut");
const triangulate = typeof earcut === "function" ? earcut : earcut.default;
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const B = JSON.parse(fs.readFileSync(join(here, "scenes/bounce-big.json"), "utf8"));
let fails = 0, passes = 0;
const check = (ok, msg) => { if (ok) passes++; else { fails++; console.log("FAIL", msg); } };
const out = process.argv[2] ?? "/tmp/penumbra-bounce-simple.png";

const g = B.grid.size, W = B.squares[0] * g, H = B.squares[1] * g, ppu = g / B.grid.distance;
const rect = { x: 0, y: 0, width: W, height: H };
const walls = bigWalls();
const seg = ({ ax, ay, bx, by }) => ({ ax, ay, bx, by });
const cutWalls = walls.map(seg);
const lightWithTop = walls.filter(w => w.kind === "wall" || w.kind === "closed" || w.kind === "low");
const lightFull = walls.filter(w => w.kind === "wall" || w.kind === "closed").map(seg);
const dir = B.lights.directional;
const rot = dir.rotation * Math.PI / 180, travel = { x: -Math.sin(rot), y: Math.cos(rot) };
const toLight = Math.atan2(-travel.y, -travel.x) * 180 / Math.PI;

let t0 = performance.now();
const areas = simpleAreas({ rect, walls: cutWalls, Clipper });
const areaMs = performance.now() - t0;
t0 = performance.now();
const lit = geo.directionalLitArea({ rect, toLight, altitude: dir.altitude, floor: 0, pxPerUnit: ppu, segments: lightWithTop, parallelLit: parallelLitPolygon, Clipper });
const sunColor = [1, 0.95, 0.85];
const entries = simplePlan({ areas, lit, walls: cutWalls, Clipper }).map(p => ({ ...p, lift: simpleLift(p.share, 0.6, 1), tint: sunColor, fade: [0, 0, 0, 0], near: 1 }));
const p0 = B.lights.points[0];
const lampAt = { x: p0.x * g, y: p0.y * g, r: p0.dim * g };
const lampLit = [raySweep(lampAt, lightFull, lampAt.r, 720)];
const lampColor = [1, 0.8, 0.55];
for (const p of simplePlan({ areas, lit: lampLit, walls: cutWalls, Clipper, circle: lampAt })) entries.push({ ...p, lift: simpleLift(p.share, 0.6, 1), tint: lampColor, fade: [lampAt.x, lampAt.y, lampAt.r], near: 1 });
// Reach and door glows (0.51.2).
const grid = simpleGrid({ rect, walls: cutWalls, g });
const near = nearness(grid, [...lit, ...lampLit], REACH.half * g, areas);
for (const e of entries) e.areaId = areas.indexOf(e.area) + 1;
const doors = walls.filter(w => w.kind === "open" || w.kind === "closed").map((w, i) => ({ id: `d${i}`, ...seg(w), open: w.kind === "open" ? 1 : 0 }));
const liftAt = (area, x, y) => { let l = 0; for (const e of entries) if (e.area === area) l += e.lift * near.at(x, y); return l > 0 ? { lift: l, tint: sunColor } : null; };
const glows = doorGlows({ areas, doors, liftAt, Clipper, g });
entries.push(...glows);
const planMs = performance.now() - t0;
check(glows.length > 0, `open doors glow into the rooms behind (${glows.length})`);
console.log(`${walls.length} walls: ${areas.length} areas in ${areaMs.toFixed(0)} ms; planned ${entries.length} lifts in ${planMs.toFixed(0)} ms`);
check(areaMs + planMs < 1000, "areas and lifts worked out quickly");
const buf = simpleBuffers(entries, triangulate);

const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? "playwright");
const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage();
const errors = [];
page.on("pageerror", e => errors.push(e.message));
page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
await page.route("http://test/**", route => {
  const path = new URL(route.request().url()).pathname;
  if (path === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" });
  const file = path === "/pixi.js" ? join(root, "node_modules/pixi.js/dist/pixi.min.js") : join(root, path);
  route.fulfill({ contentType: "text/javascript", body: fs.readFileSync(file) });
});
await page.goto("http://test/");
await page.addScriptTag({ url: "http://test/pixi.js" });
const S = 0.1, dark = [0.06, 0.07, 0.1];
const res = await page.evaluate(async ({ W, H, S, dark, buf, lit, lampLit, lampColor, sunColor, walls, near, nearRect }) => {
  const { SIMPLE_VERT, SIMPLE_FRAG, SIMPLE_SEE_FRAG, SIMPLE } = await import("http://test/scripts/bounce-simple.js");
  const w = Math.round(W * S), h = Math.round(H * S);
  const app = new PIXI.Application({ width: w, height: h, preserveDrawingBuffer: true, backgroundColor: 0 });
  const r = app.renderer;
  const nearTex = PIXI.Texture.fromBuffer(new Uint8Array(near.data), near.w, near.h, { scaleMode: PIXI.SCALE_MODES.NEAREST, alphaMode: PIXI.ALPHA_MODES.NPM });
  const stage = new PIXI.Container();
  stage.scale.set(S);
  const hex = c => (Math.round(c[0] * 255) << 16) | (Math.round(c[1] * 255) << 8) | Math.round(c[2] * 255);
  stage.addChild(new PIXI.Graphics().beginFill(hex(dark)).drawRect(0, 0, W, H).endFill());
  const geom = new PIXI.Geometry()
    .addAttribute("aVertexPosition", new Float32Array(buf.position), 2).addAttribute("aTint", new Float32Array(buf.tint), 3)
    .addAttribute("aLift", new Float32Array(buf.lift), 1).addAttribute("aFade", new Float32Array(buf.fade), 4).addAttribute("aFlags", new Float32Array(buf.flags), 4).addAttribute("aOwn", new Float32Array(buf.own), 4).addAttribute("aCap", new Float32Array(buf.cap), 1)
    .addIndex(buf.big ? new Uint32Array(buf.index) : new Uint16Array(buf.index));
  const shader = PIXI.Shader.from(SIMPLE_VERT, SIMPLE_FRAG, { uDark: new Float32Array(dark), uBright: new Float32Array([1, 1, 1]), uAdd: 0, uNear: nearTex, uNearRect: new Float32Array(nearRect), uNearSize: new Float32Array([near.w, near.h]), uNearAtlas: new Float32Array([near.w, near.h, 1]) });
  // Brightest wins, as in Foundry's illumination layer.
  const gl = r.gl;
  const mesh = new PIXI.Mesh(geom, shader);
  const max = new PIXI.State(); max.blend = true; max.blendMode = PIXI.BLEND_MODES.NORMAL;
  mesh.state = max;
  mesh.blendMode = PIXI.BLEND_MODES.NORMAL;
  class MaxMesh extends PIXI.Mesh { _render(renderer) { renderer.batch.flush(); gl.blendEquation(gl.MAX); gl.blendFunc(gl.ONE, gl.ONE); super._render(renderer); renderer.batch.flush(); gl.blendEquation(gl.FUNC_ADD); } }
  Object.setPrototypeOf(mesh, MaxMesh.prototype);
  stage.addChild(mesh);
  const g2 = new PIXI.Graphics();
  // Direct light on top (where it lands it outshines the lift).
  g2.beginFill(hex(sunColor));
  for (const p of lit) g2.drawPolygon(p);
  g2.endFill();
  stage.addChild(g2);
  const wl = new PIXI.Graphics().lineStyle(25, 0x000000, 1);
  for (const s of walls) wl.moveTo(s.ax, s.ay).lineTo(s.bx, s.by);
  stage.addChild(wl);
  const rt = PIXI.RenderTexture.create({ width: w, height: h });
  r.render(stage, { renderTexture: rt, clear: true });
  const px = r.extract.pixels(rt);
  const at = (x, y) => { const i = (Math.round(y * S) * w + Math.round(x * S)) * 4; return [px[i], px[i + 1], px[i + 2]].map(v => v / 255); };
  // The seeing mesh (0.51.1): same triangles, how much is seen (red).
  const seeRT = PIXI.RenderTexture.create({ width: w, height: h });
  const seeStage = new PIXI.Container(); seeStage.scale.set(S);
  seeStage.addChild(new PIXI.Mesh(geom, PIXI.Shader.from(SIMPLE_VERT, SIMPLE_SEE_FRAG, { uNear: nearTex, uNearRect: new Float32Array(nearRect), uNearSize: new Float32Array([near.w, near.h]), uNearAtlas: new Float32Array([near.w, near.h, 1]) })));
  r.render(seeStage, { renderTexture: seeRT, clear: true });
  const seePx = r.extract.pixels(seeRT);
  let seen = 0; for (let i = 0; i < seePx.length; i += 4) if (seePx[i] > 250) seen++;
  const canvas = r.extract.canvas(rt);
  return { png: canvas.toDataURL("image/png"), w, h, seen, px: [...px], wpx: w };
}, { W, H, S, dark, buf: { position: [...buf.position], tint: [...buf.tint], lift: [...buf.lift], fade: [...buf.fade], flags: [...buf.flags], own: [...buf.own], cap: [...buf.cap], index: [...buf.index], big: buf.index instanceof Uint32Array }, lit, lampLit, lampColor, sunColor, walls: cutWalls, near: { data: [...near.data], w: near.w, h: near.h }, nearRect: [rect.x, rect.y, grid.w * grid.cell, grid.h * grid.cell] });
// 0.51.6: the reach map never blends across a wall, even where the same area is on both sides (joined round the
// wall's end). One area, a wall down the middle from the top to 800; light lands left of 400. Just right of the wall
// the lift must be what's reached round its end (little), not half the lit side's.
const near2 = await (async () => {
  const R = { x: 0, y: 0, width: 1000, height: 1000 }, wall = [{ ax: 500, ay: 0, bx: 500, by: 800 }];
  const ar = simpleAreas({ rect: R, walls: wall, Clipper });
  const gr = simpleGrid({ rect: R, walls: ar.length ? wall : wall, g: 100 });
  const nr = nearness(gr, [[0, 0, 400, 0, 400, 1000, 0, 1000]], 200, ar);
  // As the second tile of an atlas (0.51.8: a reach map per light), the first one empty.
  const at2 = nearAtlas([new Uint8Array(nr.data.length), nr.data], gr);
  const ent = [{ polys: ar[0].polys, lift: 1 / 40, tint: [1, 1, 1], fade: [0, 0, 0, 0], near: 1, areaId: 1, tile: 1 }];
  const bf = simpleBuffers(ent, triangulate);
  return page.evaluate(async ({ bf, nr, rect, areas }) => {
    const { SIMPLE_VERT, SIMPLE_SEE_FRAG } = await import("http://test/scripts/bounce-simple.js");
    const r = new PIXI.Renderer({ width: 250, height: 250 });
    const tex = PIXI.Texture.fromBuffer(new Uint8Array(nr.data), nr.aw, nr.ah, { scaleMode: PIXI.SCALE_MODES.NEAREST, alphaMode: PIXI.ALPHA_MODES.NPM });
    const geom = new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array(bf.position), 2).addAttribute("aTint", new Float32Array(bf.tint), 3)
      .addAttribute("aLift", new Float32Array(bf.lift), 1).addAttribute("aFade", new Float32Array(bf.fade), 4).addAttribute("aFlags", new Float32Array(bf.flags), 4).addAttribute("aOwn", new Float32Array(bf.own), 4).addAttribute("aCap", new Float32Array(bf.cap), 1)
      .addIndex(new Uint16Array(bf.index));
    const st = new PIXI.Container(); st.scale.set(0.25);
    st.addChild(new PIXI.Mesh(geom, PIXI.Shader.from(SIMPLE_VERT, SIMPLE_SEE_FRAG, { uNear: tex, uNearRect: new Float32Array(rect), uNearSize: new Float32Array([nr.w, nr.h]), uNearAtlas: new Float32Array([nr.aw, nr.ah, nr.cols]) })));
    const rt = PIXI.RenderTexture.create({ width: 250, height: 250 });
    r.render(st, { renderTexture: rt, clear: true });
    const px = r.extract.pixels(rt);
    // The seeing shader gives lift × 40, clamped: compare raw lift via a dim lift instead.
    const at = (x, y) => px[(Math.floor(y / 4) * 250 + Math.floor(x / 4)) * 4] / 255;
    return { left: at(470, 100), right: at(530, 100), rightFar: at(700, 100) };
  }, { bf: { position: [...bf.position], tint: [...bf.tint], lift: [...bf.lift], fade: [...bf.fade], flags: [...bf.flags], own: [...bf.own], cap: [...bf.cap], index: [...bf.index] }, nr: { data: [...at2.data], w: nr.w, h: nr.h, aw: at2.w, ah: at2.h, cols: at2.cols }, rect: [0, 0, gr.w * gr.cell, gr.h * gr.cell], areas: ar.length });
})();
// 0.52.2: along a slanted wall with the same area round its end, no sawtooth of the other side's light: just past the
// wall the lift is the far side's (reached round the end), just before it the lit side's.
const slant = await (async () => {
  const R = { x: 0, y: 0, width: 1000, height: 1000 }, wall = [{ ax: 0, ay: 300, bx: 800, by: 580 }];
  const ar = simpleAreas({ rect: R, walls: wall, Clipper });
  const gr = simpleGrid({ rect: R, walls: wall, g: 100 });
  const nr = nearness(gr, [[0, 0, 1000, 0, 1000, 650, 0, 300]], 400, ar);
  const at2 = nearAtlas([nr.data], gr);
  const bf = simpleBuffers([{ polys: ar[0].polys, lift: 0.9 / 40, tint: [1, 1, 1], fade: [0, 0, 0, 0], near: 1, areaId: 1, tile: 0 }], triangulate);
  return page.evaluate(async ({ bf, nr, rect }) => {
    const { SIMPLE_VERT, SIMPLE_SEE_FRAG } = await import("http://test/scripts/bounce-simple.js");
    const r = new PIXI.Renderer({ width: 1000, height: 1000 });
    const tex = PIXI.Texture.fromBuffer(new Uint8Array(nr.data), nr.aw, nr.ah, { scaleMode: PIXI.SCALE_MODES.NEAREST, alphaMode: PIXI.ALPHA_MODES.NPM });
    const geom = new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array(bf.position), 2).addAttribute("aTint", new Float32Array(bf.tint), 3)
      .addAttribute("aLift", new Float32Array(bf.lift), 1).addAttribute("aFade", new Float32Array(bf.fade), 4).addAttribute("aFlags", new Float32Array(bf.flags), 4).addAttribute("aOwn", new Float32Array(bf.own), 4).addAttribute("aCap", new Float32Array(bf.cap), 1)
      .addIndex(new Uint16Array(bf.index));
    const st = new PIXI.Container();
    st.addChild(new PIXI.Mesh(geom, PIXI.Shader.from(SIMPLE_VERT, SIMPLE_SEE_FRAG, { uNear: tex, uNearRect: new Float32Array(rect), uNearSize: new Float32Array([nr.w, nr.h]), uNearAtlas: new Float32Array([nr.aw, nr.ah, nr.cols]) })));
    const rt = PIXI.RenderTexture.create({ width: 1000, height: 1000 });
    r.render(st, { renderTexture: rt, clear: true });
    const px = r.extract.pixels(rt);
    // A leak shows as a strip past the wall brighter than the same column a little deeper.
    let leak = 0, leakAt = 0, nearMin = 255;
    const v = (x, y) => px[(Math.round(y) * 1000 + x) * 4];
    for (let x = 60; x < 740; x += 3) {
      const yw = 300 + 0.35 * x, deep = v(x, yw + 40);
      for (let d = 2; d <= 30; d += 2) { const e = v(x, yw + d) - deep; if (e > leak) { leak = e; leakAt = x; } nearMin = Math.min(nearMin, v(x, yw - d)); }
    }
    return { leak, leakAt, nearMin };
  }, { bf: { position: [...bf.position], tint: [...bf.tint], lift: [...bf.lift], fade: [...bf.fade], flags: [...bf.flags], own: [...bf.own], cap: [...bf.cap], index: [...bf.index] }, nr: { data: [...at2.data], w: nr.w, h: nr.h, aw: at2.w, ah: at2.h, cols: at2.cols }, rect: [0, 0, gr.w * gr.cell, gr.h * gr.cell] });
})();
check(slant.leak < 15 && slant.nearMin > 200, `a slanted wall: no sawtooth of the lit side's lift past it, none of the far side's before it (${JSON.stringify(slant)})`);
// 0.53.4: never brighter than the light: a lamp's lift is capped at a share of its own light at each point (its bright
// zone, half that in its dim zone, fading at its edge). A 1000 px square, lift 0.4, cap 0.2, lamp at its middle with
// bright 200 and dim 400 px: 0.2 near the lamp, 0.1 in its dim zone, nothing past it; no cap: 0.4 everywhere.
{
  const sq = [[[0, 0, 1000, 0, 1000, 1000, 0, 1000]]];
  const mk = (cap, own) => simpleBuffers([{ polys: sq[0], lift: 0.4, tint: [1, 1, 1], fade: [0, 0, 0, 0], near: 0, own, cap }], triangulate);
  const bufs = [mk(0.2, [500, 500, 200, 400]), mk(0, [0, 0, 0, 0]), mk(0.2, [0, 0, 0, 0])].map(b => ({ position: [...b.position], tint: [...b.tint], lift: [...b.lift], fade: [...b.fade], flags: [...b.flags], own: [...b.own], cap: [...b.cap], index: [...b.index] }));
  const capRes = await page.evaluate(async bufs => {
    const { SIMPLE_VERT, SIMPLE_FRAG } = await import("http://test/scripts/bounce-simple.js");
    const r = new PIXI.Renderer({ width: 100, height: 100, preserveDrawingBuffer: true, backgroundAlpha: 1 });
    return bufs.map(b => {
      const geom = new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array(b.position), 2).addAttribute("aTint", new Float32Array(b.tint), 3)
        .addAttribute("aLift", new Float32Array(b.lift), 1).addAttribute("aFade", new Float32Array(b.fade), 4).addAttribute("aFlags", new Float32Array(b.flags), 4)
        .addAttribute("aOwn", new Float32Array(b.own), 4).addAttribute("aCap", new Float32Array(b.cap), 1).addIndex(new Uint16Array(b.index));
      const st = new PIXI.Container(); st.scale.set(0.1);
      st.addChild(new PIXI.Mesh(geom, PIXI.Shader.from(SIMPLE_VERT, SIMPLE_FRAG, { uDark: new Float32Array([0, 0, 0]), uBright: new Float32Array([1, 1, 1]), uAdd: 0, uNear: PIXI.Texture.WHITE, uNearRect: new Float32Array([0, 0, 1, 1]), uNearSize: new Float32Array([1, 1]), uNearAtlas: new Float32Array([1, 1, 1]) })));
      const rt = PIXI.RenderTexture.create({ width: 100, height: 100 });
      r.render(st, { renderTexture: rt, clear: true });
      const px = r.extract.pixels(rt), at = (x, y) => px[(Math.round(y / 10) * 100 + Math.round(x / 10)) * 4] / 255;
      return { near: at(550, 500), dim: at(800, 500), past: at(950, 500) };
    });
  }, bufs);
  const [c, none, flat] = capRes, close = (a, b) => Math.abs(a - b) < 0.03;
  check(close(c.near, 0.2) && close(c.dim, 0.1) && c.past < 0.02 && close(none.near, 0.4) && close(none.dim, 0.4) && close(flat.dim, 0.2),
    `never brighter than the light: a lamp's lift capped by its own light (bright zone, half in its dim zone, none past it); no cap as before; a directional light's even (${JSON.stringify(capRes)})`);
}
await browser.close();
check(!errors.length, `no shader or page errors (${errors.join(" | ")})`);
fs.writeFileSync(out, Buffer.from(res.png.split(",")[1], "base64"));
const at = (x, y) => { const i = (Math.round(y * S) * res.wpx + Math.round(x * S)) * 4; return res.px[i] / 255; };
const darkR = dark[0];
// The sealed room's middle: nothing.
const sealed = B.rooms.find(r => r.id === "sealed").outline;
const sc = sealed.reduce((a, [x, y]) => [a[0] + x / sealed.length, a[1] + y / sealed.length], [0, 0]);
check(Math.abs(at(sc[0] * g, sc[1] * g) - darkR) < 0.02, `sealed room stays dark (${at(sc[0] * g, sc[1] * g).toFixed(3)})`);
// Some lifted shade: somewhere the direct light doesn't reach, brighter than the dark.
let lifted = 0, shade = 0;
for (let y = 0; y < H; y += g) for (let x = 0; x < W; x += g) {
  const inLit = geo.pointInPolygons(lit, x + g / 2, y + g / 2);
  if (inLit) continue;
  shade++;
  if (at(x + g / 2, y + g / 2) > darkR + 0.05) lifted++;
}
check(lifted > shade * 0.15, `shade is lifted in much of the scene (${lifted} of ${shade} shaded squares)`);
check(res.seen > res.w * res.h * 0.2, `the seeing mesh marks the lifted areas fully seen (${res.seen} px)`);
check(near2.left > 0.6 && near2.right < 0.15, `the reach never blends across a wall with the same area round its end (just left ${near2.left?.toFixed(2)}, just right ${near2.right?.toFixed(2)})`);
console.log(`picture: ${out}`);
console.log(fails ? `${fails} FAILED, ${passes} passed` : `ALL ${passes} PASSED`);
process.exit(fails ? 1 : 0);
