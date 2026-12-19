// node test/unit/volume-geometry.test.mjs   (Volumetrics' pure geometry; from penumbra-volumes 0.5.0)
import assert from "node:assert/strict";
import { normalizeVolume, isVisible, travelDirection, convexHull, volumeFrame, intersectRect, sceneAlpha, KIND, ELEMENTS, FALLOFF, falloffValue, falloffDistance, normalizeBeam, beamColumn, coneSpan, normalizeTint, tintRGB, fanApex, beamSamples, motesWide, QUALITY } from "../../scripts/volume-geometry.js";

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);
let n = 0;
const circle = (cx, cy, r, k = 32) => Array.from({ length: k }, (_, i) => [cx + r * Math.cos(i / k * 2 * Math.PI), cy + r * Math.sin(i / k * 2 * Math.PI)]).flat();
const test = (name, fn) => { fn(); n++; console.log(`ok - ${name}`); };

test("normalize: defaults, clamping, defaultOn", () => {
  assert.equal(normalizeVolume(undefined).enabled, false);
  assert.equal(normalizeVolume(undefined, true).enabled, true);
  assert.equal(normalizeVolume({ enabled: false }, true).enabled, false);
  const d = normalizeVolume({});
  assert.equal(d.falloff, "quadratic");
  assert.equal(d.distance, null);
  assert.deepEqual(d.rays, { brightness: 1, density: 0.5, scale: 1, drift: 1, tint: null });
  const v = normalizeVolume({ enabled: true, brightness: 9, falloff: "bogus", distance: -3,
    rays: { brightness: 5, density: 2, scale: 0, drift: 99 }, mist: { density: "0.2" } });
  assert.equal(v.brightness, 5);
  assert.equal(v.falloff, "quadratic");
  assert.equal(v.distance, null);
  assert.deepEqual(v.rays, { brightness: 5, density: 2, scale: 0.02, drift: 10, tint: null });
  assert.equal(normalizeVolume({ rays: { density: 9, scale: 99 } }).rays.density, 3);
  assert.equal(normalizeVolume({ rays: { density: 9, scale: 99 } }).rays.scale, 8);
  assert.equal(d.sourceBlur, 0.5); assert.equal(d.sourceGlow, 0.5); assert.equal(d.fan, 2);
  assert.equal(normalizeVolume({ fan: 99 }).fan, 30);
  // Tints: hex in any form, or none.
  const t = normalizeVolume({ rays: { tint: "#FFAA00" }, motes: { tint: "0af" }, mist: { tint: "nope" } });
  assert.equal(t.rays.tint, "#ffaa00"); assert.equal(t.motes.tint, "#00aaff"); assert.equal(t.mist.tint, null);
  assert.equal(normalizeTint(0x112233), "#112233"); assert.equal(normalizeTint(""), null);
  assert.deepEqual(tintRGB("#ff0000"), [1, 0, 0]);
  assert.equal(normalizeVolume({ sourceBlur: 0 }).sourceBlur, 0);
  assert.equal(v.mist.density, 0.2);
  assert.equal(normalizeVolume({ distance: 30 }).distance, 30);
  assert.equal(normalizeVolume({ falloff: "inverseSquare" }).falloff, "inverseSquare");
  assert.equal(isVisible(normalizeVolume({ enabled: true, rays: { brightness: 0 }, motes: { brightness: 0 }, mist: { brightness: 0 } })), false);
  assert.equal(isVisible(normalizeVolume({ enabled: true, brightness: 0 })), false);
  assert.equal(isVisible(normalizeVolume({ enabled: true })), true);
});

test("normalize: reads 0.1.0 flags (amounts, one speed and scale)", () => {
  const v = normalizeVolume({ enabled: true, rays: 0.5, motes: 0.4, mist: 0, speed: 2, scale: 1.5 });
  near(v.rays.brightness, 1); near(v.motes.brightness, 0.8); near(v.mist.brightness, 0);
  for (const k of ELEMENTS) { near(v[k].drift, 2); near(v[k].scale, 1.5); }
});

