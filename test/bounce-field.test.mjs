// Bounce as a light field (scripts/bounce-field.js, prototype): the big test scene (test/scenes/bounce-big.json)
// in headless Chromium with PIXI 7. Lit areas and walls come from the same stand-ins bounce-big.test.mjs uses.
// Checks: a sealed room gets nothing from outside; the directional light turned 1° at a time changes each
// room's bounce only a little (no pops); a door opening lets light through bit by bit; a lamp walked through
// the L room changes the bounce smoothly; a closed room fills, open ground thins; the cost per pass.
// Writes a contact sheet (same angles as bounce-big's, for comparison) and a door sequence.
// Run: node test/bounce-field.test.mjs [out.png]
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as geo from "../scripts/bounce-geometry.js";
import { parallelLitPolygon } from "../scripts/directional-geometry.js";
import { raySweep } from "./bounce-geometry.test.mjs";
import { bigWalls } from "./bounce-big.test.mjs";

const require = createRequire(import.meta.url);
const Clipper = require("clipper-lib");
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const B = JSON.parse(fs.readFileSync(join(here, "scenes/bounce-big.json"), "utf8"));
let fails = 0, passes = 0;
const check = (ok, msg) => { if (ok) passes++; else { fails++; console.log("FAIL", msg); } };
const out = process.argv[2] ?? "/tmp/penumbra-bounce-field.png";

const g = B.grid.size, W = B.squares[0] * g, H = B.squares[1] * g, ppu = g / B.grid.distance;
const rect = { x: 0, y: 0, width: W, height: H };
const walls = bigWalls();
const seg = ({ ax, ay, bx, by }) => ({ ax, ay, bx, by });
const lightWithTop = walls.filter(w => w.kind === "wall" || w.kind === "closed" || w.kind === "low");
const lightFull = walls.filter(w => w.kind === "wall" || w.kind === "closed").map(seg);
// What the field sees: walls that block light (a low wall lets half the bounce over it).
const fieldWalls = (list = walls) => list.filter(w => w.kind !== "open" && w.kind !== "window").map(w => ({ ...seg(w), block: w.kind === "low" ? 0.5 : 1 }));

function directionalLit(rotation) {
  const rot = rotation * Math.PI / 180, travel = { x: -Math.sin(rot), y: Math.cos(rot) };
  const toLight = Math.atan2(-travel.y, -travel.x) * 180 / Math.PI;
  return geo.directionalLitArea({ rect, toLight, altitude: B.lights.directional.altitude, floor: 0, pxPerUnit: ppu, segments: lightWithTop, parallelLit: parallelLitPolygon, Clipper });
}
const lamp = (p, segs = lightFull) => ({ kind: "lamp", polygons: [raySweep({ x: p.x * g, y: p.y * g }, segs, p.dim * g, 720)], x: p.x * g, y: p.y * g, bright: p.bright * g, dim: p.dim * g, color: [1, 0.85, 0.6] });
const sun = rotation => ({ kind: "flat", polygons: directionalLit(rotation), color: [1, 0.97, 0.9] });

// Rooms as texel masks (for per-room means), on the field's grid.
const roomPoly = id => B.rooms.find(r => r.id === id).outline.flatMap(([x, y]) => [x * g, y * g]);

// ---- Browser ----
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
await page.evaluate(async ({ W, H, g, cells, face }) => {
  const { BounceField, FIELD, fieldLightShader: FL } = await import("http://test/scripts/bounce-field.js");
  const app = new PIXI.Application({ width: 16, height: 16, preserveDrawingBuffer: true });
  const r = app.renderer;
  const field = new BounceField(r, { x: 0, y: 0, width: W, height: H }, g, cells ? { texelsPerSquare: cells, maxSide: 4096 } : {});
  field.setWallGlow(face, 1);
  // Read the field back (8-bit, × 2: it stays under about half the light landing).
  const READ = PIXI.Shader.from(`precision highp float; attribute vec2 aVertexPosition; attribute vec2 aTextureCoord; uniform mat3 projectionMatrix; uniform mat3 translationMatrix; varying vec2 vUv;
    void main() { vUv = aTextureCoord; gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0); }`,
    `precision highp float; varying vec2 vUv; uniform sampler2D uT; uniform float uK; void main() { gl_FragColor = vec4(min(texture2D(uT, vUv).rgb * uK, vec3(1.0)), 1.0); }`, { uT: field.texture, uK: 2 });
  const readRT = PIXI.RenderTexture.create({ width: field.w, height: field.h });
  const readMesh = new PIXI.Mesh(field.quad, READ);
  globalThis.T = {
    field, FIELD, FL, w: field.w, h: field.h, px: field.px, precise: field.precise,
    read(tex = field.texture, k = 2) {
      READ.uniforms.uT = tex; READ.uniforms.uK = k;
      r.render(readMesh, { renderTexture: readRT, clear: true });
      const px = r.extract.pixels(readRT);
      const v = new Float32Array(field.w * field.h);
      for (let i = 0; i < v.length; i++) v[i] = (px[i * 4] * 0.2126 + px[i * 4 + 1] * 0.7152 + px[i * 4 + 2] * 0.0722) / 255 / k;
      return [...v];
    },
    run(lights, walls, n) {
      if (walls) field.setWalls(walls);
      if (lights) field.setEmission(lights);
      const t0 = performance.now();
      field.step(n);
      r.gl.finish();
      return performance.now() - t0;
    },
    reset() { field.clear(); },
    // How it would look: a grey floor under the lighting, the direct light from E (where light lands), the
    // bounce drawn as Bounce draws it (fieldLightShader; brightest wins), a dark night ambient.
    look(scale = 0.1) {
      if (!this.lookMesh) {
        const sh = PIXI.Shader.from(`precision highp float; attribute vec2 aVertexPosition; attribute vec2 aTextureCoord; uniform mat3 projectionMatrix; uniform mat3 translationMatrix; varying vec2 vUv;
          void main() { vUv = aTextureCoord; gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0); }`,
          `precision highp float; varying vec2 vUv; uniform sampler2D uE; uniform sampler2D uL; uniform vec2 uSize;
          void main() {
            vec3 e = texture2D(uE, vUv).rgb; float direct = min(1.0, max(e.r, max(e.g, e.b)));
            vec3 dark = vec3(0.06, 0.07, 0.1);
            vec3 lit = max(mix(dark, vec3(1.0, 0.97, 0.9), direct), texture2D(uL, vUv).rgb);
            vec2 c = floor(vUv * uSize); float chk = mod(c.x + c.y, 2.0) < 0.5 ? 0.62 : 0.56;
            gl_FragColor = vec4(lit * vec3(chk, chk * 0.97, chk * 0.92), 1.0);
          }`, { uE: field.E, uL: PIXI.Texture.WHITE, uSize: new Float32Array([W / g, H / g]) });
        this.lightRT = PIXI.RenderTexture.create({ width: field.w, height: field.h });
        this.lightShader = FL({ uDark: new Float32Array([0.06, 0.07, 0.1]), uBright: new Float32Array([1, 1, 1]) });
        this.lightMesh = new PIXI.Mesh(field.quad, this.lightShader);
        this.lookMesh = new PIXI.Mesh(new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2).addAttribute("aTextureCoord", new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2).addIndex(new Uint16Array([0, 1, 2, 0, 2, 3])), sh);
      }
      this.lightShader.uniforms.uField = field.drawn;
      this.lightShader.uniforms.uWalls = field.walls;
      this.lightShader.uniforms.uWallMask = field.wallMask;
      this.lightShader.uniforms.uFieldTexel = field.texel;
      Object.assign(this.lightShader.uniforms, field.wallReading);
      r.render(this.lightMesh, { renderTexture: this.lightRT, clear: true });
      const w = Math.round(W * scale), h = Math.round(H * scale);
      this.lookMesh.scale.set(w, h);
      this.lookMesh.shader.uniforms.uL = this.lightRT;
      const rt = PIXI.RenderTexture.create({ width: w, height: h });
      r.render(this.lookMesh, { renderTexture: rt, clear: true });
      const px = r.extract.pixels(rt); rt.destroy(true);
      const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
      cv.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(px), w, h), 0, 0);
      return cv.toDataURL("image/png");
    }
  };
}, { W, H, g, cells: Number(process.env.FIELD_CELLS) || 0, face: Number(process.env.FACE ?? 1.25) });
const info = await page.evaluate(() => ({ w: T.w, h: T.h, px: T.px, precise: T.precise }));
console.log(`field: ${info.w} × ${info.h} texels (${info.px} px each), ${info.precise ? "half float" : "8-bit"}`);

