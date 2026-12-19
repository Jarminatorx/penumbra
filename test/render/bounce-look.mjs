// Bounce look (not a pass / fail test): the user's directional-light test scene (an upright room, a turned room, a
// 5 ft pillar and a lower room, light travelling north-west at 45°), composed the way Foundry draws it (direct
// light softened, the fill blended brightest-wins, lit walls added), next to the Maya renders it's judged against.
// Writes one sheet of panels: no bounce, the defaults, Strength 2, and the floor tinted red.
// Run: node test/render/bounce-look.mjs [out.png]    (FACE=…, HEIGHT=…, FILL=…, CELLS=… to try values)
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as geo from "../../scripts/bounce-geometry.js";
import { parallelLitPolygon } from "../../scripts/directional-geometry.js";

const require = createRequire(import.meta.url);
const Clipper = require("clipper-lib");
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const out = process.argv[2] ?? "/tmp/penumbra-bounce-look.png";

// 20 × 20 squares of 100 px; shapes traced from the user's Foundry screenshots (squares).
const g = 100, N = 20, W = N * g, H = N * g;
const box = pts => pts.map(([x, y]) => [x * g, y * g]);
const shapes = [
  box([[11.4, 4.8], [16.3, 4.8], [16.3, 7.7], [11.4, 7.7]]),        // the upright room
  box([[4.2, 5.9], [9.0, 9.1], [6.9, 11.9], [2.3, 8.7]]),           // the turned room
  box([[15.3, 11.0], [15.9, 11.0], [15.9, 11.5], [15.3, 11.5]]),    // the 5 ft pillar
  box([[11.6, 14.9], [16.2, 14.9], [16.2, 19.5], [11.6, 19.5]])     // the lower room
];
// OPEN=1 (0.41): roofs off, and openings in the east walls of the upright and lower rooms (light comes in, as in
// the user's scene), to judge how rooms fill.
const open = !!Number(process.env.OPEN ?? 0);
const gaps = open ? [[0, 1, 5.6 * g, 6.9 * g], [3, 1, 16.0 * g, 18.4 * g]] : [];   // [shape, edge, from y, to y]
const walls = shapes.flatMap((p, si) => p.flatMap((a, i) => {
  const b = p[(i + 1) % p.length];
  const gap = gaps.find(([s, e]) => s === si && e === i);
  if (!gap) return [{ ax: a[0], ay: a[1], bx: b[0], by: b[1] }];
  return [{ ax: a[0], ay: a[1], bx: b[0], by: gap[2] }, { ax: a[0], ay: gap[3], bx: b[0], by: b[1] }];
}));
const rect = { x: 0, y: 0, width: W, height: H };
const lit = geo.directionalLitArea({ rect, toLight: 45, altitude: 45, floor: 0, pxPerUnit: g / 5, segments: walls, parallelLit: parallelLitPolygon, Clipper });

const env = k => (process.env[k] !== undefined ? Number(process.env[k]) : undefined);
const panels = [
  { label: "Bounce off", face: 0, fill: 0, room: 0 },
  { label: "Defaults (Strength 0.6)", strength: 0.6 },
  { label: "Strength 1.5", strength: 1.5 },
  { label: "Strength 1.5, red floor", strength: 1.5, tint: [1, 0.25, 0.2] }
];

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
// The light field's defaults (bounce.js FIELD_LOOK; kept in step by hand).
const look = { gain: 1, cap: 0.75, hue: 0.7, reach: 3, face: 1.25, faceHeight: 1, color: 0.5, room: 4, roomReach: 14, emit: 2.5 };   // bounce.js FIELD_LOOK, FIELD_EMIT
for (const [k, e] of [["face", "FACE"], ["faceHeight", "HEIGHT"], ["gain", "FILL"], ["reach", "REACH"], ["color", "COLOR"], ["room", "ROOM"], ["roomReach", "ROOMREACH"]]) if (env(e) !== undefined) look[k] = env(e);
console.log("look:", JSON.stringify(look));

