// Bounce on a large awkward scene (test/scenes/bounce-big.json, from make-bounce-big.mjs): a cave with a
// grate and doors, a turned room, an L-shaped room, a courtyard, a slit hall, low walls, a sealed room,
// pillars. Planned as bounce.js does (bounce-geometry), with ray-cast stand-ins for Foundry's sweeps.
// Checks: the directional light turning a full circle never switches a room's bounce on / off while light
// still gets in; a sealed room never bounces from outside and its own lamp's bounce stays inside; moving
// a lamp changes the bounce smoothly; planning time. Writes a contact sheet of renders.
// Run: node test/render/bounce-big.test.mjs [out.png]
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import * as geo from "../../scripts/bounce-geometry.js";
import { parallelLitPolygon } from "../../scripts/directional-geometry.js";
import { raySweep } from "../unit/bounce-geometry.test.mjs";

const require = createRequire(import.meta.url);
const Clipper = require("clipper-lib");
const here = fileURLToPath(new URL(".", import.meta.url));
const B = JSON.parse(fs.readFileSync(here + "../scenes/bounce-big.json", "utf8"));
let fails = 0, passes = 0;
const check = (ok, msg) => { if (ok) passes++; else { fails++; console.log("FAIL", msg); } };

const g = B.grid.size, W = B.squares[0] * g, H = B.squares[1] * g, ppu = g / B.grid.distance;
const rect = { x: 0, y: 0, width: W, height: H };
const P = ([x, y]) => [x * g, y * g];

/** Walls: { ax, ay, bx, by, kind, top (ft), room }. kinds: wall, window, open, closed, low. */
export function bigWalls(layout = B) {
  const out = [];
  const add = (a, b, kind, top, room) => { const [ax, ay] = P(a), [bx, by] = P(b); out.push({ ax, ay, bx, by, kind, top, bottom: 0, room }); };
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  for (const r of layout.rooms) {
    const top = r.court ? layout.courtTop : layout.roomTop;
    for (let i = 0; i < r.outline.length; i++) {
      const a = r.outline[i], b = r.outline[(i + 1) % r.outline.length];
      const cuts = r.openings.filter(o => o.side === i).sort((x, y) => x.t[0] - y.t[0]);
      let t = 0;
      for (const c of cuts) {
        if (c.t[0] > t) add(lerp(a, b, t), lerp(a, b, c.t[0]), "wall", top, r.id);
        if (c.kind === "grate") {
          // Bars: 8 solid bits with window gaps between.
          const n = 15;
          for (let k = 0; k < n; k++) {
            const u0 = c.t[0] + (c.t[1] - c.t[0]) * k / n, u1 = c.t[0] + (c.t[1] - c.t[0]) * (k + 1) / n;
            add(lerp(a, b, u0), lerp(a, b, u1), k % 2 ? "window" : "wall", top, r.id);
          }
        } else add(lerp(a, b, c.t[0]), lerp(a, b, c.t[1]), c.kind, c.kind === "low" ? layout.lowTop : top, r.id);
        t = c.t[1];
      }
      if (t < 1) add(lerp(a, b, t), b, "wall", top, r.id);
    }
    for (const [x, y, s] of r.pillars ?? []) {
      const q = [[x - s / 2, y - s / 2], [x + s / 2, y - s / 2], [x + s / 2, y + s / 2], [x - s / 2, y + s / 2]];
      for (let i = 0; i < 4; i++) add(q[i], q[(i + 1) % 4], "wall", layout.roomTop, r.id);
    }
  }
  for (const [x, y, s] of layout.outside.pillars) {
    const q = [[x - s / 2, y - s / 2], [x + s / 2, y - s / 2], [x + s / 2, y + s / 2], [x - s / 2, y + s / 2]];
    for (let i = 0; i < 4; i++) add(q[i], q[(i + 1) % 4], "wall", layout.roomTop, null);
  }
  for (const [a, b] of layout.outside.walls) add(a, b, "wall", layout.roomTop, null);
  return out;
}

const walls = bigWalls();
const seg = ({ ax, ay, bx, by }) => ({ ax, ay, bx, by });
const moveSegs = walls.filter(w => w.kind !== "open").map(seg);
// Light: full-height light walls (low walls block light only below their top).
const lightFull = walls.filter(w => w.kind === "wall" || w.kind === "closed").map(seg);
const lightWithTop = walls.filter(w => w.kind === "wall" || w.kind === "closed" || w.kind === "low");
const unionSegs = [...moveSegs, ...lightFull];
const doorways = walls.filter(w => w.kind === "open" || w.kind === "closed").map(seg);
const REACH = 40 * g;