const masks = {};
for (const r of B.rooms) {
  const poly = roomPoly(r.id), m = [];
  for (let j = 0; j < info.h; j++) for (let i = 0; i < info.w; i++) if (geo.pointInPolygon(poly, (i + 0.5) * info.px, (j + 0.5) * info.px)) m.push(j * info.w + i);
  masks[r.id] = m;
}
const mean = (v, idx) => idx.reduce((a, i) => a + v[i], 0) / Math.max(1, idx.length);
const roomMeans = v => Object.fromEntries(Object.entries(masks).map(([k, idx]) => [k, mean(v, idx)]));
const run = (lights, ws, n) => page.evaluate(([l, w, n]) => T.run(l, w, n), [lights, ws, n]);
const read = () => page.evaluate(() => T.read());
const reset = () => page.evaluate(() => T.reset());
const SETTLE = 1500, FRAME = 200;
const looks = [];
const look = async label => looks.push({ label, png: await page.evaluate(() => T.look()) });

// 1. The directional light at the contact sheet's angles (settled from dark each time).
const sheet = [];
let msPerPass = 0;
for (let rot = 0; rot < 360; rot += 45) {
  await reset();
  const ms = await run([sun(rot)], fieldWalls(), SETTLE);
  msPerPass = Math.max(msPerPass, ms / SETTLE);
  sheet.push({ label: `${rot}°`, lit: directionalLit(rot), v: await read() });
  if (rot % 90 === 45) await look(`directional ${rot}°`);
}
console.log(`cost: ${(msPerPass * 1000).toFixed(0)} µs per pass here (software GL; a GPU is far faster); ${FRAME} passes per update = ${(msPerPass * FRAME).toFixed(1)} ms`);

// 2. Sealed room: nothing from outside at any of those angles.
const sealed = Math.max(...sheet.map(s => mean(s.v, masks.sealed)));
check(sealed < 0.002, `sealed room: no bounce from the directional light (max mean ${sealed.toFixed(4)})`);

// 3. Turned 1° at a time (40°–130°), carrying on from the last field (as in play): each room changes a little.
{
  await reset();
  await run([sun(40)], fieldWalls(), SETTLE);
  // How much light lands in each room (its lit area), per degree.
  const litIn = rot => {
    const lit = directionalLit(rot), o = {};
    for (const r of B.rooms) o[r.id] = geo.clip("intersection", lit, [roomPoly(r.id)], Clipper).reduce((a, q) => a + Math.abs(geo.polygonArea(q)), 0) / (g * g);
    return o;
  };
  let prev = roomMeans(await read()), prevLit = litIn(40);
  const jumps = [], series = [];
  for (let rot = 41; rot <= 130; rot++) {
    await run([sun(rot)], null, FRAME);
    const now = roomMeans(await read()), lit = litIn(rot);
    series.push(now);
    for (const [id, v] of Object.entries(now)) {
      const p = prev[id], top = Math.max(v, p);
      // A jump: the room's bounce changing by much more than the light landing in it did (light pouring in
      // along a slit hall as the angle lines up is the light changing, not the bounce popping).
      const dl = Math.abs(lit[id] - prevLit[id]) / Math.max(lit[id], prevLit[id], 0.5);
      if (top > 0.01 && Math.abs(v - p) > 0.02 && Math.abs(v - p) / top > dl + 0.25) jumps.push(`${id} ${rot - 1}°→${rot}° ${p.toFixed(3)}→${v.toFixed(3)} (light ${prevLit[id].toFixed(1)}→${lit[id].toFixed(1)} sq)`);
    }
    prev = now; prevLit = lit;
  }
  check(jumps.length === 0, `directional light turned 1° at a time: each room's bounce changes no more than the light landing in it (+25%: light landing by a lit wall counts for more) (${jumps.length}: ${jumps.slice(0, 6).join("; ")})`);
  console.log(`rooms by angle (every 15°):\n${series.filter((_, i) => (i + 41) % 15 === 0).map((s, i) => `${String(45 + i * 15).padStart(3)}° ${Object.entries(s).map(([k, v]) => `${k} ${v.toFixed(3)}`).join("  ")}`).join("\n")}`);
}

