// Gobos (scripts/gobo.js, projection.js injectGobo): settings, built-in images (seamless), placement, and the
// injected shader in WebGL (tiled: repeats; single: dark outside the image; its call reads the real vUvs).
// Run: node test/render/gobo.test.mjs   (PLAYWRIGHT_PATH to override)
import { createRequire } from "node:module";
globalThis.canvas = { dimensions: { size: 100, sceneRect: { x: 0, y: 0, width: 2000, height: 1000 } } };
const { goboConfig, placedFrame, motionAt, builtinPixels, directionalGoboFrame, zoomFrame, pointGoboValues, preparePixels, blurFraction, omniStretch, scaleOf, fittedHalves, tileFor, slideFrame, slideToFloor, FLAT_SQUARES, coreScale } = await import("../../scripts/gobo.js");
const { injectGobo, projectSource, projMap, projectUvs } = await import("../../scripts/projection.js");
const { injectMask } = await import("../../scripts/soft-geometry.js");
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? "playwright");
let fails = 0, passes = 0;
const check = (ok, msg) => { if (ok) passes++; else { fails++; console.log("FAIL", msg); } };
const { lampBlur, lampBlurAt, coreRadius, GOBO_BULB_SHARE } = await import("../../scripts/gobo.js");
{
  // 0.53.0: sharp out to the core, then blurred towards the edge, reaching Bulb blur × the bulb there.
  const one = lampBlur({ px: 50 }, 600, 600, 150, 1), half = lampBlur({ px: 50 }, 600, 600, 150, 0.5), five = lampBlur({ px: 250 }, 600, 600, 150, 1);
  check(Math.abs(one[0] - GOBO_BULB_SHARE * 100 / 600) < 1e-9 && one[1] === 0.25 && Math.abs(half[0] / one[0] - 0.5) < 1e-9 && Math.abs(five[0] / one[0] - 5) < 1e-9,
    `bulb blur: edge blur by the bulb and Bulb blur (×0.5: ${(half[0] / one[0]).toFixed(2)}), core a share of the radius`);
  check(lampBlurAt(one, 0) === 0 && lampBlurAt(one, 0.25) === 0 && lampBlurAt(one, 0.5) > 0 && lampBlurAt(one, 0.5) < lampBlurAt(one, 1) && Math.abs(lampBlurAt(one, 1) - one[0]) < 1e-9
    && lampBlur(null, 600, 600)[0] === 0 && lampBlur({ px: 50 }, 600, 600, 0, 0)[0] === 0 && lampBlurAt(lampBlur({ px: 50 }, 600, 600, 900, 1), 1) === 0 && lampBlurAt(lampBlur({ px: 50 }, 600, 600, 0, 1), 0.1) > 0,
    `bulb blur: sharp in the core, blurrier outwards; no bulb or 0×, none; a core past the edge, none; no core, blurry from the light (${[0.25, 0.5, 1].map(d => lampBlurAt(one, d).toFixed(3))})`);
  const wasCanvas = globalThis.canvas;
  globalThis.canvas = { dimensions: { size: 100, distance: 5 } };
  check(coreRadius({ data: { bright: 400 } }, null, { coreOffset: 0 }) === 200 && coreRadius(null, { config: { bright: 20 } }, { coreOffset: -5 }) === 100 && coreRadius({ data: { bright: 400 } }, null, { coreOffset: -50 }) === 0,
    "core: half the Bright radius plus Core offset (scene units), never below 0");
  globalThis.canvas = wasCanvas;
}
const doc = gobo => ({ flags: { penumbra: { gobo } } });
const dflt0 = () => goboConfig(doc({ image: "window" }));
{ const d = goboConfig(doc({ image: "window" })), hi = goboConfig(doc({ image: "window", bulbBlur: 9, coreOffset: "-12" })), z = goboConfig(doc({ image: "window", bulbBlur: 0 }));
  check(d.bulbBlur === 1 && d.coreOffset === 0 && hi.bulbBlur === 4 && hi.coreOffset === -12 && z.bulbBlur === 0, "Bulb blur 1 and Core offset 0 by default; Bulb blur 0–4, 0 kept"); }

check(goboConfig(doc(undefined)) === null && goboConfig(doc({ image: "none" })) === null && goboConfig(doc({ image: "custom", path: "" })) === null, "no image, none, or custom without a path: no gobo");
check(goboConfig(doc({ image: "stained", strength: 0 })) === null, "strength 0: no gobo");
const c = goboConfig(doc({ image: "stained" }));
check(c.scale === 6 && c.strength === 1, "defaults: 6 squares, full strength");

for (const name of ["stained", "window", "leaves"]) {
  const N = 64, px = builtinPixels(name, N);
  let seam = 0, inner = 0;
  // Across the wrap (column N-1 → 0) the image changes no more than between neighbours inside it.
  for (let y = 0; y < N; y++) {
    const a = (y * N + N - 1) * 4, b = (y * N) * 4, m1 = (y * N + 30) * 4, m2 = (y * N + 31) * 4;
    seam += Math.abs(px[a] - px[b]); inner += Math.abs(px[m1] - px[m2]);
  }
  check(px.length === N * N * 4 && seam <= inner * 3 + N * 10, `${name}: seamless enough (wrap ${seam}, inside ${inner})`);
  check(builtinPixels(name, N).every((v, i) => v === px[i]), `${name}: the same on every client`);
}

const f = directionalGoboFrame(doc({ image: "stained", scale: 4 }), { toLight: 0, altitude: 30 });
check(f.cx === 1000 && f.cy === 500 && Math.abs(f.b - 200) < 1e-9 && Math.abs(f.a - 400) < 1e-9 && f.ux === 1, `directional frame: scene centre (no position), 4 squares, ×2 along the light at 30° (${JSON.stringify(f)})`);
{ const fa = directionalGoboFrame({ x: 300, y: 700, flags: { penumbra: { gobo: { image: "stained" } } } }, { toLight: 0, altitude: 45 });
  check(fa.cx === 300 && fa.cy === 700, "directional frame: centred on the light's arrow (spin turns round it)"); }
check(Math.abs(directionalGoboFrame(doc({ image: "stained", scale: 4 }), { toLight: 0, altitude: 5 }).a - 600) < 1e-9, "low light: stretch capped at ×3");