function roomFrom(p) {
  const m = raySweep(p, moveSegs, REACH, 720), l = raySweep(p, lightFull, REACH, 720);
  const parts = geo.pieces(geo.clip("intersection", [m], [l], Clipper));
  if (!parts.length) return null;
  return (parts.find(q => geo.pointInPolygon(q.outer, p.x, p.y)) ?? parts[0]).outer;
}

const roomPoly = id => B.rooms.find(r => r.id === id).outline.flatMap(([x, y]) => [x * g, y * g]);
const roomOfPoint = (x, y) => B.rooms.find(r => geo.pointInPolygon(roomPoly(r.id), x, y))?.id ?? "outside";

/** Plan one light. light: { kind: "directional", rotation, altitude } | { kind: "point", x, y, dim, bright } (squares). */
export function planLight(light, regions) {
  let lit, litWalled = null, intensityAt = null;
  if (light.kind === "directional") {
    const rot = light.rotation * Math.PI / 180, travel = { x: -Math.sin(rot), y: Math.cos(rot) };
    const toLight = Math.atan2(-travel.y, -travel.x) * 180 / Math.PI;
    lit = geo.directionalLitArea({ rect, toLight, altitude: light.altitude, floor: 0, pxPerUnit: ppu, segments: lightWithTop, parallelLit: parallelLitPolygon, Clipper });
    litWalled = [parallelLitPolygon(rect, toLight, lightWithTop)];
  } else {
    const c = { x: light.x * g, y: light.y * g }, dim = light.dim * g, bright = light.bright * g;
    lit = [raySweep(c, lightFull, dim, 720)];
    intensityAt = (x, y) => { const r = Math.hypot(x - c.x, y - c.y); return r <= bright ? 1 : r >= dim ? 0 : 0.5 * (1 - Math.max(0, (r - 0.85 * dim) / (0.15 * dim))); };
  }
  const rooms = geo.litRooms({ lit, walls: [...unionSegs, ...doorways], regions, roomFrom, radius: REACH, sceneRect: rect, minArea: g * g / 64, Clipper, allWalls: unionSegs, doorways });
  const plan = geo.planBounce({ lit, litWalled, rooms, Clipper, cfg: { ...geo.DEFAULTS, on: true }, minPiece: g * g / 2, wholeRooms: true, intensityAt, sampleStep: g / 2 });
  return { lit, rooms, plan };
}