const pngs = await page.evaluate(async ({ scale, W, H, g, lit, walls, shapes, panels, look, open, cells, dirs, blur, debug }) => {
  const { BounceField, fieldLightShader } = await import("http://test/scripts/bounce-field.js");
  const app = new PIXI.Application({ width: 16, height: 16, preserveDrawingBuffer: true });
  const r = app.renderer;
  const S = scale, w = W * S, h = H * S;   // output: 500 × 500 (SCALE=… for a closer look)
  const dark = [0.05, 0.05, 0.06], bright = [1, 1, 1];
  // Direct light at output size, softened like Soft Shadows' penumbra (a blur ~ the 6° angular size).
  const direct = PIXI.RenderTexture.create({ width: w, height: h });
  const gd = new PIXI.Graphics(); gd.scale.set(S);
  gd.beginFill(0xffffff); for (const p of lit) gd.drawPolygon(p); gd.endFill();
  gd.filters = [new PIXI.BlurFilter(5, 6)];
  const holder = new PIXI.Container(); holder.addChild(gd);
  r.render(holder, { renderTexture: direct, clear: true });
  const roofs = new PIXI.Graphics(); roofs.scale.set(S); roofs.beginFill(0xffffff); for (const p of shapes) roofs.drawPolygon(p.flat()); roofs.endFill();
  const roofRT = PIXI.RenderTexture.create({ width: w, height: h }); r.render(roofs, { renderTexture: roofRT, clear: true });
  const quad = new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array([0, 0, w, 0, w, h, 0, h]), 2)
    .addAttribute("aTextureCoord", new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2).addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
  const fillShader = fieldLightShader({ uPart: 0, uDark: new Float32Array(dark), uBright: new Float32Array(bright) });
  const wallShader = fieldLightShader({ uPart: 1, uDark: new Float32Array(dark), uBright: new Float32Array(bright) });
  const colShader = fieldLightShader({ uPart: 2 });
  const fillRT = PIXI.RenderTexture.create({ width: w, height: h }), wallRT = PIXI.RenderTexture.create({ width: w, height: h }), colRT = PIXI.RenderTexture.create({ width: w, height: h });
  const fillMesh = new PIXI.Mesh(quad, fillShader), wallMesh = new PIXI.Mesh(quad, wallShader);
  // Foundry: lights brightest-wins into the illumination (the fill too), lit walls added; × the floor.
  const comp = PIXI.Shader.from(`precision highp float; attribute vec2 aVertexPosition; attribute vec2 aTextureCoord; uniform mat3 projectionMatrix; uniform mat3 translationMatrix; varying vec2 vUv;
    void main() { vUv = aTextureCoord; gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0); }`,
    `precision highp float; varying vec2 vUv; uniform sampler2D uD; uniform sampler2D uF; uniform sampler2D uL; uniform sampler2D uR; uniform sampler2D uC; uniform vec3 uDark; uniform vec3 uFloor; uniform float uDebug; uniform float uOpen;
    void main() {
      float d = texture2D(uD, vUv).r;
      vec3 il = max(mix(uDark, vec3(1.0), d), texture2D(uF, vUv).rgb) + texture2D(uL, vUv).rgb;
      vec3 c = min(min(il, vec3(1.0)) * uFloor + texture2D(uC, vUv).rgb, vec3(1.0));
      if (texture2D(uR, vUv).r > 0.5 && uOpen < 0.5) c = vec3(0.0);
      if (uDebug > 0.5) c = texture2D(uF, vUv).rgb;
      gl_FragColor = vec4(c, 1.0);
    }`, { uD: direct, uF: fillRT, uL: wallRT, uC: colRT, uR: roofRT, uDebug: debug, uOpen: open ? 1 : 0, uDark: new Float32Array(dark), uFloor: new Float32Array([0.62, 0.62, 0.62]) });
  const compMesh = new PIXI.Mesh(quad, comp);
  const field = new BounceField(r, { x: 0, y: 0, width: W, height: H }, g, { texelsPerSquare: cells, maxSide: 4096, ...(blur ? { wallBlur: blur } : {}) });
  field.setWalls(walls.map(s => ({ ...s, block: 1 })));
  const res = [];
  for (const p of panels) {
    const k = p.strength ?? 0;
    const tint = p.tint ?? [1, 1, 1];
    field.setAlbedo(tint.map(v => 0.62 * v));
    field.clear();
    field.setWalls(walls.map(s => ({ ...s, block: 1 })));
    field.setReach(look.reach, g);
    field.setRoomReach(look.roomReach);
    field.setWallGlow((p.face ?? look.face) * (k ? 1 : 0), look.faceHeight, dirs);
    field.setEmission([{ kind: "flat", polygons: lit, color: [k * look.emit, k * look.emit, k * look.emit] }]);
    field.step(800);
    field.resolve(p.room ?? look.room);
    for (const [sh, rt, gain] of [[fillShader, fillRT, p.fill ?? look.gain], [wallShader, wallRT, 1], [colShader, colRT, look.color]]) {
      Object.assign(sh.uniforms, { uField: field.drawn, uWalls: field.walls, uWallMask: field.wallMask, uFieldTexel: field.texel, ...field.wallReading, uFar: field.far, uEmit: field.emissionFine, uShown: field.shown, uShownOn: sh === fillShader ? 1 : 0, uRoom: p.room ?? look.room, uGain: gain, uCap: look.cap, uHue: look.hue, uLiftExp: 1 });
      r.render(new PIXI.Mesh(quad, sh), { renderTexture: rt, clear: true });
    }
    comp.uniforms.uFloor = new Float32Array(tint.map(v => 0.62 * v));
    const rt = PIXI.RenderTexture.create({ width: w, height: h });
    r.render(compMesh, { renderTexture: rt, clear: true });
    const px = r.extract.pixels(rt); rt.destroy(true);
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    cv.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(px), w, h), 0, 0);
    res.push(cv.toDataURL("image/png"));
  }
  // One sheet, 2 × 2.
  const imgs = await Promise.all(res.map(s => new Promise(ok => { const i = new Image(); i.onload = () => ok(i); i.src = s; })));
  const cv = document.createElement("canvas"); cv.width = 2 * w; cv.height = 2 * (h + 20);
  const c = cv.getContext("2d"); c.fillStyle = "#111"; c.fillRect(0, 0, cv.width, cv.height);
  imgs.forEach((im, k) => { const x = (k % 2) * w, y = Math.floor(k / 2) * (h + 20) + 20; c.drawImage(im, x, y); c.fillStyle = "#ddd"; c.font = "14px sans-serif"; c.fillText(panels[k].label, x + 6, y - 5); });
  return cv.toDataURL("image/png");
}, { W, H, g, lit, walls, shapes, panels, look, open, cells: env("CELLS") ?? 2, dirs: env("DIRS") ?? 12, blur: env("BLUR") ?? 0, debug: env("DEBUGFILL") ?? 0, scale: env("SCALE") ?? 0.25 });
fs.writeFileSync(out, Buffer.from(pngs.split(",")[1], "base64"));
console.log(`look sheet: ${out}`);
await browser.close();