// 0.50.23: placement: Offset X / Y (shares of one image, along the frame's axes) and Rotation (degrees, round the new middle).
{
  const pc = goboConfig(doc({ image: "window", offsetX: 0.25, offsetY: -0.5, rotation: 90 }));
  const wrap = goboConfig(doc({ image: "window", offsetX: 9, rotation: 270 }));
  check(pc.offsetX === 0.25 && pc.offsetY === -0.5 && pc.rotation === 90 && wrap.offsetX === 4 && wrap.rotation === -90 && dflt0().offsetX === 0 && dflt0().rotation === 0,
    `placement read: offsets clamped to ±4 images, rotation wrapped to −180–180 (${JSON.stringify([pc.offsetX, pc.offsetY, pc.rotation, wrap.offsetX, wrap.rotation])})`);
  const f = { cx: 100, cy: 200, ux: 1, uy: 0, a: 50, b: 30 };
  const m = placedFrame(f, pc);
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  check(near(m.cx, 125) && near(m.cy, 170) && near(m.ux, 0) && near(m.uy, 1) && m.a === 50 && m.b === 30 && placedFrame(f, dflt0()) === f,
    `placedFrame: moved a quarter image along X, half an image back across Y, turned 90°; unplaced: the same frame (${JSON.stringify(m)})`);
}
const cfg = goboConfig(doc({ image: "window", zoom: 2, tile: true, blur: 3, gain: "1.5" }));
check(cfg.zoom === 2 && cfg.tile === "repeat" && cfg.blur === 1 && cfg.gain === 1.5 && goboConfig(doc({ image: "window", gain: 9 })).gain === 4, `Scale (spot), Tile, Blur (clamped to 1), Brightness read (${JSON.stringify(cfg)})`);
const zf = zoomFrame(doc({ image: "window", zoom: 2 }), { cx: 0, cy: 0, ux: 1, uy: 0, a: 10, b: 5 });
check(zf.a === 20 && zf.b === 10, "spotlight Scale 2: the image's frame twice as big");
const dflt = goboConfig(doc({ image: "window" }));
check(dflt.zoom === 1 && dflt.blur === 0 && dflt.gain === 1, "defaults: as before (fills the pool once, sharp, brightness 1)");