/** Per room: the strongest bounce whose area starts in it, and how much of the room is directly lit. */
function perRoom({ lit, plan }) {
  const out = {};
  for (const r of B.rooms) {
    const poly = roomPoly(r.id), area = geo.polygonArea(poly);
    const litIn = geo.clip("intersection", lit, [poly], Clipper).reduce((a, q) => a + Math.abs(geo.polygonArea(q)), 0);
    const lifts = plan.filter(b => roomOfPoint(b.origin.x, b.origin.y) === r.id).map(b => b.lift);
    out[r.id] = { lift: lifts.length ? Math.max(...lifts) : 0, litShare: litIn / area };
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  // 1. The directional light turns a full circle (regions kept between steps, as in play while walls stay put).
  const regions = [];
  const series = [];
  let ms = 0;
  for (let rot = 0; rot < 360; rot += 5) {
    const t0 = performance.now();
    const res = planLight({ kind: "directional", rotation: rot, altitude: B.lights.directional.altitude }, regions);
    ms += performance.now() - t0;
    series.push({ rot, rooms: perRoom(res), res });
  }
  const flips = [];
  for (let i = 0; i < series.length; i++) {
    const a = series[i], b = series[(i + 1) % series.length];
    for (const id of Object.keys(a.rooms)) {
      const x = a.rooms[id], y = b.rooms[id];
      // Light gets in at both angles (and about as much), but the bounce switches on / off.
      const litBoth = x.litShare > 0.01 && y.litShare > 0.01 && Math.max(x.litShare, y.litShare) / Math.min(x.litShare, y.litShare) < 2;
      if (litBoth && Math.max(x.lift, y.lift) > 0.1 && Math.min(x.lift, y.lift) < 0.25 * Math.max(x.lift, y.lift)) flips.push(`${id} ${a.rot}°→${b.rot}° lift ${x.lift.toFixed(2)}→${y.lift.toFixed(2)} lit ${x.litShare.toFixed(3)}→${y.litShare.toFixed(3)}`);
    }
  }
  check(flips.length === 0, `directional light turning a full circle: no room switches its bounce on / off while light gets in (${flips.length}: ${flips.slice(0, 6).join("; ")})`);
  const sealedMax = Math.max(...series.map(s => s.rooms.sealed.lift));
  check(sealedMax === 0, `sealed room: no bounce from the directional light at any angle (max ${sealedMax})`);
  const caveLit = series.filter(s => s.rooms.cave.litShare > 0.01);
  check(caveLit.length > 0 && caveLit.every(s => s.rooms.cave.lift > 0.02), `cave: bounces at every angle where light gets in (${caveLit.filter(s => s.rooms.cave.lift > 0.02).length}/${caveLit.length})`);
  const perStep = ms / series.length;
  check(perStep < 1500, `planning time per step: ${perStep.toFixed(0)} ms (ray-cast stand-ins; Foundry's sweeps are faster)`);
  console.log(`rooms lift by angle (every 30°):\n${series.filter(s => s.rot % 30 === 0).map(s => `${String(s.rot).padStart(3)}° ` + Object.entries(s.rooms).map(([k, v]) => `${k} ${v.lift.toFixed(2)}/${(100 * v.litShare).toFixed(0)}%`).join("  ")).join("\n")}`);

  // 1b. Degree by degree (the courtyard's bounce jumped between 65° and 66°: different views of it, each
  // with a hard wedge behind the pillar on a different side): a room's bounce area keeps its shape.
  {
    const jumps = [];
    let prev = null;
    for (let rot = 40; rot <= 130; rot++) {
      const { plan } = planLight({ kind: "directional", rotation: rot, altitude: B.lights.directional.altitude }, regions);
      const now = {};
      for (const b of plan) { const id = roomOfPoint(b.origin.x, b.origin.y); if (id !== "outside") now[id] = b.piece; }
      if (prev) for (const [id, poly] of Object.entries(now)) {
        if (!prev[id]) continue;
        const a = geo.polygonArea(poly), b = geo.polygonArea(prev[id]);
        const both = geo.polysArea(geo.clip("intersection", [poly], [prev[id]], Clipper));
        if (both < 0.9 * Math.max(a, b)) jumps.push(`${id} ${rot - 1}°→${rot}° overlap ${(both / Math.max(a, b)).toFixed(2)}`);
      }
      prev = now;
    }
    // Areas never creep (0.25.0: merged areas kept growing out onto open ground, persistent bright patches).
    const first = new Map(), crept = [];
    for (let rot = 0; rot < 360; rot += 3) {
      planLight({ kind: "directional", rotation: rot, altitude: B.lights.directional.altitude }, regions);
      for (const r of regions) {
        if (!first.has(r.id)) first.set(r.id, r.area);
        else if (r.area > 1.4 * first.get(r.id)) crept.push(`#${r.id} ${(first.get(r.id) / g / g).toFixed(0)}→${(r.area / g / g).toFixed(0)} sq at ${rot}°`);
      }
    }
    check(crept.length === 0, `known areas don't creep as the light turns round (${crept.length}: ${crept.slice(0, 5).join("; ")})`);
    check(jumps.length === 0, `directional light turned 1° at a time (40°–130°): each room's bounce area keeps its shape (${jumps.length}: ${jumps.slice(0, 6).join("; ")})`);
  }

  // 2. The sealed room's own lamp: bounce only inside it.
  {
    const p = B.lights.points.find(q => q.id === "sealed");
    const res = planLight({ kind: "point", ...p }, []);
    const poly = roomPoly("sealed"), area = geo.polygonArea(poly);
    const inside = res.plan.length > 0 && res.plan.every(b => {
      const outside = geo.clip("difference", [b.piece], [poly], Clipper).reduce((a, q) => a + Math.abs(geo.polygonArea(q)), 0);
      return outside < 0.02 * area;
    });
    check(inside, `sealed room's lamp: its bounce stays inside (closed door) (${res.plan.length} areas)`);
  }

  // 3. A lamp walked through the L-shaped room into its far arm: the bounce changes smoothly.
  {
    const path = [[63, 27], [60, 27], [57, 27], [53, 28], [53, 31], [53, 34], [53, 37], [53, 40]];
    const regionsL = [];
    const lifts = path.map(([x, y]) => perRoom(planLight({ kind: "point", x, y, dim: 6, bright: 2 }, regionsL)).L.lift);
    const jumps = lifts.slice(1).map((v, i) => Math.abs(v - lifts[i]));
    check(lifts.every(v => v > 0) && Math.max(...jumps) < 0.35, `lamp walked through the L room: bounce all the way, no jumps (${lifts.map(v => v.toFixed(2)).join(" → ")})`);
  }

  // 4. Deep in: the L room lit at its east end; the far arm gets less (second-level occlusion).
  {
    const res = planLight({ kind: "point", x: 63, y: 27, dim: 6, bright: 2 }, []);
    const b = res.plan.find(q => roomOfPoint(q.origin.x, q.origin.y) === "L");
    if (b) {
      const reachR = Math.max(...b.room.map((v, i) => (i % 2 ? Math.abs(v - b.origin.y) : Math.abs(v - b.origin.x))));
      const vis = geo.patchVisibility({ n: 48, x0: b.origin.x - reachR, y0: b.origin.y - reachR, span: 2 * reachR, walls: geo.roomEdges(b.room), patches: b.patches });
      const near = vis(62 * g, 27 * g), far = vis(53 * g, 40 * g);
      check(near > far + 0.3, `L room: the far arm is mostly out of sight of where the light lands (near ${near.toFixed(2)}, far ${far.toFixed(2)})`);
    } else check(false, "L room: lamp gives a bounce");
  }

  // Contact sheet: a few angles.
  const out = process.argv[2] ?? "/tmp/penumbra-bounce-big.png";
  try {
    const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? "playwright");
    const frames = series.filter(s => s.rot % 45 === 0).map(s => ({
      label: `${s.rot}°`,
      lit: s.res.lit,
      areas: s.res.plan.map(b => ({ poly: b.piece, lift: b.lift, w: b.weight ?? 1 }))
    }));
    const browser = await chromium.launch();
    const page = await browser.newPage();
    const png = await page.evaluate(({ frames, walls, W, H }) => {
      const sc = 0.12, cols = 4, fw = W * sc, fh = H * sc;
      const cv = document.createElement("canvas"); cv.width = cols * fw; cv.height = Math.ceil(frames.length / cols) * (fh + 18);
      const c = cv.getContext("2d");
      c.fillStyle = "#111"; c.fillRect(0, 0, cv.width, cv.height);
      frames.forEach((f, k) => {
        const ox = (k % cols) * fw, oy = Math.floor(k / cols) * (fh + 18) + 18;
        c.save(); c.translate(ox, oy); c.scale(sc, sc);
        c.fillStyle = "#222"; c.fillRect(0, 0, W, H);
        const path = p => { c.beginPath(); for (let i = 0; i < p.length; i += 2) (i ? c.lineTo : c.moveTo).call(c, p[i], p[i + 1]); c.closePath(); };
        for (const a of f.areas) { c.fillStyle = `rgba(80,160,255,${Math.min(0.9, a.lift)})`; path(a.poly); c.fill(); }
        c.fillStyle = "rgba(255,200,80,0.55)"; for (const p of f.lit) { path(p); c.fill("evenodd"); }
        for (const w of walls) {
          c.strokeStyle = { wall: "#eee", window: "#5cf", open: "#5f5", closed: "#f55", low: "#fa0" }[w.kind] ?? "#eee";
          c.lineWidth = 18; c.beginPath(); c.moveTo(w.ax, w.ay); c.lineTo(w.bx, w.by); c.stroke();
        }
        c.restore();
        c.fillStyle = "#ddd"; c.font = "13px sans-serif"; c.fillText(f.label, ox + 4, oy - 4);
      });
      return cv.toDataURL("image/png");
    }, { frames, walls, W, H });
    await browser.close();
    fs.writeFileSync(out, Buffer.from(png.split(",")[1], "base64"));
    console.log(`contact sheet: ${out}`);
  } catch (err) { console.log(`no contact sheet (${err.message})`); }

  console.log(fails ? `bounce big: ${fails} FAILED` : `bounce big: ${passes} passed`);
  process.exit(fails ? 1 : 0);
}