test("falloff curves: 1 at the light, 0 at the distance, decreasing", () => {
  for (const mode of Object.keys(FALLOFF)) {
    near(falloffValue(mode, 0), 1, 1e-9);
    near(falloffValue(mode, 1), 0, 1e-9);
    let prev = 2;
    for (let k = 0; k <= 1.0001; k += 0.05) { const f = falloffValue(mode, k); assert.ok(f <= prev + 1e-12, `${mode} at ${k}`); prev = f; }
  }
  // Inverse forms drop fast near the light, linear doesn't.
  assert.ok(falloffValue("inverseSquare", 0.3) < falloffValue("linear", 0.3));
  assert.ok(falloffValue("inverse", 0.2) < falloffValue("linear", 0.2));
  near(falloffValue("constant", 0.5), 1);
});

test("falloff distance: auto per kind, or the light's own (units → px)", () => {
  const point = volumeFrame("point", { x: 0, y: 0, radius: 200, shape: circle(0, 0, 200) });
  const spot = volumeFrame("spot", { x: 0, y: 0, target: { x: 300, y: 0 }, shape: circle(300, 0, 60) });
  near(falloffDistance(normalizeVolume({}), point, 20), 200);
  near(falloffDistance(normalizeVolume({}), spot, 20), 720, 1e-6);
  near(falloffDistance(normalizeVolume({ distance: 15 }), point, 20), 300);
});

test("spot beam: the 3D cone fades across its penumbra, nothing outside", () => {
  // Light 600 px up, aimed at a floor point 400 px east: cone 30°, penumbra 6°.
  const h = 600, tx = 400, len = Math.hypot(tx, h);
  const beam = normalizeBeam({ h, axis: [tx / len, 0, -h / len], inner: 15 * Math.PI / 180, outer: 21 * Math.PI / 180 });
  assert.ok(beam);
  near(beam.dist, len, 1e-6);
  const centre = beamColumn(beam, tx, 0);
  const half = beamColumn(beam, 200, 0);
  // Exact span: a vertical line straight through the beam axis at the target is inside the cone near the floor.
  const span = coneSpan(tx / h, 0, beam.axis, Math.cos(beam.outer));
  assert.ok(span && span[0] === -1 && span[1] > -1 && span[1] < 0, `span ${span}`);
  // Across the pool at the target: walk sideways until the cone's edge.
  const side = y => beamColumn(beam, tx, y);
  const inner = Math.tan(15 * Math.PI / 180) * len, outer = Math.tan(21 * Math.PI / 180) * len;
  assert.ok(centre > 0.3, `centre ${centre}`);
  assert.ok(half > centre, `brighter nearer the light: ${half} vs ${centre}`);
  assert.ok(side(inner * 0.5) > 0.5 * centre);
  const mid = side((inner + outer) / 2);
  assert.ok(mid > 0.05 && mid < side(inner * 0.9), `penumbra ${mid}`);
  assert.ok(side(outer * 1.6) < 0.02, `outside ${side(outer * 1.6)}`);
  assert.ok(beamColumn(beam, -200, 0) === 0, "behind the light");
  // Inverse-square falloff by 3D distance: dimmer at the far end of the pool than nearer the light.
  const fo = l => falloffValue("inverseSquare", l / (2 * beam.dist));
  assert.ok(beamColumn(beam, tx + 150, 0, fo) < beamColumn(beam, tx - 150, 0, fo));
  assert.equal(normalizeBeam({ h: 0, axis: [0, 0, -1] }), null);
});