// Point lights, spin and drift.
{
  const c = goboConfig(doc({ image: "dots", projection: "flat", copies: 7.6, spin: 30, drift: 1, driftAngle: 90 }));
  check(c.projection === "flat" && c.copies === 8 && c.spin === 30 && c.drift === 1 && goboConfig(doc({ image: "dots" })).projection === "omni" && goboConfig(doc({ image: "dots", projection: "around" })).projection === "omni", "point-light settings: projection (Omni by default; an old \"around\" reads as Omni), copies (whole), spin, drift");
  const dots = builtinPixels("dots", 64);
  let bright = 0, dark = 0;
  for (let i = 0; i < dots.length; i += 4) { if (dots[i] > 200) bright++; else if (dots[i] < 10) dark++; }
  check(bright > 0 && dark > bright * 5, `mirror-ball dots: bright spots on black (${bright} bright, ${dark} dark texels)`);
  // 0.50.25: motion from kit fx.js: Pulse, Spin and Drift as one map (motionAt), the warp's uniforms beside it.
  const fr = { cx: 0, cy: 0, ux: 1, uy: 0, a: 50, b: 50 }, LL = { x: 0, y: 0, r: 100 };
  const at = (look, t, tile = "repeat") => { const cfg = { fx: { ...goboConfig(doc({ image: "dots" })).fx, ...look, tile }, copies: 4, rotation: 0 }; return motionAt({ cfg, L: LL, frame: fr, polar: false }, t); };
  const read = (u, wx, wy) => { const ux = (wx + 100) / 200, uy = (wy + 100) / 200; return [u.pnGoboA[0] * ux + u.pnGoboA[1] * uy + u.pnGoboB[0], u.pnGoboA[2] * ux + u.pnGoboA[3] * uy + u.pnGoboB[1]]; };
  const still = read(at({}, 5), 0, 0), slid = read(at({ drift: 0.25 }, 1), 0, 0), slidOff = read(at({ drift: 0.25 }, 1, "off"), 0, 0);
  check(Math.abs(still[0] - 0.5) < 1e-9 && Math.abs(slid[0] - 0.25) < 1e-6 && Math.abs(slidOff[0] - 0.5) < 1e-9, `drift: 0.25 sq/s slides a 1-square image a quarter in 1 s, only while it tiles (${still}, ${slid}, ${slidOff})`);
  const spun = read(at({ spin: 90 }, 1), 25, 0);
  check(Math.abs(spun[0] - 0.5) < 1e-6 && Math.abs(Math.abs(spun[1] - 0.5) - 0.25) < 1e-6, `spin: 90°/s turns the image a quarter about its middle in 1 s (${spun})`);
  const pulsed = read(at({ pulse: 0.5, pulseSpeed: 0.25 }, 1), 25, 0);
  check(Math.abs(pulsed[0] - (0.5 + 0.25 / 1.5)) < 1e-6, `pulse: the image half again as big at the top of the pulse (${pulsed})`);
  const warp = at({ swirl: 90, ripple: 0.5 }, 0);
  check(warp.pnGoboFxA[0] > 1.5 && warp.pnGoboFxA[2] === 0.5 && warp.pnGoboFxB[3] === 1 && at({}, 0).pnGoboFxB[3] === -1 && at({}, 0, "mirror").pnGoboFxTile === 2,
    `the warp's uniforms: Swirl (radians), Ripple (standing, Ripple tint 1 by default: kit 1.10.0); none: skipped; mirror's tile index (${[...warp.pnGoboFxA]})`);
  // Omni: Spin turns the copies round the light, Rotation from where it starts; Pulse and Swirl on its own map.
  const om = motionAt({ cfg: { fx: { ...goboConfig(doc({ image: "dots" })).fx, spin: 90, pulse: 0.2, pulseSpeed: 0.25, swirl: 45 }, copies: 4, rotation: 0 }, L: LL, polar: true }, 1);
  check(Math.abs(om.pnGoboMove[0] - 1) < 1e-6 && Math.abs(om.pnGoboOmni[0] - 1.2) < 1e-6 && Math.abs(om.pnGoboOmni[1] - Math.PI / 4) < 1e-6 && om.pnGoboFxA[0] === 0,
    `Omni: spin in copies' widths, Pulse's scale and Swirl's twist on its own map (the warp's Swirl off) (${[...om.pnGoboMove]}, ${[...om.pnGoboOmni]})`);
  // 0.50.26: Swirl speed's two readings (pnGoboFxD; Omni: pnGoboFlow), Scale X / Y and Fit, a Flat lamp's Tile.
  const sw = at({ swirl: 30, swirlSpeed: 30 }, 1.3);   // kit 1.10.0: Swirl speed needs Swirl
  const omf = motionAt({ cfg: { fx: { ...goboConfig(doc({ image: "dots" })).fx, swirl: 30, swirlSpeed: 30 }, copies: 4, rotation: 0 }, L: LL, polar: true }, 1.3);
  check(sw.pnGoboFxD[3] === 1 && at({}, 0).pnGoboFxD[3] === 0 && omf.pnGoboFlow[3] === 1 && omf.pnGoboFxD[3] === 0 && Math.abs(omf.pnGoboOmni[1] - Math.PI / 6) < 1e-6,
    `Swirl speed: the frame's two readings in pnGoboFxD, Omni's in pnGoboFlow (its own twist still) (${[...sw.pnGoboFxD]}, ${[...omf.pnGoboFlow]})`);
  // 0.50.30: motion clocks: a new speed carries on from where the image is (Spin 0 → 1°/s after 1000 s barely turns
  // it; one clock since the page loaded put it 1000° round). Each motion keeps its own time.
  { const cfgOf = look => ({ fx: { ...goboConfig(doc({ image: "dots" })).fx, ...look, tile: "repeat" }, copies: 4, rotation: 0 });
    const mA = (look, t, clock) => motionAt({ cfg: cfgOf(look), L: LL, frame: fr, polar: false, clock }, t);
    const p0 = read(mA({ spin: 0 }, 1000, "clk-a"), 25, 0), p1 = read(mA({ spin: 1 }, 1000.5, "clk-a"), 25, 0), p2 = read(mA({ spin: 2 }, 1001, "clk-a"), 25, 0);
    const turned = p => Math.atan2(p[1] - 0.5, p[0] - 0.5) * 180 / Math.PI;
    const old = read(mA({ spin: 1 }, 1000.5, null), 25, 0);
    // Seen at 1000.5 starting: from 0 there; at 1001 it has turned 0.5° (now at 2°/s, from there).
    const p3 = read(mA({ spin: 2 }, 1001.5, "clk-a"), 25, 0);
    check(Math.abs(turned(p0)) < 1e-6 && Math.abs(turned(p1)) < 1e-6 && Math.abs(Math.abs(turned(p2)) - 0.5) < 1e-3 && Math.abs(Math.abs(turned(p3)) - 1.5) < 1e-3 && Math.abs(Math.abs(turned(old)) - 0.5) > 10,
      `Spin's clock: 0 → 1°/s → 2°/s carries on (${[p0, p1, p2, p3].map(p => turned(p).toFixed(2))}°; one clock: ${turned(old).toFixed(1)}°)`);
    const q0 = read(mA({ drift: 0.25, spin: 0 }, 50, "clk-b"), 0, 0), q1 = read(mA({ drift: 0.5, spin: 0 }, 50, "clk-b"), 0, 0);
    check(Math.abs(q0[0] - q1[0]) < 1e-9, `Drift's clock: a new speed starts from where the image is (${q0}, ${q1})`); }
  // 0.50.30: Omni's core finer with many copies (half the size at 24 against before); Drift zooms it (pnGoboCoreZ).
  { const before = (c, k) => Math.sqrt(c / 1.2566 * (k / Math.atan(k)));
    check(Math.abs(coreScale(5, 3) - before(5, 3)) < 1e-9 && Math.abs(coreScale(24, 3) / before(24, 3) - 2) < 0.05 && coreScale(3, 3) === before(3, 3),
      `Omni's core: as before up to 5 copies, half the size at 24 (${(coreScale(24, 3) / before(24, 3)).toFixed(3)})`);
    const z = s => motionAt({ cfg: { fx: { ...goboConfig(doc({ image: "dots", drift: s })).fx }, copies: 4, rotation: 0 }, L: LL, polar: true, k: 3 }, 0.3).pnGoboCoreZ;
    check(z(2)[1] === 1 && z(2)[0] > 0 && z(0)[1] === 0, `Omni's core zooms out with Drift (${[...z(2)]}; none still: ${[...z(0)]})`); }
  // 0.50.28 (kit 1.10.0): a Flat point light's Scale 1 = 8 squares; an older one's `scale` read in those units.
  { const f8 = scaleOf({ scale: 8, projection: "flat" }, "point"), f4 = scaleOf({ scale: 4, projection: "flat" }, "point"), f0 = scaleOf({ projection: "flat" }, "point"), fS = scaleOf({ projection: "flat", scaleX: 2 }, "point");
    check(f8.scaleX === 1 && f4.scaleX === 0.5 && f0.scaleX === 1 && fS.scaleX === 2 && FLAT_SQUARES === 8,
      `Flat point light: Scale 1 = ${FLAT_SQUARES} squares (default 1; an older Size 8 reads as 1, 4 as 0.5) (${JSON.stringify([f8, f4, f0, fS])})`); }
  // Omni: Drift's sign goes through (negative: inwards), kit 1.10.0's −10…10.
  { const omd = s => motionAt({ cfg: { fx: { ...goboConfig(doc({ image: "dots", drift: s })).fx }, copies: 4, rotation: 0 }, L: LL, polar: true }, 0.3).pnGoboMove[1];
    check(omd(2) > 0 && omd(-2) < 0 && Math.abs(omd(2) + omd(-2)) < 1e-6, `Omni: Drift negative runs inwards (${omd(2)}, ${omd(-2)})`); }
  const sOld = scaleOf({ scale: 8 }, "point"), sNew = scaleOf({ scale: 8, scaleX: 3, scaleY: -2 }, "point"), sSpot = scaleOf({ zoom: 2 }, "spot"), sNone = scaleOf({}, "directional");
  check(sOld.scaleX === 8 && sOld.scaleY === 8 && sNew.scaleX === 3 && sNew.scaleY === -2 && sSpot.scaleX === 2 && sNone.scaleX === 6 && scaleOf({ scaleX: 0 }, "spot").scaleX === 1,
    `Scale X / Y: blank reads the old Size (squares; a spotlight's Zoom), a negative one flips, 0 isn't a size (${JSON.stringify([sOld, sNew, sSpot, sNone])})`);
  const fh = (fit, ar) => fittedHalves(40, 20, { fit, scaleX: 1, scaleY: 1 }, ar);
  check(fh("stretch", 1).a === 40 && fh("stretch", 1).b === 20 && fh("fit", 1).a === 20 && fh("fit", 1).b === 20 && fh("cover", 1).a === 40 && fh("cover", 1).b === 40 && fh("fit", 4).a === 40 && fh("fit", 4).b === 10
    && fittedHalves(40, 20, { fit: "stretch", scaleX: 2, scaleY: -1 }, 1).a === 80 && fittedHalves(40, 20, { fit: "stretch", scaleX: 2, scaleY: -1 }, 1).b === -20,
    "Fit: Stretch takes the frame's shape; Fit inside it and Cover over it keep the image's; then Scale X / Y");
  check(tileFor({ projection: "flat" }, "point") === "repeat" && tileFor({ projection: "flat", tile: "off" }, "point") === "off" && tileFor({ tile: "off" }, "point") === "repeat"
    && tileFor({ tile: "off" }, "directional") === "repeat" && tileFor({ tile: "mirror" }, "spot") === "mirror" && tileFor({}, "spot") === "off",
    "Tile: a Flat lamp may be Off (one image; one never set still repeats as before); Omni and directional lights always tile");
  // 0.50.27: a spotlight's slide in perspective: the beam's axis lands on the image's middle, the cone's edge on the
  // image's edge, and the pool's middle isn't the image's (the far side of a tilted pool is longer: its copies bigger).
  {
    const { spotGeometry } = await import("../../scripts/spot-geometry.js");
    const geom = spotGeometry({ lx: 0, ly: 0, lz: 400, tx: 600, ty: 0, tz: 0, cone: 40, penumbra: 0, range: 5000 });
    const Lsq = { x: 0, y: 0, r: geom.radius + 50 };
    const fr = slideFrame(geom, Lsq, 100);
    const cfgS = { fx: { ...goboConfig(doc({ image: "dots" })).fx, tile: "off" }, copies: 4, rotation: 0 };
    const u = motionAt({ cfg: cfgS, L: Lsq, frame: fr, polar: false }, 0);
    const qAt = (x, y) => { const ux = (x - (Lsq.x - Lsq.r)) / (2 * Lsq.r), uy = (y - (Lsq.y - Lsq.r)) / (2 * Lsq.r), w = u.pnGoboP[0] * ux + u.pnGoboP[1] * uy + u.pnGoboP[2] + 1;
      return [(u.pnGoboA[0] * ux + u.pnGoboA[1] * uy + u.pnGoboB[0]) / w, (u.pnGoboA[2] * ux + u.pnGoboA[3] * uy + u.pnGoboB[1]) / w]; };
    const xs = geom.outerPts.map(p => p[0]), near = Math.min(...xs), far = Math.max(...xs);
    const qT = qAt(600, 0), qN = qAt(near, 0), qF = qAt(far, 0), qM = qAt((near + far) / 2, 0);
    const back = slideToFloor(fr.persp, 0, 0);
    check(Math.abs(qT[0] - 0.5) < 1e-6 && Math.abs(qT[1] - 0.5) < 1e-6 && Math.abs(qN[0]) < 0.02 && Math.abs(qF[0] - 1) < 0.02 && qM[0] > 0.53 && Math.abs(back.x - 600) < 1e-6,
      `spotlight slide in perspective: target at the image's middle, cone edges at its edges, the pool's middle past it: the far side stretched (${[qT, qN, qF, qM].map(q => q.map(v => v.toFixed(3)))})`);
    // 0.50.28 (kit 1.10.0): the slide's edge at the middle of the soft edge, so Penumbra angle scales it both ways.
    const edgeAt = pen => { const gm = spotGeometry({ lx: 0, ly: 0, lz: 400, tx: 600, ty: 0, tz: 0, cone: 40, penumbra: pen, range: 5000 }); return slideFrame(gm, Lsq, 100).persp.tan; };
    const t0 = edgeAt(0), tm = edgeAt(-8), tp = edgeAt(8), tp2 = edgeAt(4);
    check(tm < t0 && tp > t0 && tp2 > t0 && tp2 < tp && Math.abs(Math.atan(tp) - Math.atan(t0) - 4 * Math.PI / 180) < 1e-3 && Math.abs(Math.atan(t0) - Math.atan(tm) - 4 * Math.PI / 180) < 1e-3,
      `spotlight slide: Penumbra angle scales the image both ways, smoothly (half its angle) (${[tm, t0, tp2, tp].map(v => v.toFixed(4))})`);
  }
  // Omni's stretch: a lamp low over the floor (reach ÷ height) stretches the image towards the edge more.
  check(omniStretch(600, 5, 20) === 6 && omniStretch(600, 50, 20) < 1 && omniStretch(600, 0, 20) === 3 && omniStretch(6000, 1, 20) === 8, "Omni stretch: the light's reach over its height (3 without a height, at most 8)");
}

