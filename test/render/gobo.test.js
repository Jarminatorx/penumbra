// Gobos (scripts/gobo.js, projection.js injectGobo): settings, built-in images (seamless), placement, and the
// injected shader in WebGL (tiled: repeats; single: dark outside the image; its call reads the real vUvs).
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { launchGL, newPage } from "./browser.mjs";

globalThis.canvas = { dimensions: { size: 100, sceneRect: { x: 0, y: 0, width: 2000, height: 1000 } } };
const { goboConfig, placedFrame, motionAt, builtinPixels, directionalGoboFrame, zoomFrame, preparePixels, blurFraction, omniStretch, scaleOf, fittedHalves, tileFor, slideFrame, slideToFloor, FLAT_SQUARES, coreScale } = await import("../../scripts/gobo.js");
const { projMap } = await import("../../scripts/projection.js");
const { MASK_PATCH } = await import("../../scripts/core/soft-geometry.js");
const { patchSource, registerPatch } = await import("../../scripts/host/shader-patch.js");
registerPatch(MASK_PATCH);
const injectMask = src => patchSource(src, ["mask"]);
const injectGobo = src => patchSource(src, ["gobo"]);
const projectUvs = src => patchSource(src, ["projection"]);
const projectSource = src => patchSource(src, ["projection", "gobo"]);
const { lampBlur, lampBlurAt, coreRadius, GOBO_BULB_SHARE } = await import("../../scripts/gobo.js");

describe("bulb blur and core", () => {
  // 0.53.0: sharp out to the core, then blurred towards the edge, reaching Bulb blur × the bulb there.
  const one = lampBlur({ px: 50 }, 600, 600, 150, 1), half = lampBlur({ px: 50 }, 600, 600, 150, 0.5), five = lampBlur({ px: 250 }, 600, 600, 150, 1);
  test("bulb blur: edge blur by the bulb and Bulb blur, core a share of the radius", () => {
    expect(Math.abs(one[0] - GOBO_BULB_SHARE * 100 / 600)).toBeLessThan(1e-9);
    expect(one[1]).toBe(0.25);
    expect(Math.abs(half[0] / one[0] - 0.5), "×0.5").toBeLessThan(1e-9);
    expect(Math.abs(five[0] / one[0] - 5), "×5").toBeLessThan(1e-9);
  });
  test("bulb blur: sharp in the core, blurrier outwards; no bulb or 0×, none; a core past the edge, none; no core, blurry from the light", () => {
    expect(lampBlurAt(one, 0)).toBe(0);
    expect(lampBlurAt(one, 0.25)).toBe(0);
    expect(lampBlurAt(one, 0.5)).toBeGreaterThan(0);
    expect(lampBlurAt(one, 0.5)).toBeLessThan(lampBlurAt(one, 1));
    expect(Math.abs(lampBlurAt(one, 1) - one[0])).toBeLessThan(1e-9);
    expect(lampBlur(null, 600, 600)[0]).toBe(0);
    expect(lampBlur({ px: 50 }, 600, 600, 0, 0)[0]).toBe(0);
    expect(lampBlurAt(lampBlur({ px: 50 }, 600, 600, 900, 1), 1)).toBe(0);
    expect(lampBlurAt(lampBlur({ px: 50 }, 600, 600, 0, 1), 0.1)).toBeGreaterThan(0);
  });
  test("core: half the Bright radius plus Core offset (scene units), never below 0", () => {
    const wasCanvas = globalThis.canvas;
    globalThis.canvas = { dimensions: { size: 100, distance: 5 } };
    try {
      expect(coreRadius({ data: { bright: 400 } }, null, { coreOffset: 0 })).toBe(200);
      expect(coreRadius(null, { config: { bright: 20 } }, { coreOffset: -5 })).toBe(100);
      expect(coreRadius({ data: { bright: 400 } }, null, { coreOffset: -50 })).toBe(0);
    } finally {
      globalThis.canvas = wasCanvas;
    }
  });
});

const doc = gobo => ({ flags: { penumbra: { gobo } } });
const dflt0 = () => goboConfig(doc({ image: "window" }));

describe("settings", () => {
  test("Bulb blur 1 and Core offset 0 by default; Bulb blur 0–4, 0 kept", () => {
    const d = goboConfig(doc({ image: "window" })), hi = goboConfig(doc({ image: "window", bulbBlur: 9, coreOffset: "-12" })), z = goboConfig(doc({ image: "window", bulbBlur: 0 }));
    expect(d.bulbBlur).toBe(1);
    expect(d.coreOffset).toBe(0);
    expect(hi.bulbBlur).toBe(4);
    expect(hi.coreOffset).toBe(-12);
    expect(z.bulbBlur).toBe(0);
  });
  test("no image, none, or custom without a path: no gobo", () => {
    expect(goboConfig(doc(undefined))).toBeNull();
    expect(goboConfig(doc({ image: "none" }))).toBeNull();
    expect(goboConfig(doc({ image: "custom", path: "" }))).toBeNull();
  });
  test("strength 0: no gobo", () => {
    expect(goboConfig(doc({ image: "stained", strength: 0 }))).toBeNull();
  });
  test("defaults: 6 squares, full strength", () => {
    const c = goboConfig(doc({ image: "stained" }));
    expect(c.scale).toBe(6);
    expect(c.strength).toBe(1);
  });
});

for (const name of ["stained", "window", "leaves"]) {
  describe(`built-in image ${name}`, () => {
    const N = 64;
    test("seamless enough", () => {
      const px = builtinPixels(name, N);
      let seam = 0, inner = 0;
      // Across the wrap (column N-1 → 0) the image changes no more than between neighbours inside it.
      for (let y = 0; y < N; y++) {
        const a = (y * N + N - 1) * 4, b = (y * N) * 4, m1 = (y * N + 30) * 4, m2 = (y * N + 31) * 4;
        seam += Math.abs(px[a] - px[b]); inner += Math.abs(px[m1] - px[m2]);
      }
      expect(px.length).toBe(N * N * 4);
      expect(seam, `wrap ${seam}, inside ${inner}`).toBeLessThanOrEqual(inner * 3 + N * 10);
    });
    test("the same on every client", () => {
      const px = builtinPixels(name, N);
      expect(Array.from(builtinPixels(name, N))).toEqual(Array.from(px));
    });
  });
}