// 4. A door opening: the cave lit inside by its lamp; its closed door swung open bit by bit (the door's wall
//    shortened from the hinge). Light outside the door grows step by step, starting from none.
{
  // The sealed room's lamp, a little stronger and nearer its door (so light reaches the doorway).
  const lampIn = { ...B.lights.points.find(p => p.id === "sealed"), y: 39, dim: 4, bright: 1.5 };
  // The sealed room's own door (the closed door nearest its lamp).
  let doorIdx = -1, best = Infinity;
  walls.forEach((w, k) => { if (w.kind !== "closed") return; const d = Math.hypot((w.ax + w.bx) / 2 - lampIn.x * g, (w.ay + w.by) / 2 - lampIn.y * g); if (d < best) { best = d; doorIdx = k; } });
  const door = walls[doorIdx];
  // Just outside the door: a few texels off its middle, on the side away from the lamp.
  const mx = (door.ax + door.bx) / 2, my = (door.ay + door.by) / 2;
  const nx = -(door.by - door.ay), ny = door.bx - door.ax, nl = Math.hypot(nx, ny);
  const side = Math.sign((lampIn.x * g - mx) * nx + (lampIn.y * g - my) * ny) || 1;
  const ox = mx - side * nx / nl * 2 * g, oy = my - side * ny / nl * 2 * g;
  const at = v => { const i = Math.floor(ox / info.px), j = Math.floor(oy / info.px); let s = 0, n = 0; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { s += v[(j + dj) * info.w + i + di]; n++; } return s / n; };
  const steps = [0, 0.25, 0.5, 0.75, 1], outside = [], frames = [];
  await reset();
  for (const open of steps) {
    const ws = walls.map((w, k) => (k !== doorIdx ? w : { ...w, bx: w.ax + (w.bx - w.ax) * (1 - open), by: w.ay + (w.by - w.ay) * (1 - open) }));
    const segs = ws.filter(w => w.kind === "wall" || w.kind === "closed").map(seg);
    await run([lamp(lampIn, segs)], fieldWalls(ws), open === 0 ? SETTLE : FRAME * 3);
    const v = await read();
    outside.push(at(v));
    frames.push({ label: `door ${Math.round(open * 100)}%`, lit: [], v, walls: ws });
    if (open === 0 || open === 0.5 || open === 1) await look(`door ${Math.round(open * 100)}%`);
  }
  const rising = outside.every((v, i) => i === 0 || v >= outside[i - 1] - 1e-4);
  check(outside[0] < 0.003 && outside.at(-1) > 0.005 && rising, `a door opening: no light outside while shut, more as it opens (${outside.map(v => v.toFixed(3)).join(" → ")})`);
  sheet.push(...frames);
}

// 5. A lamp walked through the L room into its far arm: the room's bounce changes smoothly.
{
  const path = [[63, 27], [60, 27], [57, 27], [53, 28], [53, 31], [53, 34], [53, 37], [53, 40]];
  await reset();
  const ls = [];
  for (const [x, y] of path) {
    await run([lamp({ x, y, dim: 6, bright: 2 })], fieldWalls(), ls.length ? FRAME * 2 : SETTLE);
    ls.push(mean(await read(), masks.L));
    if (ls.length === 1 || ls.length === path.length) await look(`lamp in the L room (${ls.length === 1 ? "east" : "far arm"})`);
  }
  const jumps = ls.slice(1).map((v, i) => Math.abs(v - ls[i]) / Math.max(v, ls[i], 1e-6));
  check(ls.every(v => v > 0.001) && Math.max(...jumps) < 0.35, `lamp walked through the L room: bounce all the way, no jumps (${ls.map(v => v.toFixed(3)).join(" → ")})`);
}