// The grid test card: 8 × 8 coloured cells, white numbers (cell 1 top left), dark lines.
{
  const N = 512, px = builtinPixels("grid", N), cs = N / 8;
  const at = (x, y) => { const i = (y * N + x) * 4; return [px[i], px[i + 1], px[i + 2]]; };
  let white1 = 0, white64 = 0;
  for (let y = 0; y < cs; y++) for (let x = 0; x < cs; x++) { if (at(x, y).every(v => v === 255)) white1++; if (at(N - cs + x, N - cs + y).every(v => v === 255)) white64++; }
  const hueA = at(cs + 5, 5), hueB = at(4 * cs + 5, 5), line = at(0, 10);
  check(white1 > 20 && white64 > white1 && line.every(v => v < 30) && Math.abs(hueA[0] - hueB[0]) + Math.abs(hueA[2] - hueB[2]) > 60,
    `grid: numbered cells (white digits: ${white1} in 1, ${white64} in 64), dark lines, a hue per column (${hueA} / ${hueB})`);
}

// Blur, saturation and contrast are baked into the image (one texture read per pixel).
{
  const N = 64, px = new Uint8ClampedArray(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = (y * N + x) * 4, red = (x < N / 2) === (y < N / 2); px[i] = red ? 255 : 0; px[i + 2] = red ? 0 : 255; px[i + 3] = 255; }
  const sharp = preparePixels(px, N, N, { frac: blurFraction(0) });
  const soft = preparePixels(px, N, N, { frac: blurFraction(1) });
  const mid = (o, x, y) => { const s = o.w / N, i = (Math.floor(y * s) * o.w + Math.floor(x * s)) * 4; return [o.px[i], o.px[i + 1], o.px[i + 2]]; };
  const a = mid(sharp, 16, 16), b = mid(soft, 16, 16);
  check(a[0] > 240 && a[2] < 15, `blur 0: the image as it is (${a})`);
  check(b[0] > 90 && b[0] < 200 && b[2] > 50 && b[2] < 170 && soft.w <= 128, `blur 1: the colours run together (${b}), on a small copy (${soft.w} px)`);
  const wrapEdge = mid(preparePixels(px, N, N, { frac: 0.1, wrap: true }), 0, 16), slideEdge = mid(preparePixels(px, N, N, { frac: 0.1, wrap: false }), 0, 16);
  check(wrapEdge[2] > 40 && slideEdge[2] < 10 && slideEdge[0] > 240, `blur at the edge: a repeating image blends with the far side (${wrapEdge}); a slide keeps its own edge colour, no dark rim (${slideEdge})`);
  const grey = preparePixels(px, N, N, { saturation: -1 }), g = mid(grey, 16, 16);
  check(Math.abs(g[0] - g[1]) < 3 && Math.abs(g[1] - g[2]) < 3, `Saturation -1: a grey image (${g})`);
  const flat = mid(preparePixels(px, N, N, { contrast: -1 }), 16, 16);
  check(flat.every(v => Math.abs(v - 128) < 3), `Contrast -1: flat grey (${flat})`);
  check(blurFraction(0) === 0 && Math.abs(blurFraction(1) - 0.3) < 1e-9 && blurFraction(0.5) < 0.15, "blur fraction: none at 0 (0.50.30), 30% of the image at 1, finer low down");
}