describe("directional frame", () => {
  test("scene centre (no position), 4 squares, ×2 along the light at 30°", () => {
    const f = directionalGoboFrame(doc({ image: "stained", scale: 4 }), { toLight: 0, altitude: 30 });
    expect(f.cx).toBe(1000);
    expect(f.cy).toBe(500);
    expect(Math.abs(f.b - 200)).toBeLessThan(1e-9);
    expect(Math.abs(f.a - 400)).toBeLessThan(1e-9);
    expect(f.ux).toBe(1);
  });
  test("centred on the light's arrow (spin turns round it)", () => {
    const fa = directionalGoboFrame({ x: 300, y: 700, flags: { penumbra: { gobo: { image: "stained" } } } }, { toLight: 0, altitude: 45 });
    expect(fa.cx).toBe(300);
    expect(fa.cy).toBe(700);
  });
  test("low light: stretch capped at ×3", () => {
    expect(Math.abs(directionalGoboFrame(doc({ image: "stained", scale: 4 }), { toLight: 0, altitude: 5 }).a - 600)).toBeLessThan(1e-9);
  });
});

// 0.50.23: placement: Offset X / Y (shares of one image, along the frame's axes) and Rotation (degrees, round the new middle).
describe("placement", () => {
  const pc = goboConfig(doc({ image: "window", offsetX: 0.25, offsetY: -0.5, rotation: 90 }));
  const wrap = goboConfig(doc({ image: "window", offsetX: 9, rotation: 270 }));
  test("placement read: offsets clamped to ±4 images, rotation wrapped to −180–180", () => {
    expect(pc.offsetX).toBe(0.25);
    expect(pc.offsetY).toBe(-0.5);
    expect(pc.rotation).toBe(90);
    expect(wrap.offsetX).toBe(4);
    expect(wrap.rotation).toBe(-90);
    expect(dflt0().offsetX).toBe(0);
    expect(dflt0().rotation).toBe(0);
  });
  test("placedFrame: moved a quarter image along X, half an image back across Y, turned 90°; unplaced: the same frame", () => {
    const f = { cx: 100, cy: 200, ux: 1, uy: 0, a: 50, b: 30 };
    const m = placedFrame(f, pc);
    const near = (a, b) => Math.abs(a - b) < 1e-9;
    expect(near(m.cx, 125), "cx").toBe(true);
    expect(near(m.cy, 170), "cy").toBe(true);
    expect(near(m.ux, 0), "ux").toBe(true);
    expect(near(m.uy, 1), "uy").toBe(true);
    expect(m.a).toBe(50);
    expect(m.b).toBe(30);
    expect(placedFrame(f, dflt0())).toBe(f);
  });
});

describe("spot and defaults", () => {
  test("Scale (spot), Tile, Blur (clamped to 1), Brightness read", () => {
    const cfg = goboConfig(doc({ image: "window", zoom: 2, tile: true, blur: 3, gain: "1.5" }));
    expect(cfg.zoom).toBe(2);
    expect(cfg.tile).toBe("repeat");
    expect(cfg.blur).toBe(1);
    expect(cfg.gain).toBe(1.5);
    expect(goboConfig(doc({ image: "window", gain: 9 })).gain).toBe(4);
  });
  test("spotlight Scale 2: the image's frame twice as big", () => {
    const zf = zoomFrame(doc({ image: "window", zoom: 2 }), { cx: 0, cy: 0, ux: 1, uy: 0, a: 10, b: 5 });
    expect(zf.a).toBe(20);
    expect(zf.b).toBe(10);
  });
  test("defaults: as before (fills the pool once, sharp, brightness 1)", () => {
    const dflt = goboConfig(doc({ image: "window" }));
    expect(dflt.zoom).toBe(1);
    expect(dflt.blur).toBe(0);
    expect(dflt.gain).toBe(1);
  });
});