test("spot beam: no gaps along it, brightest at the source (low, long beam)", () => {
  // The case that showed separate ovals: a light 150 px up throwing 600 px.
  const h = 150, tx = 600, len = Math.hypot(tx, h);
  const beam = normalizeBeam({ h, axis: [tx / len, 0, -h / len], inner: 20 * Math.PI / 180, outer: 28 * Math.PI / 180 });
  const f = l => falloffValue("quadratic", l / (2 * len));
  const along = [];
  for (let x = 40; x <= 700; x += 5) along.push(beamColumn(beam, x, 0, f, { blur: 30 }));
  // Monotonic from just in front of the light to past the target: no dips (gaps between ovals).
  for (let i = 1; i < along.length; i++) assert.ok(along[i] <= along[i - 1] + 1e-3, `dip at ${40 + i * 5}: ${along[i - 1]} -> ${along[i]}`);
  assert.ok(along[0] > 3 * along[along.length - 1]);
  assert.ok(along.every(v => v > 0), "lit all along the axis");
});

test("spot frame carries the beam; auto distance = 2 x light-to-target", () => {
  const len = Math.hypot(300, 400);
  const f = volumeFrame("spot", { x: 0, y: 0, target: { x: 300, y: 0 }, shape: circle(300, 0, 60),
    beam: { h: 400, axis: [300 / len, 0, -400 / len], inner: 0.2, outer: 0.3, dist: len } });
  near(f.beam.h, 400);
  near(falloffDistance(normalizeVolume({}), f, 20), 2 * len, 1e-6);
});

test("beam samples follow on-screen length, capped per quality, with hysteresis", () => {
  assert.equal(beamSamples(40, 16), 3);              // short beam: the minimum
  assert.equal(beamSamples(400, 16), 10);
  assert.equal(beamSamples(4000, 16), 16);           // capped
  assert.equal(beamSamples(4000, QUALITY.low.maxSamples), 4);
  assert.equal(beamSamples(410, 16, 10), 10);        // small change: keeps its count
  assert.equal(beamSamples(480, 16, 10), 12);        // clear change: follows
});

test("beam column: more samples converge (8 vs 16 close, 3 not far off)", () => {
  const h = 300, tx = 450, len = Math.hypot(tx, h);
  const beam = normalizeBeam({ h, axis: [tx / len, 0, -h / len], inner: 15 * Math.PI / 180, outer: 22 * Math.PI / 180 });
  const f = l => falloffValue("quadratic", l / (2 * len));
  for (const [x, y] of [[60, 0], [200, 30], [450, 0], [450, 120]]) {
    const v16 = beamColumn(beam, x, y, f, { blur: 50, n: 16 }), v8 = beamColumn(beam, x, y, f, { blur: 50, n: 8 }), v3 = beamColumn(beam, x, y, f, { blur: 50, n: 3 });
    assert.ok(Math.abs(v8 - v16) < 0.03, `8 vs 16 at ${x},${y}: ${v8} ${v16}`);
    assert.ok(Math.abs(v3 - v16) < 0.12, `3 vs 16 at ${x},${y}: ${v3} ${v16}`);
  }
});

test("motes: neighbour cells only when specks can spill over", () => {
  assert.equal(motesWide(100, 0.5, 0.5), false);     // small specks in big cells: one cell is exact
  assert.equal(motesWide(100, 0.5, 1), true);        // defaults: a speck can reach past the 0.13-cell margin
  assert.equal(motesWide(100, 3, 1), true);          // dense: small cells
  assert.equal(motesWide(100, 0.5, 4), true);        // big specks
});

test("travel direction matches Penumbra's rotation (0 = south, clockwise)", () => {
  const [x0, y0] = travelDirection(0); near(x0, 0); near(y0, 1);
  const [x1, y1] = travelDirection(90); near(x1, -1); near(y1, 0);
  const [x2, y2] = travelDirection(270); near(x2, 1); near(y2, 0);
});

test("convex hull", () => {
  const h = convexHull([[0, 0], [2, 0], [1, 1], [2, 2], [0, 2], [1, 0.5]]);
  assert.equal(h.length, 4);
});