// 6. Enclosure without rooms: the same patch of light fills a closed room more than open ground.
{
  const patch = (cx, cy) => ({ kind: "flat", polygons: [[cx - g, cy - g, cx + g, cy - g, cx + g, cy + g, cx - g, cy + g]], color: [1, 1, 1] });
  const sealedRoom = B.rooms.find(r => r.id === "sealed").outline;
  const sx = sealedRoom.reduce((a, p) => a + p[0], 0) / sealedRoom.length * g, sy = sealedRoom.reduce((a, p) => a + p[1], 0) / sealedRoom.length * g;
  const ring = (v, cx, cy, d) => { let s = 0, n = 0; for (let a = 0; a < 16; a++) { const x = cx + d * Math.cos(a / 16 * 2 * Math.PI), y = cy + d * Math.sin(a / 16 * 2 * Math.PI); s += v[Math.floor(y / info.px) * info.w + Math.floor(x / info.px)]; n++; } return s / n; };
  await reset(); await run([patch(sx, sy)], fieldWalls(), SETTLE);
  const inRoom = ring(await read(), sx, sy, 2 * g);
  const ox = 8 * g, oy = 44 * g;   // open ground, south-west
  await reset(); await run([patch(ox, oy)], fieldWalls(), SETTLE);
  const open = ring(await read(), ox, oy, 2 * g);
  check(inRoom > 1.5 * open && open > 0, `a closed room fills, open ground thins: 2 squares from the same patch (room ${inRoom.toFixed(3)}, open ${open.toFixed(3)})`);
}
// 6b. The room layer (0.41): in a closed room it fills evenly (far from the patch about as much as near it), on open
//     ground it's next to nothing, and it never shows outside the room's walls.
{
  const patch = (cx, cy) => ({ kind: "flat", polygons: [[cx - g, cy - g, cx + g, cy - g, cx + g, cy + g, cx - g, cy + g]], color: [1, 1, 1] });
  const sealedRoom = B.rooms.find(r => r.id === "sealed").outline;
  const sx = sealedRoom.reduce((a, p) => a + p[0], 0) / sealedRoom.length * g, sy = sealedRoom.reduce((a, p) => a + p[1], 0) / sealedRoom.length * g;
  const xs = sealedRoom.map(p => p[0] * g), ys = sealedRoom.map(p => p[1] * g);
  const at = (v, x, y) => v[Math.floor(y / info.px) * info.w + Math.floor(x / info.px)];
  const readFar = () => page.evaluate(() => T.read(T.field.far, 2));
  await reset(); await run([patch(sx, sy)], fieldWalls(), SETTLE);
  const vr = await readFar();
  const near = at(vr, sx + 1.5 * g, sy), farIn = at(vr, Math.max(...xs) - 0.8 * g, Math.max(...ys) - 0.8 * g)   // (its north-west corner is cut off by a slanted wall outside: a closed place of its own);
  const outside = Math.max(at(vr, Math.min(...xs) - 0.5 * g, sy), at(vr, Math.max(...xs) + 0.5 * g, sy));
  const ox = 8 * g, oy = 44 * g;
  await reset(); await run([patch(ox, oy)], fieldWalls(), SETTLE);
  const vo = await readFar();
  const openFar = at(vo, ox + 3 * g, oy);
  check(near > 0.01 && farIn > 0.6 * near && openFar < 0.25 * farIn && outside < 0.1 * near,
    `room layer: a closed room fills evenly, open ground hardly, nothing through the walls (near ${near.toFixed(3)}, far corner ${farIn.toFixed(3)}, open ${openFar.toFixed(3)}, outside ${outside.toFixed(3)})`);
}
// 6c. A closed-off place no light reaches (0.46): a pillar a square across in a patch of light shows no bounce inside
//     (the spread leaked some in through its walls), and the light round it is untouched.
{
  const cx = 30 * g, cy = 44 * g, r = 0.5 * g;
  const pillar = [[cx - r, cy - r, cx + r, cy - r], [cx + r, cy - r, cx + r, cy + r], [cx + r, cy + r, cx - r, cy + r], [cx - r, cy + r, cx - r, cy - r]]
    .map(([ax, ay, bx, by]) => ({ ax, ay, bx, by, block: 1 }));
  const ring = [cx - 4 * g, cy - 4 * g, cx + 4 * g, cy - 4 * g, cx + 4 * g, cy + 4 * g, cx - 4 * g, cy + 4 * g];
  const hole = [cx - r, cy - r, cx + r, cy - r, cx + r, cy + r, cx - r, cy + r];
  // Light all round it, none inside: four strips round the pillar.
  const polys = [[cx - 4 * g, cy - 4 * g, cx + 4 * g, cy - 4 * g, cx + 4 * g, cy - r, cx - 4 * g, cy - r], [cx - 4 * g, cy + r, cx + 4 * g, cy + r, cx + 4 * g, cy + 4 * g, cx - 4 * g, cy + 4 * g],
    [cx - 4 * g, cy - r, cx - r, cy - r, cx - r, cy + r, cx - 4 * g, cy + r], [cx + r, cy - r, cx + 4 * g, cy - r, cx + 4 * g, cy + r, cx + r, cy + r]];
  await reset();
  await run([{ kind: "flat", polygons: polys, color: [1, 1, 1] }], [...fieldWalls(), ...pillar], SETTLE);
  const v = await page.evaluate(() => { T.field.resolve(1, 0.75, 1, 4); return T.read(T.field.shown, 2); });
  const at = (x, y) => v[Math.floor(y / info.px) * info.w + Math.floor(x / info.px)];
  const inside = at(cx, cy), out = at(cx + 2 * g, cy);
  check(inside < 0.002 && out > 0.05, `a closed-off pillar: nothing inside, the light round it kept (inside ${inside.toFixed(4)}, beside ${out.toFixed(3)})`);
}
// 6c' (0.50.3). The light mix scene's pillar (0.9 squares across, off the cell lines), its walls drawn after the lights
//     were fed (Foundry's order: on load, after a wall change): its closed place wasn't worked out until a light changed.
{
  const cx = 30 * g, cy = 44.5 * g, r = 0.45 * g;
  const pillar = [[cx - r, cy - r, cx + r, cy - r], [cx + r, cy - r, cx + r, cy + r], [cx + r, cy + r, cx - r, cy + r], [cx - r, cy + r, cx - r, cy - r]]
    .map(([ax, ay, bx, by]) => ({ ax, ay, bx, by, block: 1 }));
  const R = 4 * g;
  const polys = [[cx - R, cy - R, cx + R, cy - R, cx + R, cy - r, cx - R, cy - r], [cx - R, cy + r, cx + R, cy + r, cx + R, cy + R, cx - R, cy + R],
    [cx - R, cy - r, cx - r, cy - r, cx - r, cy + r, cx - R, cy + r], [cx + r, cy - r, cx + R, cy - r, cx + R, cy + r, cx + r, cy + r]];
  await reset();
  // In Foundry's order (fieldTick): the lights fed first, then the walls changed (the pillar drawn), nothing fed after.
  await run([{ kind: "flat", polygons: polys, color: [1, 1, 1] }], fieldWalls(), 0);
  await run(null, [...fieldWalls(), ...pillar], SETTLE);
  const v = await page.evaluate(() => { T.field.resolve(1, 0.75, 1, 4); return T.read(T.field.shown, 2); });
  const at = (x, y) => v[Math.floor(y / info.px) * info.w + Math.floor(x / info.px)];
  let most = 0;
  for (const [dx, dy] of [[0, 0], [-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]]) most = Math.max(most, at(cx + dx * g, cy + dy * g));
  const out = at(cx + 2 * g, cy);
  check(most < 0.002 && out > 0.05, `an off-grid pillar (0.9 squares): nothing inside, the light round it kept (inside up to ${most.toFixed(4)}, beside ${out.toFixed(3)})`);
}
// 6c'' (0.50.4). That pillar's dark place, as fine as the wall lines: nothing past its walls (it leaked round corners: a
//      dark blob outside the pillar in the light mix scene).
{
  const cx = 30 * g, cy = 44.5 * g, r = 0.45 * g;
  const res = await page.evaluate(({ cx, cy, r, g }) => {
    const f = T.field, rr = f.renderer, tex = f.showShader.uniforms.uDarkFine;
    if (!tex || tex === PIXI.Texture.EMPTY) return { none: true };
    const W = f.lineScale * f.w, H = f.lineScale * f.h, rt = PIXI.RenderTexture.create({ width: W, height: H });
    rr.render(new PIXI.Sprite(tex), { renderTexture: rt, clear: true });
    const px = rr.extract.pixels(rt); rt.destroy(true);
    const fpx = f.px / f.lineScale;
    let inside = 0, insideN = 0, outside = 0;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const x = (i + 0.5) * fpx, y = (j + 0.5) * fpx, d = Math.max(Math.abs(x - cx), Math.abs(y - cy));
      const dark = px[(j * W + i) * 4] > 127;
      if (d < r - 0.1 * g) { insideN++; if (dark) inside++; }
      else if (d > r + 0.1 * g && d < r + 1.5 * g && dark) outside++;
    }
    return { inside: inside / Math.max(1, insideN), outside };
  }, { cx, cy, r, g });
  check(!res.none && res.inside > 0.95 && res.outside === 0, `the pillar's fine dark mask stays inside its walls (inside ${((res.inside ?? 0) * 100).toFixed(0)}% dark, ${res.outside} fine cells dark outside)`);
}
// 6e (0.50.4). Light right up to the scene's edge: light landing everywhere on open ground fills the edge as much as the
//     middle (the edge counted as dark: a soft dark border round the whole scene).
// 6f (0.50.4). A slanted wall through a field cell's centre (2.5 cells a square: Quality 4) isn't a closed place of one
//     cell (it was cut off from all four neighbours and, with no light sampled in it, shown as a dark blob by the wall).
{
  const res = await page.evaluate(({ g }) => {
    const r = T.field.renderer, W = 20 * g, H = 16 * g;
    const readFill = f => {
      const rt = PIXI.RenderTexture.create({ width: f.w, height: f.h });
      r.render(new PIXI.Sprite(f.drawn), { renderTexture: rt, clear: true });
      const px = r.extract.pixels(rt); rt.destroy(true);
      return (i, j) => px[(j * f.w + i) * 4] / 255;
    };
    const all = [0, 0, W, 0, W, H, 0, H];
    const f = new T.field.constructor(r, { x: 0, y: 0, width: W, height: H }, g, { texelsPerSquare: 2.5 });
    f.setWalls([]);
    f.setEmission([{ kind: "flat", polygons: [all], color: [0.3, 0.3, 0.3] }]);
    f.step(1500);
    const at = readFill(f), mid = at(f.w >> 1, f.h >> 1), edge = Math.min(at(0, f.h >> 1), at(f.w - 1, f.h >> 1), at(f.w >> 1, 0), at(f.w >> 1, f.h - 1), at(0, 0));
    // The wall from (2.5, 2.5) cells, slope ½: through the centre of cell (4, 3).
    const p = f.px, wall = { ax: 2.5 * p, ay: 2.5 * p, bx: 26.5 * p, by: 14.5 * p, block: 1 };
    f.setWalls([wall]);
    f.setEmission([{ kind: "flat", polygons: [all], color: [1, 1, 1] }]);
    const places = f.places.members.size, dark = !!f.dark;
    f.destroy();
    // The light mix scene's pillar at 2.5 cells a square (0.50.4 let the light round it into its core: a fine cell on its
    // wall line blurred in), light all round it: nothing inside, in the fill as shown or the lit walls' glow.
    const S = 24 * g, T2 = 18 * g, cx = 10 * g, cy = 5.5 * g, h = 0.45 * g;
    const p2 = new T.field.constructor(r, { x: 0, y: 0, width: S, height: T2 }, g, { texelsPerSquare: 2.5 });
    const sq = [[cx - h, cy - h], [cx + h, cy - h], [cx + h, cy + h], [cx - h, cy + h]];
    p2.setWallGlow(1.25, 1);
    p2.setWalls(sq.map((a, i) => ({ ax: a[0], ay: a[1], bx: sq[(i + 1) % 4][0], by: sq[(i + 1) % 4][1], block: 1 })));
    p2.setEmission([{ kind: "flat", polygons: [[0, 0, S, 0, S, cy - h, 0, cy - h], [0, cy + h, S, cy + h, S, T2, 0, T2], [0, cy - h, cx - h, cy - h, cx - h, cy + h, 0, cy + h], [cx + h, cy - h, S, cy - h, S, cy + h, cx + h, cy + h]], color: [1, 1, 1] }]);
    p2.step(400); p2.resolve(1, 0.75, 1, 4);
    const fine = (tex, scale = 1) => {
      const Wf = p2.lineScale * p2.w, Hf = p2.lineScale * p2.h, rt = PIXI.RenderTexture.create({ width: Wf, height: Hf });
      r.render(new PIXI.Sprite(tex), { renderTexture: rt, clear: true });
      const px = r.extract.pixels(rt); rt.destroy(true);
      const fp = p2.px / p2.lineScale;
      let most = 0;
      for (let j = 0; j < Hf; j++) for (let i = 0; i < Wf; i++) if (Math.max(Math.abs((i + 0.5) * fp - cx), Math.abs((j + 0.5) * fp - cy)) < h - 0.05 * g) most = Math.max(most, px[(j * Wf + i) * 4] * scale);
      return most;
    };
    const lw = T.FL({ uPart: 2, uGain: 1, uHue: 0, uWalls: p2.walls, uWallMask: p2.wallMask, uFieldTexel: p2.texel, ...p2.wallReading });
    const Wf = p2.lineScale * p2.w, Hf = p2.lineScale * p2.h;
    const quad = new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array([0, 0, Wf, 0, Wf, Hf, 0, Hf]), 2).addAttribute("aTextureCoord", new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2).addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
    const lwRT = PIXI.RenderTexture.create({ width: Wf, height: Hf });
    r.render(new PIXI.Mesh(quad, lw), { renderTexture: lwRT, clear: true });
    const coreShown = fine(p2.shown), coreGlow = fine(lwRT);
    lwRT.destroy(true); p2.destroy();
    return { mid, edge, places, dark, coreShown, coreGlow };
  }, { g });
  check(res.edge > 0.9 * res.mid && res.mid > 0.05, `light fills right up to the scene's edge (edge ${res.edge.toFixed(3)}, middle ${res.mid.toFixed(3)})`);
  check(res.places === 1 && !res.dark, `a slanted wall through a cell's centre closes off nothing (${res.places} places, dark ${res.dark})`);
  check(res.coreShown === 0 && res.coreGlow === 0, `a pillar at 2.5 cells a square stays pure black inside (fill as shown ${res.coreShown}, lit walls ${res.coreGlow}, of 255)`);
}
// 6g (0.50.6). A light's lit area with a hole (a finite wall's shadow out in the open: Clipper gives it as a path of
//     its own): no light lands in the hole, and a closed place in the hole stays dark.
{
  const res = await page.evaluate(({ g }) => {
    const r = T.field.renderer, W = 20 * g, H = 16 * g;
    const f = new T.field.constructor(r, { x: 0, y: 0, width: W, height: H }, g, { texelsPerSquare: 2 });
    const sq = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];
    const box = [[9.5, 7.5], [10.5, 7.5], [10.5, 8.5], [9.5, 8.5]].map(([x, y]) => [x * g, y * g]);
    f.setWalls(box.map((a, i) => ({ ax: a[0], ay: a[1], bx: box[(i + 1) % 4][0], by: box[(i + 1) % 4][1], block: 1 })));
    f.setEmission([{ kind: "flat", polygons: [sq(0, 0, W, H), sq(6 * g, 4 * g, 14 * g, 12 * g)], color: [1, 1, 1] }]);
    const rt = PIXI.RenderTexture.create({ width: f.w, height: f.h });
    r.render(new PIXI.Sprite(f.E), { renderTexture: rt, clear: true });
    const px = r.extract.pixels(rt); rt.destroy(true);
    const at = (x, y) => px[(Math.floor(y / f.px) * f.w + Math.floor(x / f.px)) * 4] / 255;
    const out = { hole: at(8 * g, 6 * g), lit: at(2 * g, 2 * g), dark: (f.darkInfo ?? []).some(d => d.dark && d.cells === 4) };
    f.destroy();
    return out;
  }, { g });
  check(res.hole === 0 && res.lit > 0.9 && res.dark, `a light's hole gets no light, and a pillar in it stays dark (hole ${res.hole}, lit ${res.lit.toFixed(2)}, pillar dark ${res.dark})`);
}
// 6i (0.50.10). A light with a shape of its own inside its polygon (a spotlight's beam) lands as that shape: here a
//     "beam" lit on the right half of its square only. The pool used to land flat out to its edge.
{
  const res = await page.evaluate(({ g }) => {
    const r = T.field.renderer, W = 20 * g, H = 16 * g;
    const f = new T.field.constructor(r, { x: 0, y: 0, width: W, height: H }, g, { texelsPerSquare: 2 });
    f.setWalls([]);
    const sq = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];
    const potential = { key: "test-half", glsl: "uniform float uHalf;\nfloat penumbraPotential(vec2 uv) { return uv.x > uHalf ? 1.0 : 0.0; }\n", uniforms: { uHalf: 0.5 }, rect: [4 * g, 4 * g, 8 * g, 8 * g] };
    f.setEmission([{ kind: "flat", polygons: [sq(4 * g, 4 * g, 12 * g, 12 * g)], color: [1, 1, 1], potential }]);
    const rt = PIXI.RenderTexture.create({ width: f.w, height: f.h });
    r.render(new PIXI.Sprite(f.E), { renderTexture: rt, clear: true });
    const px = r.extract.pixels(rt); rt.destroy(true);
    const at = (x, y) => px[(Math.floor(y / f.px) * f.w + Math.floor(x / f.px)) * 4] / 255;
    const out = { left: at(5 * g, 8 * g), right: at(11 * g, 8 * g), outside: at(14 * g, 8 * g) };
    f.destroy();
    return out;
  }, { g });
  check(res.left < 0.02 && res.right > 0.9 && res.outside < 0.02, `a spotlight's beam lands as its shape, not flat over its pool (${JSON.stringify(res)})`);
}
// 6h (0.50.7). The light mix pillar at Quality 5 (3 cells a square), light right up to its walls (the lit area's edge on
//     them): a sample point lying on a wall found the light outside, and the core went grey (the user's diagnose).
{
  const res = await page.evaluate(({ g }) => {
    const r = T.field.renderer, W = 24 * g, H = 18 * g;
    const f = new T.field.constructor(r, { x: 0, y: 0, width: W, height: H }, g, { texelsPerSquare: 3 });
    const cx = 10 * g, cy = 5.5 * g, h = 0.45 * g;
    const sq = [[cx - h, cy - h], [cx + h, cy - h], [cx + h, cy + h], [cx - h, cy + h]];
    f.setWalls(sq.map((a, i) => ({ ax: a[0], ay: a[1], bx: sq[(i + 1) % 4][0], by: sq[(i + 1) % 4][1], block: 1 })));
    // Lit right up to its walls, the lit edges a hair inside them (Clipper rounds to 0.01 px), each side in turn.
    const e = 0.01, out = [];
    for (const poly of [[0, cy + h - e, W, cy + h - e, W, H, 0, H], [0, 0, W, 0, W, cy - h + e, 0, cy - h + e], [0, 0, cx - h + e, 0, cx - h + e, H, 0, H], [cx + h - e, 0, W, 0, W, H, cx + h - e, H]]) {
      f.setEmission([{ kind: "flat", polygons: [poly], color: [1, 1, 1] }]);
      out.push(...(f.darkInfo ?? []).filter(d => d.cells === 6));
    }
    const info = out;
    f.destroy();
    return info;
  }, { g });
  check(res.length === 4 && res.every(d => d.dark), `the pillar at 3 cells a square, light right up to each wall in turn: dark inside (${JSON.stringify(res)})`);
}
// 6d (0.48). Soft Shadows' overlay lift drawn as a mesh in world coordinates (per overlay pixel): the same as the lum texture.
{
  const res = await page.evaluate(() => {
    const f = T.field, r = f.renderer;
    const rt = PIXI.RenderTexture.create({ width: f.w, height: f.h });
    const holder = new PIXI.Container(); holder.scale.set(1 / f.px); holder.addChild(f.liftDisplay);
    r.render(holder, { renderTexture: rt, clear: true });
    holder.removeChild(f.liftDisplay);
    const a = T.read(rt, 1), b = T.read(f.lum, 1);
    rt.destroy(true);
    let sa = 0, sb = 0, d = 0;
    for (let i = 0; i < a.length; i++) { sa += a[i]; sb += b[i]; d = Math.max(d, Math.abs(a[i] - b[i])); }
    return { ma: sa / a.length, mb: sb / b.length, d };
  });
  check(res.mb > 0.001 && Math.abs(res.ma - res.mb) < 0.1 * res.mb, `the overlay's lift drawn per pixel matches its texture (mean ${res.ma.toFixed(4)} vs ${res.mb.toFixed(4)}, most apart ${res.d.toFixed(3)})`);
}
// 7. Lit walls (0.35): a long slanted wall, light landing on one side of it only (and a strip of shade beside it).
//    The glow is on the lit side, fading out from the wall; nothing on the dark side; even along the wall (no teeth
//    from its stair-steps); the strip of shade at its foot is lifted by the wall's lit face beyond it.
{
  const res = await page.evaluate(({ g, dbg }) => { globalThis.DEBUG_DARK = dbg;
    const r = T.field.renderer, f2 = new T.field.constructor(r, { x: 0, y: 0, width: 24 * g, height: 24 * g }, g, { texelsPerSquare: 4, maxSide: 4096 });
    // The wall: from (4, 20) to (20, 6) squares (about 41° off level).
    const A = [4 * g, 20 * g], Bp = [20 * g, 6 * g];
    f2.setWalls([{ ax: A[0], ay: A[1], bx: Bp[0], by: Bp[1], block: 1 }]);
    // Light on its south-east side only (a big polygon bounded by the wall), less a strip at its foot a square deep
    // and about 0.65 squares along (a 5 ft pillar's shadow reaching the wall).
    const t0 = 0.3, t1 = 0.33, P = t => [A[0] + (Bp[0] - A[0]) * t, A[1] + (Bp[1] - A[1]) * t];
    const nx = (Bp[1] - A[1]), ny = -(Bp[0] - A[0]), nl = Math.hypot(nx, ny), n = [nx / nl, ny / nl];   // the lit side's normal
    const far = 30 * g, off = (p, d) => [p[0] + n[0] * d, p[1] + n[1] * d];
    const s0 = P(t0), s1 = P(t1);
    const lit = [A, s0, off(s0, g), off(s1, g), s1, Bp, off(Bp, far), off(A, far)].flat();
    f2.setEmission([{ kind: "flat", polygons: [lit], color: [1, 1, 1] }]);
    f2.setWallGlow(1.25, 1, 24);
    // Read lit walls as drawn (÷ smoothed openness): part 2 with gain 1, no hue = the glow's brightness.
    const sh = T.FL({ uPart: 2, uGain: 1, uHue: 0, uWalls: f2.walls, uWallMask: f2.wallMask, uFieldTexel: f2.texel, ...f2.wallReading });
    const S = 0.2, w = 24 * g * S, h = 24 * g * S;
    const quad = new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array([0, 0, w, 0, w, h, 0, h]), 2)
      .addAttribute("aTextureCoord", new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2).addIndex(new Uint16Array([0, 1, 2, 0, 2, 3]));
    const rt = PIXI.RenderTexture.create({ width: w, height: h });
    r.render(new PIXI.Mesh(quad, sh), { renderTexture: rt, clear: true });
    const px = r.extract.pixels(rt);
    const at = (x, y) => { const i = Math.floor(y * S) * w + Math.floor(x * S); return px[i * 4] / 255; };
    const along = (t, d) => { const p = P(t); return at(p[0] + n[0] * d, p[1] + n[1] * d); };
    const prof = [0.15, 0.5, 1, 2, 4].map(d => along(0.7, d * g));
    const darkList = [0.2, 0.4, 0.6, 0.8].flatMap(t => [0.15, 0.5, 1].map(d => along(t, -d * g))); if (globalThis.DEBUG_DARK) console.log(JSON.stringify(darkList)); const dark = Math.max(...darkList);
    const line = []; for (let t = 0.45; t <= 0.85; t += 0.005) line.push(along(t, 0.4 * g));
    const mean = line.reduce((a, b) => a + b, 0) / line.length, sd = Math.sqrt(line.reduce((a, b) => a + (b - mean) ** 2, 0) / line.length);
    const strip = along((t0 + t1) / 2, 0.5 * g);
    f2.destroy(); rt.destroy(true);
    return { prof, dark, darkList, mean, cv: sd / Math.max(mean, 1e-6), strip };
  }, { g, dbg: !!process.env.DEBUG_DARK });
  if (process.env.DEBUG_DARK) console.log(JSON.stringify(res.darkList.map(v => +v.toFixed(3))));
  console.log(`lit walls: out from the wall (0.15, 0.5, 1, 2, 4 squares) ${res.prof.map(v => v.toFixed(3)).join(" ")}; dark side max ${res.dark.toFixed(3)}; along the wall ${res.mean.toFixed(3)} ± ${(res.cv * 100).toFixed(1)}%; shade strip ${res.strip.toFixed(3)}`);
  // No dip at the foot (the dark gap between a wall and its glow): brightest there, never rising outward.
  check(res.prof[0] > 0.25 && res.prof[0] >= 0.98 * Math.max(...res.prof) && res.prof.every((v, i) => i === 0 || v <= res.prof[i - 1] + 1e-3) && res.prof[4] < 0.25 * res.prof[0],
    `lit walls: a glow on the lit side, brightest right at the wall's foot (no gap), fading out (${res.prof.map(v => v.toFixed(3)).join(" → ")})`);
  check(res.dark < 0.01, `lit walls: nothing on the wall's dark side (max ${res.dark.toFixed(3)})`);
  check(res.cv < 0.06, `lit walls: even along a slanted wall, no teeth (± ${(res.cv * 100).toFixed(1)}%)`);
  check(res.strip > 0.3 * res.mean, `lit walls: a strip of shade at a lit wall's foot is lifted by the lit face beside it (${res.strip.toFixed(3)} vs ${res.mean.toFixed(3)} in the open)`);
}
// How it would look (night, a grey floor): the looks above, in a sheet.
{
  const lookOut = out.replace(/\.png$/, "-look.png");
  const png = await page.evaluate(async looks => {
    const imgs = await Promise.all(looks.map(l => new Promise(res => { const i = new Image(); i.onload = () => res(i); i.src = l.png; })));
    const w = imgs[0].width, h = imgs[0].height, cols = 3;
    const cv = document.createElement("canvas"); cv.width = cols * w; cv.height = Math.ceil(imgs.length / cols) * (h + 18);
    const c = cv.getContext("2d"); c.fillStyle = "#111"; c.fillRect(0, 0, cv.width, cv.height);
    imgs.forEach((im, k) => { const x = (k % cols) * w, y = Math.floor(k / cols) * (h + 18) + 18; c.drawImage(im, x, y); c.fillStyle = "#ddd"; c.font = "13px sans-serif"; c.fillText(looks[k].label, x + 4, y - 4); });
    return cv.toDataURL("image/png");
  }, looks);
  fs.writeFileSync(lookOut, Buffer.from(png.split(",")[1], "base64"));
  console.log(`look sheet: ${lookOut}`);
}
// 6c''' (0.50.31). With another dark place that has no shape of its own (four walls crossing like a "#", not meeting at
//      their ends) elsewhere, the pillar's mask is still its shape: only the shapeless place is grown (it made every
//      pillar's mask grow from its cells: dark blobs outside pillars in the user's scene). Walls are now cut where they
//      cross, so the "#" has a shape too.
{
  const cx = 30 * g, cy = 44.5 * g, r = 0.45 * g;
  const pillar = [[cx - r, cy - r, cx + r, cy - r], [cx + r, cy - r, cx + r, cy + r], [cx + r, cy + r, cx - r, cy + r], [cx - r, cy + r, cx - r, cy - r]]
    .map(([ax, ay, bx, by]) => ({ ax, ay, bx, by, block: 1 }));
  const hx = 50 * g, hy = 20 * g, s = 0.6 * g, e = 1.2 * g;
  const hash = [[hx - e, hy - s, hx + e, hy - s], [hx - e, hy + s, hx + e, hy + s], [hx - s, hy - e, hx - s, hy + e], [hx + s, hy - e, hx + s, hy + e]]
    .map(([ax, ay, bx, by]) => ({ ax, ay, bx, by, block: 1 }));
  const R = 4 * g;
  const polys = [[cx - R, cy - R, cx + R, cy - R, cx + R, cy - r, cx - R, cy - r], [cx - R, cy + r, cx + R, cy + r, cx + R, cy + R, cx - R, cy + R],
    [cx - R, cy - r, cx - r, cy - r, cx - r, cy + r, cx - R, cy + r], [cx + r, cy - r, cx + R, cy - r, cx + R, cy + r, cx + r, cy + r]];
  await reset();
  await run([{ kind: "flat", polygons: polys, color: [1, 1, 1] }], [...fieldWalls(), ...pillar, ...hash], SETTLE);
  const res = await page.evaluate(({ cx, cy, r, g, hx, hy, s }) => {
    const f = T.field, rr = f.renderer, tex = f.showShader.uniforms.uDarkFine;
    if (!tex || tex === PIXI.Texture.EMPTY) return { none: true };
    const W = f.lineScale * f.w, H = f.lineScale * f.h, rt = PIXI.RenderTexture.create({ width: W, height: H });
    rr.render(new PIXI.Sprite(tex), { renderTexture: rt, clear: true });
    const px = rr.extract.pixels(rt); rt.destroy(true);
    const fpx = f.px / f.lineScale;
    let outside = 0, hashDark = 0;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const x = (i + 0.5) * fpx, y = (j + 0.5) * fpx, dark = px[(j * W + i) * 4] > 127;
      const d = Math.max(Math.abs(x - cx), Math.abs(y - cy));
      if (d > r + 0.1 * g && d < r + 1.5 * g && dark) outside++;
      if (Math.max(Math.abs(x - hx), Math.abs(y - hy)) < s - 0.15 * g && dark) hashDark++;
    }
    return { outside, hashDark, info: (f.darkInfo ?? []).map(d => d.shape) };
  }, { cx, cy, r, g, hx, hy, s });
  check(!res.none && res.outside === 0 && res.hashDark > 0 && res.info.length >= 2 && res.info.every(v => v !== null), `a shapeless dark place elsewhere: the pillar's mask still stays inside (${res.outside} fine cells dark outside; the "#" middle dark: ${res.hashDark}; shapes ${JSON.stringify(res.info)})`);
}
await browser.close();

