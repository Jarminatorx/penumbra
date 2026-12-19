// Bounce on the big awkward scene: the directional light turning a full circle never switches a room's bounce on / off
// while light still gets in; a sealed room never bounces from outside and its own lamp's bounce stays inside; moving a
// lamp changes the bounce smoothly; planning time. With PENUMBRA_SHOTS set, writes a contact sheet of renders.
import { createRequire } from "node:module";
import { beforeAll, describe, expect, test } from "vitest";
import * as geo from "../../scripts/bounce-geometry.js";
import { B, g, H, W, perRoom, planLight, roomOfPoint, roomPoly, walls } from "../bounce-big-scene.mjs";
import { chromium, shotPath, writeDataUrl } from "./browser.mjs";

const require = createRequire(import.meta.url);
const Clipper = require("clipper-lib");
const altitude = B.lights.directional.altitude;

describe("the directional light turning a full circle", () => {
  // Regions are kept between steps, as in play while walls stay put.
  const regions = [];
  const series = [];
  let ms = 0;
  beforeAll(() => {
    for (let rot = 0; rot < 360; rot += 5) {
      const t0 = performance.now();
      const res = planLight({ kind: "directional", rotation: rot, altitude }, regions);
      ms += performance.now() - t0;
      series.push({ rot, rooms: perRoom(res), res });
    }
  });

  test("directional light turning a full circle: no room switches its bounce on / off while light gets in", () => {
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
    expect(flips).toEqual([]);
  });
  test("sealed room: no bounce from the directional light at any angle", () => {
    expect(Math.max(...series.map(s => s.rooms.sealed.lift))).toBe(0);
  });
  test("cave: bounces at every angle where light gets in", () => {
    const caveLit = series.filter(s => s.rooms.cave.litShare > 0.01);
    expect(caveLit.length).toBeGreaterThan(0);
    for (const s of caveLit) expect(s.rooms.cave.lift, `${s.rot}°`).toBeGreaterThan(0.02);
  });
  test("planning time per step (ray-cast stand-ins; Foundry's sweeps are faster)", () => {
    expect(ms / series.length).toBeLessThan(1500);
  });

  describe("degree by degree, then round again", () => {
    // In the original order: the 1° steps, then the 3° circle, on the same regions.
    const jumps = [], crept = [];
    beforeAll(() => {
      // The courtyard's bounce jumped between 65° and 66°: different views of it, each with a hard wedge behind the
      // pillar on a different side.
      let prev = null;
      for (let rot = 40; rot <= 130; rot++) {
        const { plan } = planLight({ kind: "directional", rotation: rot, altitude }, regions);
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
      // 0.25.0: merged areas kept growing out onto open ground, persistent bright patches.
      const first = new Map();
      for (let rot = 0; rot < 360; rot += 3) {
        planLight({ kind: "directional", rotation: rot, altitude }, regions);
        for (const r of regions) {
          if (!first.has(r.id)) first.set(r.id, r.area);
          else if (r.area > 1.4 * first.get(r.id)) crept.push(`#${r.id} ${(first.get(r.id) / g / g).toFixed(0)}→${(r.area / g / g).toFixed(0)} sq at ${rot}°`);
        }
      }
    });
    test("known areas don't creep as the light turns round", () => {
      expect(crept).toEqual([]);
    });
    test("directional light turned 1° at a time (40°–130°): each room's bounce area keeps its shape", () => {
      expect(jumps).toEqual([]);
    });
  });

  test("contact sheet of a few angles, with PENUMBRA_SHOTS set", async () => {
    const out = shotPath("penumbra-bounce-big.png");
    if (!out) return;
    const frames = series.filter(s => s.rot % 45 === 0).map(s => ({
      label: `${s.rot}°`,
      lit: s.res.lit,
      areas: s.res.plan.map(b => ({ poly: b.piece, lift: b.lift, w: b.weight ?? 1 }))
    }));
    const browser = await chromium.launch();
    try {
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
      writeDataUrl(out, png);
    } finally {
      await browser.close();
    }
  });
});

test("sealed room's lamp: its bounce stays inside (closed door)", () => {
  const p = B.lights.points.find(q => q.id === "sealed");
  const res = planLight({ kind: "point", ...p }, []);
  const poly = roomPoly("sealed"), area = geo.polygonArea(poly);
  expect(res.plan.length).toBeGreaterThan(0);
  for (const b of res.plan) {
    const outside = geo.clip("difference", [b.piece], [poly], Clipper).reduce((a, q) => a + Math.abs(geo.polygonArea(q)), 0);
    expect(outside).toBeLessThan(0.02 * area);
  }
});

test("lamp walked through the L room: bounce all the way, no jumps", () => {
  // A lamp walked through the L-shaped room into its far arm: the bounce changes smoothly.
  const path = [[63, 27], [60, 27], [57, 27], [53, 28], [53, 31], [53, 34], [53, 37], [53, 40]];
  const regionsL = [];
  const lifts = path.map(([x, y]) => perRoom(planLight({ kind: "point", x, y, dim: 6, bright: 2 }, regionsL)).L.lift);
  lifts.forEach((v, i) => expect(v, `step ${i}`).toBeGreaterThan(0));
  expect(Math.max(...lifts.slice(1).map((v, i) => Math.abs(v - lifts[i])))).toBeLessThan(0.35);
});

test("L room: the far arm is mostly out of sight of where the light lands", () => {
  // Deep in: the L room lit at its east end; the far arm gets less (second-level occlusion).
  const res = planLight({ kind: "point", x: 63, y: 27, dim: 6, bright: 2 }, []);
  const b = res.plan.find(q => roomOfPoint(q.origin.x, q.origin.y) === "L");
  expect(b, "L room: lamp gives a bounce").toBeTruthy();
  const reachR = Math.max(...b.room.map((v, i) => (i % 2 ? Math.abs(v - b.origin.y) : Math.abs(v - b.origin.x))));
  const vis = geo.patchVisibility({ n: 48, x0: b.origin.x - reachR, y0: b.origin.y - reachR, span: 2 * reachR, walls: geo.roomEdges(b.room), patches: b.patches });
  expect(vis(62 * g, 27 * g)).toBeGreaterThan(vis(53 * g, 40 * g) + 0.3);
});