// Point lights, spin and drift.
describe("point lights", () => {
  test("point-light settings: projection (Omni by default; an old \"around\" reads as Omni), copies (whole), spin, drift", () => {
    const c = goboConfig(doc({ image: "dots", projection: "flat", copies: 7.6, spin: 30, drift: 1, driftAngle: 90 }));
    expect(c.projection).toBe("flat");
    expect(c.copies).toBe(8);
    expect(c.spin).toBe(30);
    expect(c.drift).toBe(1);
    expect(goboConfig(doc({ image: "dots" })).projection).toBe("omni");
    expect(goboConfig(doc({ image: "dots", projection: "around" })).projection).toBe("omni");
  });
  test("mirror-ball dots: bright spots on black", () => {
    const dots = builtinPixels("dots", 64);
    let bright = 0, dark = 0;
    for (let i = 0; i < dots.length; i += 4) { if (dots[i] > 200) bright++; else if (dots[i] < 10) dark++; }
    expect(bright, "bright texels").toBeGreaterThan(0);
    expect(dark, "dark texels").toBeGreaterThan(bright * 5);
  });
  // 0.50.25: motion from kit fx.js: Pulse, Spin and Drift as one map (motionAt), the warp's uniforms beside it.
  const fr = { cx: 0, cy: 0, ux: 1, uy: 0, a: 50, b: 50 }, LL = { x: 0, y: 0, r: 100 };
  const at = (look, t, tile = "repeat") => { const cfg = { fx: { ...goboConfig(doc({ image: "dots" })).fx, ...look, tile }, copies: 4, rotation: 0 }; return motionAt({ cfg, L: LL, frame: fr, polar: false }, t); };
  const read = (u, wx, wy) => { const ux = (wx + 100) / 200, uy = (wy + 100) / 200; return [u.pnGoboA[0] * ux + u.pnGoboA[1] * uy + u.pnGoboB[0], u.pnGoboA[2] * ux + u.pnGoboA[3] * uy + u.pnGoboB[1]]; };
  test("drift: 0.25 sq/s slides a 1-square image a quarter in 1 s, only while it tiles", () => {
    const still = read(at({}, 5), 0, 0), slid = read(at({ drift: 0.25 }, 1), 0, 0), slidOff = read(at({ drift: 0.25 }, 1, "off"), 0, 0);
    expect(Math.abs(still[0] - 0.5), "still").toBeLessThan(1e-9);
    expect(Math.abs(slid[0] - 0.25), "slid").toBeLessThan(1e-6);
    expect(Math.abs(slidOff[0] - 0.5), "slid, tile off").toBeLessThan(1e-9);
  });
  test("spin: 90°/s turns the image a quarter about its middle in 1 s", () => {
    const spun = read(at({ spin: 90 }, 1), 25, 0);
    expect(Math.abs(spun[0] - 0.5)).toBeLessThan(1e-6);
    expect(Math.abs(Math.abs(spun[1] - 0.5) - 0.25)).toBeLessThan(1e-6);
  });
  test("pulse: the image half again as big at the top of the pulse", () => {
    const pulsed = read(at({ pulse: 0.5, pulseSpeed: 0.25 }, 1), 25, 0);
    expect(Math.abs(pulsed[0] - (0.5 + 0.25 / 1.5))).toBeLessThan(1e-6);
  });
  test("the warp's uniforms: Swirl (radians), Ripple (standing, Ripple tint 1 by default: kit 1.10.0); none: skipped; mirror's tile index", () => {
    const warp = at({ swirl: 90, ripple: 0.5 }, 0);
    expect(warp.pnGoboFxA[0]).toBeGreaterThan(1.5);
    expect(warp.pnGoboFxA[2]).toBe(0.5);
    expect(warp.pnGoboFxB[3]).toBe(1);
    expect(at({}, 0).pnGoboFxB[3]).toBe(-1);
    expect(at({}, 0, "mirror").pnGoboFxTile).toBe(2);
  });
  // Omni: Spin turns the copies round the light, Rotation from where it starts; Pulse and Swirl on its own map.
  test("Omni: spin in copies' widths, Pulse's scale and Swirl's twist on its own map (the warp's Swirl off)", () => {
    const om = motionAt({ cfg: { fx: { ...goboConfig(doc({ image: "dots" })).fx, spin: 90, pulse: 0.2, pulseSpeed: 0.25, swirl: 45 }, copies: 4, rotation: 0 }, L: LL, polar: true }, 1);
    expect(Math.abs(om.pnGoboMove[0] - 1)).toBeLessThan(1e-6);
    expect(Math.abs(om.pnGoboOmni[0] - 1.2)).toBeLessThan(1e-6);
    expect(Math.abs(om.pnGoboOmni[1] - Math.PI / 4)).toBeLessThan(1e-6);
    expect(om.pnGoboFxA[0]).toBe(0);
  });
  // 0.50.26: Swirl speed's two readings (pnGoboFxD; Omni: pnGoboFlow), Scale X / Y and Fit, a Flat lamp's Tile.
  test("Swirl speed: the frame's two readings in pnGoboFxD, Omni's in pnGoboFlow (its own twist still)", () => {
    const sw = at({ swirl: 30, swirlSpeed: 30 }, 1.3);   // kit 1.10.0: Swirl speed needs Swirl
    const omf = motionAt({ cfg: { fx: { ...goboConfig(doc({ image: "dots" })).fx, swirl: 30, swirlSpeed: 30 }, copies: 4, rotation: 0 }, L: LL, polar: true }, 1.3);
    expect(sw.pnGoboFxD[3]).toBe(1);
    expect(at({}, 0).pnGoboFxD[3]).toBe(0);
    expect(omf.pnGoboFlow[3]).toBe(1);
    expect(omf.pnGoboFxD[3]).toBe(0);
    expect(Math.abs(omf.pnGoboOmni[1] - Math.PI / 6)).toBeLessThan(1e-6);
  });
  // 0.50.30: motion clocks: a new speed carries on from where the image is (Spin 0 → 1°/s after 1000 s barely turns
  // it; one clock since the page loaded put it 1000° round). Each motion keeps its own time.
  describe("motion clocks", () => {
    const cfgOf = look => ({ fx: { ...goboConfig(doc({ image: "dots" })).fx, ...look, tile: "repeat" }, copies: 4, rotation: 0 });
    const mA = (look, t, clock) => motionAt({ cfg: cfgOf(look), L: LL, frame: fr, polar: false, clock }, t);
    test("Spin's clock: 0 → 1°/s → 2°/s carries on", () => {
      const p0 = read(mA({ spin: 0 }, 1000, "clk-a"), 25, 0), p1 = read(mA({ spin: 1 }, 1000.5, "clk-a"), 25, 0), p2 = read(mA({ spin: 2 }, 1001, "clk-a"), 25, 0);
      const turned = p => Math.atan2(p[1] - 0.5, p[0] - 0.5) * 180 / Math.PI;
      const old = read(mA({ spin: 1 }, 1000.5, null), 25, 0);
      // Seen at 1000.5 starting: from 0 there; at 1001 it has turned 0.5° (now at 2°/s, from there).
      const p3 = read(mA({ spin: 2 }, 1001.5, "clk-a"), 25, 0);
      expect(Math.abs(turned(p0)), "p0").toBeLessThan(1e-6);
      expect(Math.abs(turned(p1)), "p1").toBeLessThan(1e-6);
      expect(Math.abs(Math.abs(turned(p2)) - 0.5), "p2").toBeLessThan(1e-3);
      expect(Math.abs(Math.abs(turned(p3)) - 1.5), "p3").toBeLessThan(1e-3);
      expect(Math.abs(Math.abs(turned(old)) - 0.5), "one clock").toBeGreaterThan(10);
    });
    test("Drift's clock: a new speed starts from where the image is", () => {
      const q0 = read(mA({ drift: 0.25, spin: 0 }, 50, "clk-b"), 0, 0), q1 = read(mA({ drift: 0.5, spin: 0 }, 50, "clk-b"), 0, 0);
      expect(Math.abs(q0[0] - q1[0])).toBeLessThan(1e-9);
    });
  });
  // 0.50.30: Omni's core finer with many copies (half the size at 24 against before); Drift zooms it (pnGoboCoreZ).
  describe("Omni's core", () => {
    const before = (c, k) => Math.sqrt(c / 1.2566 * (k / Math.atan(k)));
    test("Omni's core: as before up to 5 copies, half the size at 24", () => {
      expect(Math.abs(coreScale(5, 3) - before(5, 3))).toBeLessThan(1e-9);
      expect(Math.abs(coreScale(24, 3) / before(24, 3) - 2)).toBeLessThan(0.05);
      expect(coreScale(3, 3)).toBe(before(3, 3));
    });
    test("Omni's core zooms out with Drift", () => {
      const z = s => motionAt({ cfg: { fx: { ...goboConfig(doc({ image: "dots", drift: s })).fx }, copies: 4, rotation: 0 }, L: LL, polar: true, k: 3 }, 0.3).pnGoboCoreZ;
      expect(z(2)[1]).toBe(1);
      expect(z(2)[0]).toBeGreaterThan(0);
      expect(z(0)[1], "none still").toBe(0);
    });
  });
  // 0.50.28 (kit 1.10.0): a Flat point light's Scale 1 = 8 squares; an older one's `scale` read in those units.
  test("Flat point light: Scale 1 = 8 squares (default 1; an older Size 8 reads as 1, 4 as 0.5)", () => {
    const f8 = scaleOf({ scale: 8, projection: "flat" }, "point"), f4 = scaleOf({ scale: 4, projection: "flat" }, "point"), f0 = scaleOf({ projection: "flat" }, "point"), fS = scaleOf({ projection: "flat", scaleX: 2 }, "point");
    expect(f8.scaleX).toBe(1);
    expect(f4.scaleX).toBe(0.5);
    expect(f0.scaleX).toBe(1);
    expect(fS.scaleX).toBe(2);
    expect(FLAT_SQUARES).toBe(8);
  });
  // Omni: Drift's sign goes through (negative: inwards), kit 1.10.0's −10…10.
  test("Omni: Drift negative runs inwards", () => {
    const omd = s => motionAt({ cfg: { fx: { ...goboConfig(doc({ image: "dots", drift: s })).fx }, copies: 4, rotation: 0 }, L: LL, polar: true }, 0.3).pnGoboMove[1];
    expect(omd(2)).toBeGreaterThan(0);
    expect(omd(-2)).toBeLessThan(0);
    expect(Math.abs(omd(2) + omd(-2))).toBeLessThan(1e-6);
  });
  test("Scale X / Y: blank reads the old Size (squares; a spotlight's Zoom), a negative one flips, 0 isn't a size", () => {
    const sOld = scaleOf({ scale: 8 }, "point"), sNew = scaleOf({ scale: 8, scaleX: 3, scaleY: -2 }, "point"), sSpot = scaleOf({ zoom: 2 }, "spot"), sNone = scaleOf({}, "directional");
    expect(sOld.scaleX).toBe(8);
    expect(sOld.scaleY).toBe(8);
    expect(sNew.scaleX).toBe(3);
    expect(sNew.scaleY).toBe(-2);
    expect(sSpot.scaleX).toBe(2);
    expect(sNone.scaleX).toBe(6);
    expect(scaleOf({ scaleX: 0 }, "spot").scaleX).toBe(1);
  });
  test("Fit: Stretch takes the frame's shape; Fit inside it and Cover over it keep the image's; then Scale X / Y", () => {
    const fh = (fit, ar) => fittedHalves(40, 20, { fit, scaleX: 1, scaleY: 1 }, ar);
    expect(fh("stretch", 1).a).toBe(40);
    expect(fh("stretch", 1).b).toBe(20);
    expect(fh("fit", 1).a).toBe(20);
    expect(fh("fit", 1).b).toBe(20);
    expect(fh("cover", 1).a).toBe(40);
    expect(fh("cover", 1).b).toBe(40);
    expect(fh("fit", 4).a).toBe(40);
    expect(fh("fit", 4).b).toBe(10);
    expect(fittedHalves(40, 20, { fit: "stretch", scaleX: 2, scaleY: -1 }, 1).a).toBe(80);
    expect(fittedHalves(40, 20, { fit: "stretch", scaleX: 2, scaleY: -1 }, 1).b).toBe(-20);
  });
  test("Tile: a Flat lamp may be Off (one image; one never set still repeats as before); Omni and directional lights always tile", () => {
    expect(tileFor({ projection: "flat" }, "point")).toBe("repeat");
    expect(tileFor({ projection: "flat", tile: "off" }, "point")).toBe("off");
    expect(tileFor({ tile: "off" }, "point")).toBe("repeat");
    expect(tileFor({ tile: "off" }, "directional")).toBe("repeat");
    expect(tileFor({ tile: "mirror" }, "spot")).toBe("mirror");
    expect(tileFor({}, "spot")).toBe("off");
  });
  // 0.50.27: a spotlight's slide in perspective: the beam's axis lands on the image's middle, the cone's edge on the
  // image's edge, and the pool's middle isn't the image's (the far side of a tilted pool is longer: its copies bigger).
  describe("spotlight slide", () => {
    let spotGeometry, geom, Lsq, fr, cfgS;
    beforeAll(async () => {
      ({ spotGeometry } = await import("../../scripts/core/spot-geometry.js"));
      geom = spotGeometry({ lx: 0, ly: 0, lz: 400, tx: 600, ty: 0, tz: 0, cone: 40, penumbra: 0, range: 5000 });
      Lsq = { x: 0, y: 0, r: geom.radius + 50 };
      fr = slideFrame(geom, Lsq, 100);
      cfgS = { fx: { ...goboConfig(doc({ image: "dots" })).fx, tile: "off" }, copies: 4, rotation: 0 };
    });
    test("spotlight slide in perspective: target at the image's middle, cone edges at its edges, the pool's middle past it: the far side stretched", () => {
      const u = motionAt({ cfg: cfgS, L: Lsq, frame: fr, polar: false }, 0);
      const qAt = (x, y) => { const ux = (x - (Lsq.x - Lsq.r)) / (2 * Lsq.r), uy = (y - (Lsq.y - Lsq.r)) / (2 * Lsq.r), w = u.pnGoboP[0] * ux + u.pnGoboP[1] * uy + u.pnGoboP[2] + 1;
        return [(u.pnGoboA[0] * ux + u.pnGoboA[1] * uy + u.pnGoboB[0]) / w, (u.pnGoboA[2] * ux + u.pnGoboA[3] * uy + u.pnGoboB[1]) / w]; };
      const xs = geom.outerPts.map(p => p[0]), near = Math.min(...xs), far = Math.max(...xs);
      const qT = qAt(600, 0), qN = qAt(near, 0), qF = qAt(far, 0), qM = qAt((near + far) / 2, 0);
      const back = slideToFloor(fr.persp, 0, 0);
      expect(Math.abs(qT[0] - 0.5), "target x").toBeLessThan(1e-6);
      expect(Math.abs(qT[1] - 0.5), "target y").toBeLessThan(1e-6);
      expect(Math.abs(qN[0]), "near edge").toBeLessThan(0.02);
      expect(Math.abs(qF[0] - 1), "far edge").toBeLessThan(0.02);
      expect(qM[0], "pool's middle").toBeGreaterThan(0.53);
      expect(Math.abs(back.x - 600), "back to the floor").toBeLessThan(1e-6);
    });
    // 0.50.28 (kit 1.10.0): the slide's edge at the middle of the soft edge, so Penumbra angle scales it both ways.
    test("spotlight slide: Penumbra angle scales the image both ways, smoothly (half its angle)", () => {
      const edgeAt = pen => { const gm = spotGeometry({ lx: 0, ly: 0, lz: 400, tx: 600, ty: 0, tz: 0, cone: 40, penumbra: pen, range: 5000 }); return slideFrame(gm, Lsq, 100).persp.tan; };
      const t0 = edgeAt(0), tm = edgeAt(-8), tp = edgeAt(8), tp2 = edgeAt(4);
      expect(tm, "tm < t0").toBeLessThan(t0);
      expect(tp, "tp > t0").toBeGreaterThan(t0);
      expect(tp2, "tp2 > t0").toBeGreaterThan(t0);
      expect(tp2, "tp2 < tp").toBeLessThan(tp);
      expect(Math.abs(Math.atan(tp) - Math.atan(t0) - 4 * Math.PI / 180), "outwards").toBeLessThan(1e-3);
      expect(Math.abs(Math.atan(t0) - Math.atan(tm) - 4 * Math.PI / 180), "inwards").toBeLessThan(1e-3);
    });
  });
  // Omni's stretch: a lamp low over the floor (reach ÷ height) stretches the image towards the edge more.
  test("Omni stretch: the light's reach over its height (3 without a height, at most 8)", () => {
    expect(omniStretch(600, 5, 20)).toBe(6);
    expect(omniStretch(600, 50, 20)).toBeLessThan(1);
    expect(omniStretch(600, 0, 20)).toBe(3);
    expect(omniStretch(6000, 1, 20)).toBe(8);
  });
});