test("point frame: rect around the light, mask = its shape", () => {
  const shape = circle(100, 200, 50);
  const f = volumeFrame("point", { x: 100, y: 200, radius: 50, shape });
  assert.equal(f.kind, KIND.point);
  assert.deepEqual(f.rect, [50, 150, 100, 100]);
  assert.deepEqual(f.mask, shape);
  assert.equal(volumeFrame("point", { x: 0, y: 0, radius: 0, shape }), null);
  assert.equal(volumeFrame("point", { x: 0, y: 0, radius: 10, shape: [0, 0, 1, 1] }), null);
});

test("spot frame: hull of light + pool, axis, spread, reach", () => {
  const f = volumeFrame("spot", { x: 0, y: 0, target: { x: 300, y: 0 }, shape: circle(300, 0, 60) });
  assert.equal(f.kind, KIND.spot);
  near(f.axis[0], 1); near(f.axis[1], 0);
  near(f.length, 360, 1e-6);
  near(f.spread, Math.asin(60 / 300), 0.02);   // tangent half-angle
  const m = f.mask;
  assert.ok(m.some((v, i) => i % 2 === 0 && v === 0 && m[i + 1] === 0), "light point is on the hull");
  assert.ok(f.rect[0] <= 0 && f.rect[0] + f.rect[2] >= 360);
});

test("spot straight down: treated as a round pool", () => {
  const f = volumeFrame("spot", { x: 10, y: 10, target: { x: 10, y: 10 }, shape: circle(10, 10, 40) });
  assert.equal(f.kind, KIND.point);
  near(f.length, 40, 1e-6);
});

test("directional frame carries the light's arrow position (fan apex)", () => {
  const f = volumeFrame("directional", { rotation: 0, sceneRect: [0, 0, 1000, 800], shape: [0, 0, 1000, 0, 1000, 800, 0, 800], icon: [300, 200] });
  assert.deepEqual(f.icon, [300, 200]);
  // 2° across the diagonal: the apex is upstream (north, rotation 0 travels south) on the line through the arrow.
  const { dist, apex } = fanApex(f, 2);
  near(dist, Math.hypot(1000, 800) / (2 * Math.tan(Math.PI / 180)), 1e-6);
  near(apex[0], 300, 1e-6); assert.ok(apex[1] < -dist + 201);
  // Seen from the apex, the scene's corners span about 2°.
  const ang = ([x, y]) => Math.atan2(x - apex[0], y - apex[1]);
  const span = Math.max(...[[0, 0], [1000, 0], [0, 800], [1000, 800]].map(ang)) - Math.min(...[[0, 0], [1000, 0], [0, 800], [1000, 800]].map(ang));
  assert.ok(span * 180 / Math.PI > 1 && span * 180 / Math.PI < 2.5, `span ${span * 180 / Math.PI}`);
  assert.equal(fanApex(f, 0).dist, 0);
});

test("directional frame: scene rect, travel axis", () => {
  const shape = [0, 0, 1000, 0, 1000, 800, 0, 800];
  const f = volumeFrame("directional", { rotation: 0, sceneRect: [0, 0, 1000, 800], shape });
  assert.equal(f.kind, KIND.directional);
  assert.deepEqual(f.rect, [0, 0, 1000, 800]);
  near(f.axis[1], 1);
});

test("intersectRect and sceneAlpha", () => {
  assert.deepEqual(intersectRect([0, 0, 10, 10], [5, 5, 10, 10]), [5, 5, 5, 5]);
  assert.equal(intersectRect([0, 0, 1, 1], [2, 2, 1, 1]), null);
  near(sceneAlpha(1, 0.3, 1), 1);
  near(sceneAlpha(0, 0.3, 1), 0.3);
  near(sceneAlpha(0.5, 0, 2), 1);
});

console.log(`volume geometry: ${n} passed`);
