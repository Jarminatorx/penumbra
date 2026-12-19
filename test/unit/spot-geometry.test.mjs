// Node checks for scripts/spot-geometry.js. Run: node test/unit/spot-geometry.test.mjs
import { spotFrame, spotGeometry, clipConvex, circle, area } from "../../scripts/spot-geometry.js";

let fails = 0;
const check = (ok, msg) => { if (!ok) { fails++; console.log("FAIL", msg); } };
const rnd = (a, b) => a + Math.random() * (b - a);

function inside(pts, x, y) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}
const distToPoly = (pts, x, y) => {
  let best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
    const ex = bx - ax, ey = by - ay, l2 = ex * ex + ey * ey || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / l2));
    best = Math.min(best, Math.hypot(ax + ex * t - x, ay + ey * t - y));
  }
  return best;
};

// 1. Closed-form ellipse (no cap in play).
let worstL = 0, worstW = 0;
for (let k = 0; k < 2000; k++) {
  const h = rnd(50, 2000), half = rnd(2, 40) * Math.PI / 180;
  const beta = rnd(0, Math.PI / 2 - half - 0.1);
  const az = rnd(0, 2 * Math.PI), dist = h * Math.tan(beta);
  const p = { lx: rnd(-500, 500), ly: rnd(-500, 500), lz: h + 10, tz: 10, cone: half * 360 / Math.PI, penumbra: 0, range: 1e9 };
  p.tx = p.lx + dist * Math.cos(az); p.ty = p.ly + dist * Math.sin(az);
  const g = spotGeometry(p);
  const o = g.outer;   // half-angle actually used (includes a 1e-4 rad gap when penumbra = 0)
  const L = h * (Math.tan(beta + o) - Math.tan(beta - o));
  const W = 2 * h * Math.sin(o) / Math.sqrt(Math.cos(beta) ** 2 - Math.sin(o) ** 2);
  worstL = Math.max(worstL, Math.abs(g.length - L) / L);
  worstW = Math.max(worstW, Math.abs(g.width - W) / W);
}
check(worstL < 1e-6, `ellipse length rel err ${worstL}`);
check(worstW < 2e-3, `ellipse width rel err ${worstW}`);   // sampled polygon: small undershoot expected
console.log(`ellipse: worst length err ${worstL.toExponential(2)}, width err ${worstW.toExponential(2)}`);

// 2. Footprint vs per-point cone test (incl. capped and hyperbolic cases), and target inside.
let mismatches = 0, samples = 0, targetMiss = 0;
for (let k = 0; k < 400; k++) {
  const p = {
    lx: rnd(0, 2000), ly: rnd(0, 2000), lz: rnd(30, 800), tz: rnd(0, 20),
    tx: rnd(0, 2000), ty: rnd(0, 2000), cone: rnd(5, 120), penumbra: rnd(-5, 15), range: rnd(200, 3000)
  };
  const g = spotGeometry(p);
  if (!g) continue;
  const f = g.frame, cosO = Math.cos(g.outer);
  if (!inside(g.innerPts, p.tx, p.ty) && Math.hypot(p.tx - p.lx, p.ty - p.ly) < p.range * 0.99) targetMiss++;
  for (let s = 0; s < 400; s++) {
    const x = p.lx + rnd(-p.range, p.range), y = p.ly + rnd(-p.range, p.range);
    const d = [x - p.lx, y - p.ly, -f.h], len = Math.hypot(...d);
    const inCone = (d[0] * f.axis[0] + d[1] * f.axis[1] + d[2] * f.axis[2]) / len >= cosO;
    const truth = inCone && Math.hypot(x - p.lx, y - p.ly) <= p.range;
    const got = inside(g.outerPts, x, y);
    samples++;
    // Allow disagreement only within a sliver of the boundary (polygon sampling).
    if (truth !== got && distToPoly(g.outerPts, x, y) > Math.max(1, 0.01 * g.radius)) mismatches++;
  }
}
check(mismatches === 0, `footprint mismatches ${mismatches}`);
check(targetMiss === 0, `target outside inner pool ${targetMiss}`);
console.log(`footprint: ${samples} samples, ${mismatches} mismatches; target outside inner pool: ${targetMiss}`);

// 3. Light at or below the floor: no pool.
check(spotGeometry({ lx: 0, ly: 0, lz: 5, tx: 10, ty: 0, tz: 5, cone: 30, penumbra: 0, range: 100 }) === null, "flat light should give null");

// 4. clipConvex vs brute force: random star polygons (like a light sweep) clipped to convex pools.
let clipBad = 0, clipSamples = 0;
for (let k = 0; k < 500; k++) {
  const n = 5 + Math.floor(Math.random() * 60), cx = rnd(-100, 100), cy = rnd(-100, 100);
  const subj = [];
  for (let i = 0; i < n; i++) {
    const t = 2 * Math.PI * i / n, r = Math.random() < 0.3 ? rnd(10, 60) : rnd(100, 400);
    subj.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]);
  }
  const clip = Math.random() < 0.5 ? circle(rnd(-200, 200), rnd(-200, 200), rnd(30, 300), 48)
    : spotGeometry({ lx: rnd(-300, 300), ly: rnd(-300, 300), lz: rnd(50, 500), tz: 0, tx: rnd(-200, 200), ty: rnd(-200, 200), cone: rnd(10, 80), penumbra: 0, range: 600 })?.outerPts;
  if (!clip) continue;
  const res = clipConvex(subj, clip);
  check(res.length === 0 || area(res) > 0, "clip result orientation");
  for (let s = 0; s < 300; s++) {
    const x = rnd(-500, 500), y = rnd(-500, 500);
    const truth = inside(subj, x, y) && inside(clip, x, y);
    const got = res.length ? inside(res, x, y) : false;
    clipSamples++;
    if (truth !== got && distToPoly(res.length ? res : clip, x, y) > 1e-3 && distToPoly(subj, x, y) > 1e-3) clipBad++;
  }
}
check(clipBad === 0, `clip mismatches ${clipBad}`);
console.log(`clip: ${clipSamples} samples, ${clipBad} mismatches`);

// 5. Straight down: circle of radius h·tan(half).
const g0 = spotGeometry({ lx: 0, ly: 0, lz: 100, tx: 0, ty: 0, tz: 0, cone: 60, penumbra: 0, range: 1e6 });
check(Math.abs(g0.length / 2 - 100 * Math.tan(g0.outer)) < 1e-6 * 100, "straight down radius");
console.log(fails ? `${fails} FAILED` : "all geometry checks passed");
process.exit(fails ? 1 : 0);