// The grid test card: 8 × 8 coloured cells, white numbers (cell 1 top left), dark lines.
test("grid: numbered cells, dark lines, a hue per column", () => {
  const N = 512, px = builtinPixels("grid", N), cs = N / 8;
  const at = (x, y) => { const i = (y * N + x) * 4; return [px[i], px[i + 1], px[i + 2]]; };
  let white1 = 0, white64 = 0;
  for (let y = 0; y < cs; y++) for (let x = 0; x < cs; x++) { if (at(x, y).every(v => v === 255)) white1++; if (at(N - cs + x, N - cs + y).every(v => v === 255)) white64++; }
  const hueA = at(cs + 5, 5), hueB = at(4 * cs + 5, 5), line = at(0, 10);
  expect(white1, "white digits in cell 1").toBeGreaterThan(20);
  expect(white64, "white digits in cell 64").toBeGreaterThan(white1);
  line.forEach((v, i) => expect(v, `line channel ${i}`).toBeLessThan(30));
  expect(Math.abs(hueA[0] - hueB[0]) + Math.abs(hueA[2] - hueB[2]), "hue difference").toBeGreaterThan(60);
});

// Blur, saturation and contrast are baked into the image (one texture read per pixel).
describe("baked image processing", () => {
  const N = 64, px = new Uint8ClampedArray(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = (y * N + x) * 4, red = (x < N / 2) === (y < N / 2); px[i] = red ? 255 : 0; px[i + 2] = red ? 0 : 255; px[i + 3] = 255; }
  const mid = (o, x, y) => { const s = o.w / N, i = (Math.floor(y * s) * o.w + Math.floor(x * s)) * 4; return [o.px[i], o.px[i + 1], o.px[i + 2]]; };
  test("blur 0: the image as it is", () => {
    const a = mid(preparePixels(px, N, N, { frac: blurFraction(0) }), 16, 16);
    expect(a[0]).toBeGreaterThan(240);
    expect(a[2]).toBeLessThan(15);
  });
  test("blur 1: the colours run together, on a small copy", () => {
    const soft = preparePixels(px, N, N, { frac: blurFraction(1) });
    const b = mid(soft, 16, 16);
    expect(b[0]).toBeGreaterThan(90);
    expect(b[0]).toBeLessThan(200);
    expect(b[2]).toBeGreaterThan(50);
    expect(b[2]).toBeLessThan(170);
    expect(soft.w, "copy width").toBeLessThanOrEqual(128);
  });
  test("blur at the edge: a repeating image blends with the far side; a slide keeps its own edge colour, no dark rim", () => {
    const wrapEdge = mid(preparePixels(px, N, N, { frac: 0.1, wrap: true }), 0, 16), slideEdge = mid(preparePixels(px, N, N, { frac: 0.1, wrap: false }), 0, 16);
    expect(wrapEdge[2], "wrap").toBeGreaterThan(40);
    expect(slideEdge[2], "slide blue").toBeLessThan(10);
    expect(slideEdge[0], "slide red").toBeGreaterThan(240);
  });
  test("Saturation -1: a grey image", () => {
    const g = mid(preparePixels(px, N, N, { saturation: -1 }), 16, 16);
    expect(Math.abs(g[0] - g[1])).toBeLessThan(3);
    expect(Math.abs(g[1] - g[2])).toBeLessThan(3);
  });
  test("Contrast -1: flat grey", () => {
    const flat = mid(preparePixels(px, N, N, { contrast: -1 }), 16, 16);
    flat.forEach((v, i) => expect(Math.abs(v - 128), `channel ${i}`).toBeLessThan(3));
  });
  test("blur fraction: none at 0 (0.50.30), 30% of the image at 1, finer low down", () => {
    expect(blurFraction(0)).toBe(0);
    expect(Math.abs(blurFraction(1) - 0.3)).toBeLessThan(1e-9);
    expect(blurFraction(0.5)).toBeLessThan(0.15);
  });
});