// Contact sheet: lit areas yellow, the field blue (as bounce-big's sheet: areas blue by lift).
try {
  const b2 = await chromium.launch();
  const p2 = await b2.newPage();
  const png = await p2.evaluate(({ frames, walls, W, H, w, h, px }) => {
    const sc = 0.12, cols = 4, fw = W * sc, fh = H * sc;
    const cv = document.createElement("canvas"); cv.width = cols * fw; cv.height = Math.ceil(frames.length / cols) * (fh + 18);
    const c = cv.getContext("2d");
    c.fillStyle = "#111"; c.fillRect(0, 0, cv.width, cv.height);
    frames.forEach((f, k) => {
      const ox = (k % cols) * fw, oy = Math.floor(k / cols) * (fh + 18) + 18;
      // The field as an image, smoothly stretched.
      const fc = document.createElement("canvas"); fc.width = w; fc.height = h;
      const id = fc.getContext("2d").createImageData(w, h);
      for (let i = 0; i < w * h; i++) { const v = Math.min(1, f.v[i] * 2.2); id.data[i * 4] = 34 + 46 * v; id.data[i * 4 + 1] = 34 + 126 * v; id.data[i * 4 + 2] = 34 + 221 * v; id.data[i * 4 + 3] = 255; }
      fc.getContext("2d").putImageData(id, 0, 0);
      c.save(); c.translate(ox, oy); c.scale(sc, sc);
      c.imageSmoothingEnabled = true; c.drawImage(fc, 0, 0, w * px, h * px);
      const path = p => { c.beginPath(); for (let i = 0; i < p.length; i += 2) (i ? c.lineTo : c.moveTo).call(c, p[i], p[i + 1]); c.closePath(); };
      c.fillStyle = "rgba(255,200,80,0.45)"; for (const p of f.lit) { path(p); c.fill("evenodd"); }
      for (const wl of f.walls ?? walls) {
        c.strokeStyle = { wall: "#eee", window: "#5cf", open: "#5f5", closed: "#f55", low: "#fa0" }[wl.kind] ?? "#eee";
        c.lineWidth = 18; c.beginPath(); c.moveTo(wl.ax, wl.ay); c.lineTo(wl.bx, wl.by); c.stroke();
      }
      c.restore();
      c.fillStyle = "#ddd"; c.font = "13px sans-serif"; c.fillText(f.label, ox + 4, oy - 4);
    });
    return cv.toDataURL("image/png");
  }, { frames: sheet, walls, W, H, w: info.w, h: info.h, px: info.px });
  await b2.close();
  fs.writeFileSync(out, Buffer.from(png.split(",")[1], "base64"));
  console.log(`contact sheet: ${out}`);
} catch (err) { console.log(`no contact sheet (${err.message})`); }

console.log(fails ? `bounce field: ${fails} FAILED` : `bounce field: ${passes} passed`);
process.exit(fails ? 1 : 0);