const frag = `precision mediump float;
varying vec2 vUvs;
void main() { gl_FragColor = vec4(1.0); }`;
const out = injectGobo(frag);
check(out.includes("gl_FragColor.rgb *= penumbraGobo(vUvs, 1.0);") && out.includes("#ifdef PENUMBRA_SOFT") && injectGobo(out) === out, "injected at the end of main, once (lit part only with Soft Shadows)");
const later = projectUvs(injectGobo("precision mediump float;\nvarying vec2 vUvs;\nvoid main() { gl_FragColor = vec4(vUvs, 0.0, 1.0); }"));
check(later.includes("penumbraGobo(vUvs, penumbraLit(vUvs))") && later.includes("penumbraGobo(vUvs, 1.0)") && later.includes("vec4(pnUvs, 0.0, 1.0)"), "gobo in before a projected animation: its calls keep the real position");
const both = projectSource("precision mediump float;\nvarying vec2 vUvs;\nvoid main() { gl_FragColor = vec4(vUvs, 0.0, 1.0); }");
check(both.includes("penumbraGobo(vUvs, 1.0)") && both.includes("vec4(pnUvs, 0.0, 1.0)"), "with a projected animation: the gobo still reads the real position");

// WebGL: a 2×2 checker gobo (red / blue), placed by a map from the light's square.
const L = { x: 0, y: 0, r: 100 };
const frame = { cx: 0, cy: 0, ux: 1, uy: 0, a: 25, b: 25 };   // one copy 50 px wide, centred on the light
const M = projMap(L, frame);
const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage();
const run = (tile, fx = [0, 1], fs = out, mask = null, cut = 0, warp = null, extra = {}) => page.evaluate(([fs, A, B, tile, fx, mask, cut, warp, extra]) => {
  const N = 64, cv = document.createElement("canvas"); cv.width = cv.height = N;
  const gl = cv.getContext("webgl", { preserveDrawingBuffer: true });
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return gl.getShaderParameter(o, gl.COMPILE_STATUS) ? [o, null] : [o, gl.getShaderInfoLog(o)]; };
  const [v, ve] = sh(gl.VERTEX_SHADER, "attribute vec2 aPos; varying vec2 vUvs; void main() { vUvs = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }");
  const [f, fe] = sh(gl.FRAGMENT_SHADER, fs);
  if (ve || fe) return { error: ve || fe };
  const p = gl.createProgram(); gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p); gl.useProgram(p);
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(p, "aPos"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255, 0, 0, 255, 255, 255, 0, 0, 255]));
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  // 0.50.26: extra.clamp: a texture that doesn't wrap by itself (the shader's fxTile must tile it).
  const wrapMode = extra.clamp ? gl.CLAMP_TO_EDGE : gl.REPEAT;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapMode); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapMode);
  gl.uniform1i(gl.getUniformLocation(p, "pnGobo"), 0);
  gl.uniform1f(gl.getUniformLocation(p, "pnGoboFxTile"), extra.fxTile ?? 0);
  gl.uniform1f(gl.getUniformLocation(p, "pnGoboOn"), 1);
  gl.uniform1f(gl.getUniformLocation(p, "pnGoboTile"), tile);
  gl.uniform4fv(gl.getUniformLocation(p, "pnGoboA"), A);
  gl.uniform2fv(gl.getUniformLocation(p, "pnGoboB"), B);
  gl.uniform2fv(gl.getUniformLocation(p, "pnGoboFx"), fx);
  gl.uniform1f(gl.getUniformLocation(p, "pnGoboCut"), cut);
  gl.uniform3fv(gl.getUniformLocation(p, "pnGoboOmni"), [1, 0, 0.8]);
  const W = warp ?? { A: [0, 0.8, 0, 1], B: [0, 1, 0, -1], C: [0.5, 0.5, 1, 1] };
  gl.uniform4fv(gl.getUniformLocation(p, "pnGoboFxA"), W.A); gl.uniform4fv(gl.getUniformLocation(p, "pnGoboFxB"), W.B); gl.uniform4fv(gl.getUniformLocation(p, "pnGoboFxC"), W.C);
  gl.uniform4fv(gl.getUniformLocation(p, "pnGoboFxD"), W.D ?? [0, 0, 0, 0]);
  if (mask) {
    // Soft Shadows' mask: one texel, m.r = how shadowed; penumbraEnabled = 2 - shadow darkness.
    gl.activeTexture(gl.TEXTURE1);
    const mt = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, mt);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([mask.r, 0, 0, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.uniform1i(gl.getUniformLocation(p, "penumbraMask"), 1);
    gl.uniform1f(gl.getUniformLocation(p, "penumbraEnabled"), mask.enabled);
    gl.uniform4fv(gl.getUniformLocation(p, "penumbraRect"), [0, 0, 1, 1]);
    gl.activeTexture(gl.TEXTURE0);
  }
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  const px = new Uint8Array(N * N * 4); gl.readPixels(0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, px);
  return { px: [...px] };
}, [fs, [...M.pnProjA], [...M.pnProjB], tile, fx, mask, cut, warp, extra]);
// Light square: 200 px over 64 texels. World (wx, wy) → texel.
const at = (res, wx, wy) => { const i = Math.floor((wx + 100) / 200 * 64), j = Math.floor((wy + 100) / 200 * 64), o = (j * 64 + i) * 4; return [res.px[o], res.px[o + 1], res.px[o + 2]]; };
const tiled = await run(1), single = await run(0), dimmer = await run(1, [0, 0.5]), singleBright = await run(0, [0, 4]);
const brighter = await run(1, [0, 2]), white = await run(1, [0, 4]);
// 0.50.28 (kit 1.10.0): Tile Off fades out past the image's edge over the band in pnGoboFx.x (as wide as its blur).
const banded = await run(0, [0.2, 1]);
// Round the light (a lantern): a red / blue image, 2 copies round: quarters alternate by angle; plain at the bulb.
const polarRun = opts => page.evaluate(([fs, opts]) => {
  const N = 64, cv = document.createElement("canvas"); cv.width = cv.height = N;
  const gl = cv.getContext("webgl", { preserveDrawingBuffer: true });
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return gl.getShaderParameter(o, gl.COMPILE_STATUS) ? [o, null] : [o, gl.getShaderInfoLog(o)]; };
  const [v] = sh(gl.VERTEX_SHADER, "attribute vec2 aPos; varying vec2 vUvs; void main() { vUvs = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }");
  const [f, fe] = sh(gl.FRAGMENT_SHADER, fs);
  if (fe) return { error: fe };
  const p = gl.createProgram(); gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p); gl.useProgram(p);
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(p, "aPos"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  // Left half red, right half blue (any height).
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 2, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255]));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  const U = n => gl.getUniformLocation(p, n);
  gl.uniform1i(U("pnGobo"), 0); gl.uniform1f(U("pnGoboOn"), 1); gl.uniform1f(U("pnGoboTile"), 1); gl.uniform2fv(U("pnGoboFx"), [0, 1]);
  gl.uniform1f(U("pnGoboMode"), 1); gl.uniform2fv(U("pnGoboPolar"), [2, 1]); gl.uniform2fv(U("pnGoboMove"), [0, 0]);
  gl.uniform3fv(U("pnGoboMean"), [0.5, 0.0, 0.5]);
  // 0.39: a softer copy towards the edge (here plain green, to see it mixed in) and the lift near the light.
  if (opts.far) {
    gl.activeTexture(gl.TEXTURE1);
    const ft = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, ft);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 255, 0, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.uniform1i(U("pnGoboFar"), 1); gl.uniform1f(U("pnGoboFarOn"), 1);
    gl.activeTexture(gl.TEXTURE0);
  }
  gl.uniform1f(U("pnGoboNear"), opts.near ?? 0);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  const px = new Uint8Array(N * N * 4); gl.readPixels(0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, px);
  return { px: [...px] };
}, [out, opts]);
const polar = await polarRun({});
const polarFar = await polarRun({ far: true, near: 0.4 });
// With Soft Shadows (either patch first): in a shadow (darkness 0.8), what gets through came through the image too (0.50.30).
const softFirst = injectGobo(injectMask(frag)), goboFirst = injectMask(injectGobo(frag));
const shadowA = await run(1, [0, 3], softFirst, { r: 255, enabled: 1.2 }), shadowB = await run(1, [0, 3], goboFirst, { r: 255, enabled: 1.2 });
const litSoft = await run(1, [0, 1], goboFirst, { r: 0, enabled: 1.2 });
// 0.50.13: the background layer at Brightness 0 (pnGoboCut 1): no image at all; halfway (0.5): half of it.
const cutAll = await run(1, [0, 1], out, null, 1), cutHalf = await run(1, [0, 1], out, null, 0.5);
// 0.50.25: the warp in the gobo shader against kit fx.js's CPU twin (Swirl 120°, Ripple 0.8, travelling).
const fxm = await import("../../node_modules/panel-kit/fx.js");
const WU = fxm.fxUniforms({ swirl: 120, swirlRadius: 1, ripple: 0.8, rippleSize: 0.25, rippleAngle: 30 }, 0.7, { w: 0.5, h: 0.5 });
const warped = await run(1, [0, 1], out, null, 0, WU);
// 0.50.26: the shader tiles the image itself (Repeat and Mirror on the canvas), and Swirl speed reads it twice.
const clampTiled = await run(1, [0, 1], out, null, 0, null, { clamp: true, fxTile: 1 });
const clampMirror = await run(1, [0, 1], out, null, 0, null, { clamp: true, fxTile: 2 });
const WF = fxm.fxUniforms({ swirl: 60, swirlRadius: 1.5, swirlSpeed: 40 }, 1.1, { w: 0.5, h: 0.5 });
const flowed = await run(1, [0, 1], out, null, 0, WF, { fxTile: 1 });
// ES 3 (Foundry's own light shaders): the gobo reads with textureGrad (no mipmap seam where it tiles) and compiles.
const es3 = injectGobo("#version 300 es\nprecision mediump float;\nin vec2 vUvs;\nout vec4 fragColor;\nvoid main() { fragColor = vec4(1.0); }");
const es3Log = await page.evaluate(fs => { const gl = document.createElement("canvas").getContext("webgl2"); if (!gl) return "no webgl2"; const sh = gl.createShader(gl.FRAGMENT_SHADER); gl.shaderSource(sh, fs); gl.compileShader(sh); return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? "" : gl.getShaderInfoLog(sh); }, es3);
check(es3.includes("textureGrad") && es3Log === "", `ES 3 gobo shader: tiles in the shader with textureGrad, and compiles ${es3Log}`);
await browser.close();
{
  // Checker 2 × 2 (red top-left: texel (0,0) red, (1,0) blue, (0,1) blue, (1,1) red), repeating; nearest filtering.
  const colourAt = q => { const i = Math.floor(((q.x % 1) + 1) % 1 * 2), j = Math.floor(((q.y % 1) + 1) % 1 * 2); return (i + j) % 2 === 0 ? "red" : "blue"; };
  let agree = 0, n = 0;
  for (let j = 4; j < 64; j += 6) for (let i = 4; i < 64; i += 6) {
    const ux = (i + 0.5) / 64, uy = (j + 0.5) / 64;
    const q = { x: M.pnProjA[0] * ux + M.pnProjA[1] * uy + M.pnProjB[0], y: M.pnProjA[2] * ux + M.pnProjA[3] * uy + M.pnProjB[1] };
    const w = fxm.fxWarpU(q, WU);
    // Skip samples within a hair of a checker edge (filtering may go either way there).
    const fx2 = x => Math.abs(((x * 2) % 1 + 1) % 1 - 0.5);
    if (fx2(w.x) > 0.46 || fx2(w.y) > 0.46) continue;
    const o = (j * 64 + i) * 4, px = warped.px ? [warped.px[o], warped.px[o + 1], warped.px[o + 2]] : [0, 0, 0];
    const got = px[0] > px[2] ? "red" : "blue";
    n++; if (got === colourAt(w)) agree++;
  }
  let moved = 0;
  for (let o = 0; o < 64 * 64 * 4; o += 4) if (Math.abs((warped.px?.[o] ?? 0) - (tiled.px?.[o] ?? 0)) > 100) moved++;
  check(moved > 40, `the warp moves the image (${moved} texels changed)`);
  check(!warped.error && n > 40 && agree === n, `the gobo shader's warp matches kit fx.js's CPU twin (${agree} of ${n} samples)${warped.error ? " " + warped.error : ""}`);
}
{
  const red = p => p[0] > 200 && p[2] < 50, blue = p => p[2] > 200 && p[0] < 50;
  // One copy is 50 px (texels of 25 px); with the texture clamped, only the shader's tiling can repeat it.
  check(!clampTiled.error && red(at(clampTiled, -62, -12)) && red(at(clampTiled, 38, 38)), `Tile Repeat on a texture that doesn't wrap: the shader repeats it (${at(clampTiled, -62, -12)}, ${at(clampTiled, 38, 38)})${clampTiled.error ? " " + clampTiled.error : ""}`);
  // Mirror: the copy to the left is flipped, so the colour runs on across the join (Repeat: the other one).
  check(!clampMirror.error && red(at(clampMirror, -37, -12)) && red(at(clampMirror, -12, -12)) && blue(at(clampTiled, -37, -12)), `Tile Mirror on the canvas: every other copy flipped (${at(clampMirror, -37, -12)}, ${at(clampMirror, -12, -12)}; Repeat ${at(clampTiled, -37, -12)})`);
  // Swirl speed: the shader's two readings, mixed, against fxWarpU's (x, y) and (x2, y2) by mix.
  const colourAt = (x, y) => { const i = Math.floor(((x % 1) + 1) % 1 * 2), j = Math.floor(((y % 1) + 1) % 1 * 2); return (i + j) % 2 === 0 ? [255, 0, 0] : [0, 0, 255]; };
  let agree = 0, n = 0;
  for (let j = 4; j < 64; j += 6) for (let i = 4; i < 64; i += 6) {
    const ux = (i + 0.5) / 64, uy = (j + 0.5) / 64;
    const q = { x: M.pnProjA[0] * ux + M.pnProjA[1] * uy + M.pnProjB[0], y: M.pnProjA[2] * ux + M.pnProjA[3] * uy + M.pnProjB[1] };
    const w = fxm.fxWarpU(q, WF);
    const edge = x => Math.abs(((x * 2) % 1 + 1) % 1 - 0.5) > 0.44;
    if (!w.flow || edge(w.x) || edge(w.y) || edge(w.x2) || edge(w.y2)) continue;
    const A = colourAt(w.x, w.y), B = colourAt(w.x2, w.y2), want = A.map((v, k) => v + (B[k] - v) * w.mix);
    const o = (j * 64 + i) * 4, got = flowed.px ? [flowed.px[o], flowed.px[o + 1], flowed.px[o + 2]] : [0, 0, 0];
    n++; if (Math.abs(got[0] - want[0]) < 24 && Math.abs(got[2] - want[2]) < 24) agree++;
  }
  check(!flowed.error && WF.D[3] === 1 && n > 30 && agree >= 0.95 * n, `Swirl speed: the shader's two readings, mixed, match fx.js's (${agree} of ${n}; a sample by a seam may take another mip level in WebGL 1)${flowed.error ? " " + flowed.error : ""}`);
}
const errs = [tiled, single, shadowA, shadowB, litSoft].map(r => r.error).filter(Boolean);
if (errs.length) check(false, `GLSL: ${errs.join(" | ")}`);
else {
  const isRed = p => p[0] > 200 && p[2] < 50, isBlue = p => p[2] > 200 && p[0] < 50, isDark = p => p.every(v => v < 20);
  check(isRed(at(tiled, -12, -12)) && isBlue(at(tiled, 12, -12)), `inside the copy: the image (${at(tiled, -12, -12)} / ${at(tiled, 12, -12)})`);
  check(isRed(at(tiled, -62, -12)) && isRed(at(tiled, 38, 38)), `tiled: it repeats every 50 px (${at(tiled, -62, -12)}, ${at(tiled, 38, 38)})`);
  check(isRed(at(single, -12, -12)) && isDark(at(single, -62, -12)) && isDark(at(single, 60, 60)), `single (spotlight): dark outside the image (${at(single, -62, -12)})`);
  // 0.50.30: the soft edge is centred on the image's edge (half at it), as wide each way as the band.
  { const inner = at(banded, 19, -12), just = at(banded, 26, -12), past = at(banded, 45, -12), sharp = at(single, 28, -12);
    check(!banded.error && inner[2] > 170 && just[2] > 60 && just[2] < 200 && isDark(past) && isDark(sharp) && isRed(at(banded, -12, -12)),
      `Tile Off: a soft edge centred on the image's edge (inside: ${inner}; at it: ${just}; past the band: ${past}; no band: ${sharp})`); }
  const d = at(dimmer, -12, -12), sb4 = at(singleBright, -62, -12);
  check(Math.abs(d[0] - 128) < 8 && d[2] < 20, `Brightness 0.5: half the light through the image (${d})`);
  check(isDark(sb4), `Brightness 4 on a single slide: still dark outside it (${sb4})`);
  const b2 = at(brighter, -12, -12), w4 = at(white, -12, -12);
  check(b2[0] > 250 && b2[1] > 70 && b2[1] < 100, `Brightness 2: red at full and washing towards white (${b2})`);
  check(w4.every(v => v > 250), `Brightness 4: all white (${w4})`);
  const sa = at(shadowA, -12, -12), sb = at(shadowB, -12, -12), ls = at(litSoft, -12, -12);
  // 0.50.30: what a shadow lets through came through the image too (a shadow where the image is dark stays dark).
  // Here Brightness 3 on red: (1, 0.67, 0.67) × 0.2.
  check([sa, sb].every(p => Math.abs(p[0] - 51) < 6 && Math.abs(p[1] - 34) < 6 && Math.abs(p[2] - 34) < 6), `in a shadow: 0.2 of the light, through the image (Brightness 3 on red), either patch first (${sa} / ${sb})`);
  check(isRed(ls), `lit, with Soft Shadows: the image (${ls})`);
  const ca = at(cutAll, 12, -12), ch = at(cutHalf, 12, -12);
  check(ca.every(v => v > 250), `pnGoboCut 1 (background layer, Brightness 0): no image, the light as it is (${ca})`);
  check(Math.abs(ch[0] - 128) < 8 && ch[2] > 250, `pnGoboCut 0.5: half the image (${ch})`);
  if (polar.error) check(false, `GLSL (round the light): ${polar.error}`);
  else {
    // Angle from the light's centre (world 0,0): 0–90° first copy's left half (red), 90–180° its right half (blue)...
    const p1 = at(polar, 60, 20), p2 = at(polar, -20, 60), p3 = at(polar, -60, -20), p4 = at(polar, 20, -60);
    // The core (0.38): the image laid flat, centred on the bulb: red just left of it, blue just right (not a plain disc).
    const cl = at(polar, -5, 0), cr = at(polar, 5, 0);
    check(isRed(p1) && isBlue(p2) && isRed(p3) && isBlue(p4) && isRed(cl) && isBlue(cr), `Omni: the image twice round, by angle; through the core, the image laid flat (no plain disc) (${[p1, p2, p3, p4, cl, cr].map(q => q.join(",")).join(" | ")})`);
    // 0.39: towards the edge the softer copy takes over; near the light the image is lifted.
    const fEdge = at(polarFar, 88, 30), fMid = at(polarFar, 45, 15), fCore = at(polarFar, -5, 0);
    // 0.50.34: along the bulb's curve (no height given: d²), so a quarter of it halfway out.
    check(fEdge[1] > 200 && fEdge[0] < 60 && fMid[1] > 30 && fMid[1] < 110 && fCore[1] < 60,
      `near and far images: the far one (green here) at the light's edge, a quarter halfway, little at the core (${[fEdge, fMid, fCore].map(q => q.join(",")).join(" | ")})`);
    const lift = at(polarFar, -5, 0), plain = cl;
    check(lift[0] >= plain[0] && lift.slice(0, 3).reduce((a, b) => a + b) > plain.slice(0, 3).reduce((a, b) => a + b) + 30,
      `brighter near the light (${lift} vs ${plain})`);
  }
}
// 0.50.13: the background layer's gobo by Brightness, with Brightness at 0.5 = core's 1.
{
  globalThis.game = { settings: { get: (m, k) => ({ "general.brightnessAt": 1 })[k] } };
  const { filterLevel, applyFilterLevel } = await import("../../scripts/shared.js");
  check(filterLevel(0) === 0 && filterLevel(0.5) === 1 && filterLevel(1) === 1 && Math.abs(filterLevel(0.25) - 0.5) < 1e-9,
    `filter level: none at Brightness 0, half at 0.25, full from 0.5 (${[0, 0.25, 0.5, 1].map(filterLevel)})`);
  const mk = name => ({ constructor: { name }, uniforms: { pnGoboCut: 0.3 } });
  const bg = mk("X"), il = mk("Y"), co = mk("Z");
  const src = { data: { luminosity: 0 }, layers: { background: { shader: bg }, illumination: { shader: il }, coloration: { mesh: { shader: co } } } };
  applyFilterLevel(src);
  check(bg.uniforms.pnGoboCut === 1 && il.uniforms.pnGoboCut === 0 && co.uniforms.pnGoboCut === 0, `Brightness 0: background layer's gobo cut, the others kept (${[bg, il, co].map(s => s.uniforms.pnGoboCut)})`);
  src.data.luminosity = 0.5; applyFilterLevel(src, [bg]);
  // 0.50.31: the background layer never takes the gobo (a gobo is light: it blends with other lights, its dark parts
  // only take away this light).
  check(bg.uniforms.pnGoboCut === 1, `Brightness 0.5: the background layer still without the gobo (${bg.uniforms.pnGoboCut})`);
}
console.log(fails ? `gobo: ${fails} FAILED` : `gobo: ${passes} passed`);
process.exit(fails ? 1 : 0);