const frag = `precision mediump float;
varying vec2 vUvs;
void main() { gl_FragColor = vec4(1.0); }`;
const out = injectGobo(frag);
describe("injection", () => {
  test("injected at the end of main (lit part only with Soft Shadows)", () => {
    expect(out.includes("gl_FragColor.rgb *= penumbraGobo(vUvs, 1.0);"), "call").toBe(true);
    expect(out.includes("#ifdef PENUMBRA_SOFT"), "soft guard").toBe(true);
  });
  test("gobo in before a projected animation: its calls keep the real position", () => {
    const later = projectUvs(injectGobo("precision mediump float;\nvarying vec2 vUvs;\nvoid main() { gl_FragColor = vec4(vUvs, 0.0, 1.0); }"));
    expect(later.includes("penumbraGobo(vUvs, penumbraLit(vUvs))"), "lit call").toBe(true);
    expect(later.includes("penumbraGobo(vUvs, 1.0)"), "plain call").toBe(true);
    expect(later.includes("vec4(pnUvs, 0.0, 1.0)"), "projected").toBe(true);
  });
  test("with a projected animation: the gobo still reads the real position", () => {
    const both = projectSource("precision mediump float;\nvarying vec2 vUvs;\nvoid main() { gl_FragColor = vec4(vUvs, 0.0, 1.0); }");
    expect(both.includes("penumbraGobo(vUvs, 1.0)"), "plain call").toBe(true);
    expect(both.includes("vec4(pnUvs, 0.0, 1.0)"), "projected").toBe(true);
  });
});

// WebGL: a 2×2 checker gobo (red / blue), placed by a map from the light's square.
const L = { x: 0, y: 0, r: 100 };
const frame = { cx: 0, cy: 0, ux: 1, uy: 0, a: 25, b: 25 };   // one copy 50 px wide, centred on the light
const M = projMap(L, frame);
let page;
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

describe("the injected shader in WebGL", () => {
  let browser, fxm, WU, WF;
  let tiled, single, dimmer, singleBright, brighter, white, banded, polar, polarFar, shadowA, shadowB, litSoft, cutAll, cutHalf, warped, clampTiled, clampMirror, flowed, es3, es3Log;
  beforeAll(async () => {
    browser = await launchGL();
    page = await newPage(browser);
    tiled = await run(1); single = await run(0); dimmer = await run(1, [0, 0.5]); singleBright = await run(0, [0, 4]);
    brighter = await run(1, [0, 2]); white = await run(1, [0, 4]);
    // 0.50.28 (kit 1.10.0): Tile Off fades out past the image's edge over the band in pnGoboFx.x (as wide as its blur).
    banded = await run(0, [0.2, 1]);
    polar = await polarRun({});
    polarFar = await polarRun({ far: true, near: 0.4 });
    // With Soft Shadows (either patch first): in a shadow (darkness 0.8), what gets through came through the image too (0.50.30).
    const softFirst = injectGobo(injectMask(frag)), goboFirst = injectMask(injectGobo(frag));
    shadowA = await run(1, [0, 3], softFirst, { r: 255, enabled: 1.2 }); shadowB = await run(1, [0, 3], goboFirst, { r: 255, enabled: 1.2 });
    litSoft = await run(1, [0, 1], goboFirst, { r: 0, enabled: 1.2 });
    // 0.50.13: the background layer at Brightness 0 (pnGoboCut 1): no image at all; halfway (0.5): half of it.
    cutAll = await run(1, [0, 1], out, null, 1); cutHalf = await run(1, [0, 1], out, null, 0.5);
    // 0.50.25: the warp in the gobo shader against kit fx.js's CPU twin (Swirl 120°, Ripple 0.8, travelling).
    fxm = await import("../../node_modules/panel-kit/fx.js");
    WU = fxm.fxUniforms({ swirl: 120, swirlRadius: 1, ripple: 0.8, rippleSize: 0.25, rippleAngle: 30 }, 0.7, { w: 0.5, h: 0.5 });
    warped = await run(1, [0, 1], out, null, 0, WU);
    // 0.50.26: the shader tiles the image itself (Repeat and Mirror on the canvas), and Swirl speed reads it twice.
    clampTiled = await run(1, [0, 1], out, null, 0, null, { clamp: true, fxTile: 1 });
    clampMirror = await run(1, [0, 1], out, null, 0, null, { clamp: true, fxTile: 2 });
    WF = fxm.fxUniforms({ swirl: 60, swirlRadius: 1.5, swirlSpeed: 40 }, 1.1, { w: 0.5, h: 0.5 });
    flowed = await run(1, [0, 1], out, null, 0, WF, { fxTile: 1 });
    // ES 3 (Foundry's own light shaders): the gobo reads with textureGrad (no mipmap seam where it tiles) and compiles.
    es3 = injectGobo("#version 300 es\nprecision mediump float;\nin vec2 vUvs;\nout vec4 fragColor;\nvoid main() { fragColor = vec4(1.0); }");
    es3Log = await page.evaluate(fs => { const gl = document.createElement("canvas").getContext("webgl2"); if (!gl) return "no webgl2"; const sh = gl.createShader(gl.FRAGMENT_SHADER); gl.shaderSource(sh, fs); gl.compileShader(sh); return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? "" : gl.getShaderInfoLog(sh); }, es3);
  });
  afterAll(async () => { await browser?.close(); });

  test("ES 3 gobo shader: tiles in the shader with textureGrad, and compiles", () => {
    expect(es3.includes("textureGrad"), "textureGrad").toBe(true);
    expect(es3Log, "compile log").toBe("");
  });

  describe("the warp against kit fx.js", () => {
    // Checker 2 × 2 (red top-left: texel (0,0) red, (1,0) blue, (0,1) blue, (1,1) red), repeating; nearest filtering.
    const colourAt = q => { const i = Math.floor(((q.x % 1) + 1) % 1 * 2), j = Math.floor(((q.y % 1) + 1) % 1 * 2); return (i + j) % 2 === 0 ? "red" : "blue"; };
    test("the warp moves the image", () => {
      let moved = 0;
      for (let o = 0; o < 64 * 64 * 4; o += 4) if (Math.abs((warped.px?.[o] ?? 0) - (tiled.px?.[o] ?? 0)) > 100) moved++;
      expect(moved, "texels changed").toBeGreaterThan(40);
    });
    test("the gobo shader's warp matches kit fx.js's CPU twin", () => {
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
      expect(warped.error, "GLSL error").toBeFalsy();
      expect(n, "samples").toBeGreaterThan(40);
      expect(agree, `of ${n} samples`).toBe(n);
    });
  });

  describe("tiling in the shader", () => {
    const red = p => p[0] > 200 && p[2] < 50, blue = p => p[2] > 200 && p[0] < 50;
    // One copy is 50 px (texels of 25 px); with the texture clamped, only the shader's tiling can repeat it.
    test("Tile Repeat on a texture that doesn't wrap: the shader repeats it", () => {
      expect(clampTiled.error, "GLSL error").toBeFalsy();
      expect(red(at(clampTiled, -62, -12)), "left").toBe(true);
      expect(red(at(clampTiled, 38, 38)), "right").toBe(true);
    });
    // Mirror: the copy to the left is flipped, so the colour runs on across the join (Repeat: the other one).
    test("Tile Mirror on the canvas: every other copy flipped", () => {
      expect(clampMirror.error, "GLSL error").toBeFalsy();
      expect(red(at(clampMirror, -37, -12)), "mirror left of the join").toBe(true);
      expect(red(at(clampMirror, -12, -12)), "mirror right of the join").toBe(true);
      expect(blue(at(clampTiled, -37, -12)), "repeat left of the join").toBe(true);
    });
    // Swirl speed: the shader's two readings, mixed, against fxWarpU's (x, y) and (x2, y2) by mix.
    test("Swirl speed: the shader's two readings, mixed, match fx.js's", () => {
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
      expect(flowed.error, "GLSL error").toBeFalsy();
      expect(WF.D[3]).toBe(1);
      expect(n, "samples").toBeGreaterThan(30);
      // A sample by a seam may take another mip level in WebGL 1.
      expect(agree, `of ${n} samples`).toBeGreaterThanOrEqual(0.95 * n);
    });
  });

  describe("images through the shader", () => {
    const isRed = p => p[0] > 200 && p[2] < 50, isBlue = p => p[2] > 200 && p[0] < 50, isDark = p => p.every(v => v < 20);
    test("GLSL: no compile or link errors", () => {
      const errs = [tiled, single, shadowA, shadowB, litSoft].map(r => r.error).filter(Boolean);
      expect(errs).toEqual([]);
    });
    test("inside the copy: the image", () => {
      expect(isRed(at(tiled, -12, -12)), "red").toBe(true);
      expect(isBlue(at(tiled, 12, -12)), "blue").toBe(true);
    });
    test("tiled: it repeats every 50 px", () => {
      expect(isRed(at(tiled, -62, -12)), "left").toBe(true);
      expect(isRed(at(tiled, 38, 38)), "right").toBe(true);
    });
    test("single (spotlight): dark outside the image", () => {
      expect(isRed(at(single, -12, -12)), "image").toBe(true);
      expect(isDark(at(single, -62, -12)), "left").toBe(true);
      expect(isDark(at(single, 60, 60)), "right").toBe(true);
    });
    // 0.50.30: the soft edge is centred on the image's edge (half at it), as wide each way as the band.
    test("Tile Off: a soft edge centred on the image's edge", () => {
      const inner = at(banded, 19, -12), just = at(banded, 26, -12), past = at(banded, 45, -12), sharp = at(single, 28, -12);
      expect(banded.error, "GLSL error").toBeFalsy();
      expect(inner[2], "inside").toBeGreaterThan(170);
      expect(just[2], "at it").toBeGreaterThan(60);
      expect(just[2], "at it").toBeLessThan(200);
      expect(isDark(past), "past the band").toBe(true);
      expect(isDark(sharp), "no band").toBe(true);
      expect(isRed(at(banded, -12, -12)), "image").toBe(true);
    });
    test("Brightness 0.5: half the light through the image", () => {
      const d = at(dimmer, -12, -12);
      expect(Math.abs(d[0] - 128)).toBeLessThan(8);
      expect(d[2]).toBeLessThan(20);
    });
    test("Brightness 4 on a single slide: still dark outside it", () => {
      expect(isDark(at(singleBright, -62, -12))).toBe(true);
    });
    test("Brightness 2: red at full and washing towards white", () => {
      const b2 = at(brighter, -12, -12);
      expect(b2[0]).toBeGreaterThan(250);
      expect(b2[1]).toBeGreaterThan(70);
      expect(b2[1]).toBeLessThan(100);
    });
    test("Brightness 4: all white", () => {
      at(white, -12, -12).forEach((v, i) => expect(v, `channel ${i}`).toBeGreaterThan(250));
    });
    // 0.50.30: what a shadow lets through came through the image too (a shadow where the image is dark stays dark).
    // Here Brightness 3 on red: (1, 0.67, 0.67) × 0.2.
    test("in a shadow: 0.2 of the light, through the image (Brightness 3 on red), either patch first", () => {
      for (const [which, res] of [["Soft Shadows first", shadowA], ["gobo first", shadowB]]) {
        const p = at(res, -12, -12);
        expect(Math.abs(p[0] - 51), `${which} red`).toBeLessThan(6);
        expect(Math.abs(p[1] - 34), `${which} green`).toBeLessThan(6);
        expect(Math.abs(p[2] - 34), `${which} blue`).toBeLessThan(6);
      }
    });
    test("lit, with Soft Shadows: the image", () => {
      expect(isRed(at(litSoft, -12, -12))).toBe(true);
    });
    test("pnGoboCut 1 (background layer, Brightness 0): no image, the light as it is", () => {
      at(cutAll, 12, -12).forEach((v, i) => expect(v, `channel ${i}`).toBeGreaterThan(250));
    });
    test("pnGoboCut 0.5: half the image", () => {
      const ch = at(cutHalf, 12, -12);
      expect(Math.abs(ch[0] - 128)).toBeLessThan(8);
      expect(ch[2]).toBeGreaterThan(250);
    });
    test("GLSL (round the light): no compile errors", () => {
      expect(polar.error).toBeUndefined();
    });
    test("Omni: the image twice round, by angle; through the core, the image laid flat (no plain disc)", () => {
      // Angle from the light's centre (world 0,0): 0–90° first copy's left half (red), 90–180° its right half (blue)...
      const p1 = at(polar, 60, 20), p2 = at(polar, -20, 60), p3 = at(polar, -60, -20), p4 = at(polar, 20, -60);
      // The core (0.38): the image laid flat, centred on the bulb: red just left of it, blue just right (not a plain disc).
      const cl = at(polar, -5, 0), cr = at(polar, 5, 0);
      expect(isRed(p1), "0–90°").toBe(true);
      expect(isBlue(p2), "90–180°").toBe(true);
      expect(isRed(p3), "180–270°").toBe(true);
      expect(isBlue(p4), "270–360°").toBe(true);
      expect(isRed(cl), "core left").toBe(true);
      expect(isBlue(cr), "core right").toBe(true);
    });
    test("near and far images: the far one (green here) at the light's edge, a quarter halfway, little at the core", () => {
      // 0.39: towards the edge the softer copy takes over; near the light the image is lifted.
      const fEdge = at(polarFar, 88, 30), fMid = at(polarFar, 45, 15), fCore = at(polarFar, -5, 0);
      // 0.50.34: along the bulb's curve (no height given: d²), so a quarter of it halfway out.
      expect(fEdge[1], "edge green").toBeGreaterThan(200);
      expect(fEdge[0], "edge red").toBeLessThan(60);
      expect(fMid[1], "halfway green").toBeGreaterThan(30);
      expect(fMid[1], "halfway green").toBeLessThan(110);
      expect(fCore[1], "core green").toBeLessThan(60);
    });
    test("brighter near the light", () => {
      const lift = at(polarFar, -5, 0), plain = at(polar, -5, 0);
      expect(lift[0]).toBeGreaterThanOrEqual(plain[0]);
      expect(lift.slice(0, 3).reduce((a, b) => a + b)).toBeGreaterThan(plain.slice(0, 3).reduce((a, b) => a + b) + 30);
    });
  });
});

// 0.50.13: the background layer's gobo by Brightness, with Brightness at 0.5 = core's 1.
describe("filter level", () => {
  let filterLevel, applyFilterLevel, bg, src;
  beforeAll(async () => {
    globalThis.game = { settings: { get: (m, k) => ({ "general.brightnessAt": 1 })[k] } };
    ({ filterLevel, applyFilterLevel } = await import("../../scripts/shared.js"));
    const mk = name => ({ constructor: { name }, uniforms: { pnGoboCut: 0.3 } });
    bg = mk("X");
    src = { data: { luminosity: 0 }, layers: { background: { shader: bg }, illumination: { shader: mk("Y") }, coloration: { mesh: { shader: mk("Z") } } } };
  });
  test("filter level: none at Brightness 0, half at 0.25, full from 0.5", () => {
    expect(filterLevel(0)).toBe(0);
    expect(filterLevel(0.5)).toBe(1);
    expect(filterLevel(1)).toBe(1);
    expect(Math.abs(filterLevel(0.25) - 0.5)).toBeLessThan(1e-9);
  });
  test("Brightness 0: background layer's gobo cut, the others kept", () => {
    applyFilterLevel(src);
    expect(src.layers.background.shader.uniforms.pnGoboCut, "background").toBe(1);
    expect(src.layers.illumination.shader.uniforms.pnGoboCut, "illumination").toBe(0);
    expect(src.layers.coloration.mesh.shader.uniforms.pnGoboCut, "coloration").toBe(0);
  });
  // 0.50.31: the background layer never takes the gobo (a gobo is light: it blends with other lights, its dark parts
  // only take away this light).
  test("Brightness 0.5: the background layer still without the gobo", () => {
    src.data.luminosity = 0.5; applyFilterLevel(src, [bg]);
    expect(bg.uniforms.pnGoboCut).toBe(1);
  });
});
