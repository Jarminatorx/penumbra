import { beforeAll, describe, expect, test } from "vitest";
import { chromium, newPage, serve, shotPath, writeDataUrl } from "./browser.mjs";

const run = page => page.evaluate(async () => (await pageImport("http://test/test/render/volume-pixi-page.js")).run());

let r;
beforeAll(async () => {
  const browser = await chromium.launch();
  try {
    const page = await newPage(browser, { viewport: { width: 1200, height: 600 } });
    await serve(page, "http://test", "<!doctype html><body></body>");
    await page.goto("http://test/");
    await page.addScriptTag({ url: "http://test/pixi.js" });
    const result = await run(page);
    r = result.r;
    const out = shotPath("penumbra-volume-pixi.png");
    if (out) writeDataUrl(out, result.dataUrl);
  } finally {
    await browser.close();
  }
});

const near = (a, b, eps = 1e-6) => a.forEach((v, i) => expect(Math.abs(v - b[i])).toBeLessThan(eps));
const ratio = (v, f) => v / Math.max(f, 1e-3);

test("settings (volumes.*)", () => {
  for (const k of ["enabled", "thisClient", "daylight", "defaultOn", "look"]) expect(r.settingKeys, k).toContain(`volumes.${k}`);
  expect(r.settingKeys).not.toContain("volumes.quality");
  expect(r.settingKeys).toContain("general.quality");
  expect(r.enabledSetting.scope).toBe("world");
  expect(r.enabledSetting.requiresReload).toBe(false);
});
test("api", () => {
  expect(r.api).toEqual({ refresh: "function", getVolume: "function", active: true });
});
test("air colour: none or black is white light", () => {
  near(r.air.none, [1, 1, 1]);
  near(r.air.black, [1, 1, 1]);
  near(r.air.blackFull, [1, 1, 1]);
});
test("air colour: full colour at Intensity 0.5 and above, paler below", () => {
  const blue = [0, 0.48, 1];
  near(r.air.blue05, blue);
  near(r.air.blue1, blue);
  near(r.air.blue025, [0.5, 0.74, 1]);
  near(r.air.blue0, [1, 1, 1]);
});
test("one mesh per light with volumes (the standalone module's flags still read)", () => {
  expect(r.ids).toEqual(["dir", "legacy", "point", "spot"]);
});
test("each light's layer masked by its full-resolution shape", () => {
  expect(r.masked).not.toContain(false);
});
test("default quality: medium (soft part in a reduced-resolution texture + full-resolution motes)", () => {
  expect(r.defaultQuality.setting).toBe("auto");
  expect(r.defaultQuality.level).toBe(3);
  for (const l of r.defaultQuality.layers) expect(l).toEqual({ n: 2, texture: true, motes: true });
});
test("dark outside masks", () => {
  expect(r.bg).toBeLessThan(26);
});
test("point light draws", () => {
  expect(r.pointV).toBeGreaterThan(r.bg + 4);
});
test("spot beam draws", () => {
  expect(r.spotV).toBeGreaterThan(r.bg + 4);
});
test("directional draws", () => {
  expect(r.dirV).toBeGreaterThan(r.bg + 4);
});
test("a wall across a spotlight's beam: the air past it dark, before it kept", () => {
  const { before, walled } = r.wall;
  expect(walled.far).toBeLessThan(r.bg + 3);
  expect(before.far).toBeGreaterThan(r.bg + 4);
  expect(Math.abs(walled.near - before.near)).toBeLessThan(3);
  expect(walled.walls).toHaveLength(1);
});
test("a wall that lets light through doesn't stop the beam", () => {
  expect(Math.abs(r.wall.open - r.wall.before.far)).toBeLessThan(3);
});
test("token vision: volumes show within the line of sight (wider than the vision range), not outside it", () => {
  expect(r.vision.seen.point).toBeGreaterThan(r.bg + 4);
  expect(r.vision.seen.spot).toBeLessThan(r.bg + 3);
});
test("token vision with no vision source: a player sees nothing, the GM (no token selected) everything; no token vision: everything again", () => {
  expect(r.vision.blind).toBeLessThan(r.bg + 3);
  expect(r.vision.gmNone).toBeGreaterThan(r.bg + 4);
  expect(r.vision.back).toBeGreaterThan(r.bg + 4);
});
test("a token mesh drawn after the air: the Volumetrics layer moves after it (air over the token)", () => {
  const t = r.tokenMesh;
  expect(t.moved).toBeTruthy();
  expect(t.after).toBe("TokenLayer");
  expect(t.rootAt).toBe(t.layerAt + 1);
  expect(t.green).toBeGreaterThan(10);
});
test("the token layer in the interface: the air goes after it (over token parts)", () => {
  const t = r.tokenLayer;
  expect(t.after).toBe("TokenLayer");
  expect(t.rootAt).toBe(t.layerAt + 1);
  expect(t.sightAt === -1 || t.sightAt === t.rootAt + 1, `sight layer at ${t.sightAt}, root at ${t.rootAt}`).toBe(true);
  expect(t.red).toBeGreaterThan(10);
});
test("a token in the air: 15% of it shows through (the air over it at ~85%)", () => {
  const { full, inAir } = r.tokenAir;
  expect(ratio(inAir.point, full.point)).toBeGreaterThan(0.78);
  expect(ratio(inAir.point, full.point)).toBeLessThan(0.92);
  expect(ratio(inAir.spot, full.spot)).toBeGreaterThan(0.78);
  expect(ratio(inAir.spot, full.spot)).toBeLessThan(0.92);
});
test("a token flying above a spotlight's beam: no air over it; without tokens: the air back", () => {
  const { full, over, back } = r.tokenAir;
  expect(ratio(over, full.spot)).toBeLessThan(0.08);
  expect(Math.abs(back - full.spot)).toBeLessThan(2);
});
test("a token in the air is lit by it: a white one brighter than the air over a black one", () => {
  expect(r.tokenLit.litW).toBeGreaterThan(r.tokenLit.black + 8);
});
test("a token's edge in the air is as sharp as its art, and almost clear art adds almost nothing", () => {
  const { inside, between, faint } = r.tokenEdge;
  expect(Math.abs(inside)).toBeGreaterThan(8);
  expect(between).toBeLessThanOrEqual(1);
  expect(Math.abs(faint)).toBeLessThan(0.15);
});
test("a beam over a token's head counts (beamOver), not one off to the side; straight under the lamp it's in it", () => {
  expect(r.beamOver.under).toBeGreaterThan(0.5);
  expect(r.beamOver.aside).toBe(0);
  expect(r.beamOver.inside).toBeGreaterThan(0.9);
});
test("token art shown through a render texture: the layer goes after what shows it", () => {
  const t = r.renderTexture;
  expect(t.moved).toBeTruthy();
  expect(t.after).toBe("ShowsPrimary");
  expect(t.rootAt).toBe(t.showAt + 1);
  expect(Array.isArray(t.stage)).toBe(true);
});
test("sight as Foundry draws it (sight lines all lit): air over unlit floor in sight, none in a cut strip or outside sight; Foundry's parts left as they were", () => {
  const { seen } = r.sight;
  expect(seen.open).toBeGreaterThan(r.bg + 4);
  expect(seen.strip).toBeLessThan(r.bg + 3);
  expect(seen.outside).toBeLessThan(r.bg + 3);
  expect(seen.tex).toBeTruthy();
  expect(r.sight.restored).toBe(true);
  expect(r.sight.back).toBeGreaterThan(r.bg + 4);
});
test("spot / directional off: still drawn, as points", () => {
  expect(r.lightTypes).toEqual(["point", "point", "point", "point"]);
});
test("an invisible element (brightness 0.005) is skipped in the shader", () => {
  expect(r.invisible.mist0).toBe(0);
});
test("source blur (px), density 2.5 and scale 6 reach the shader", () => {
  expect(Math.round(r.shaderLook.blur)).toBe(150);
  expect(Math.abs(r.shaderLook.raysDensity - 2.5)).toBeLessThan(1e-6);
  expect(Math.abs(r.shaderLook.motesScale - 6)).toBeLessThan(1e-6);
});
test("mist tint reaches the shader, rays keep the light's colour", () => {
  expect(r.mistTint.mist).toBe("0,0,1,1");
  expect(r.mistTint.raysAlpha).toBe(0);
});
test("drag without a preview light: proxy at the clone's place", () => {
  expect(r.proxy.from).toBe("proxy");
  expect(r.proxy.origin).toEqual([260, 330]);
});
test("proxy gone after the drop", () => {
  expect(r.proxyGone.from).toBe("saved");
  expect(r.proxyGone.origin).toEqual([200, 300]);
});

describe("quality levels: a light cut by a straight wall stays sharp at every level", () => {
  // The top level renders at half resolution, medium and low at a quarter.
  for (const [q, [lo, hi]] of Object.entries({ high: [80, 112], medium: [48, 64], low: [48, 64] })) {
    test(`${q}: wall cut sharp at full resolution`, () => {
      const { inside, outside, bg } = r.levels[q].edge;
      expect(inside).toBeGreaterThan(bg + 8);
      expect(Math.abs(outside - bg)).toBeLessThan(2);
    });
    test(`${q}: soft part in a ${q === "high" ? "half" : "quarter"}-resolution texture`, () => {
      const { texture } = r.levels[q];
      expect(texture).toBeTruthy();
      expect(texture[0]).toBeGreaterThanOrEqual(lo);
      expect(texture[0]).toBeLessThanOrEqual(hi);
    });
  }
});

test("view rect: the view now, not the last rendered frame", () => {
  const { vr, want } = r.viewRect;
  expect(vr).toBeTruthy();
  vr.forEach((v, i) => expect(Math.abs(v - want[i])).toBeLessThan(1e-6));
});
test("tear down", () => {
  expect(r.tearDown).toBe(0);
});
test("each light's small texture is sized in steps of 16 px, and every texture goes with the canvas", () => {
  expect(r.targets.entries).toBeGreaterThan(0);
  expect(r.targets).toMatchObject({ steps: true, res: true, destroyed: true });
});
test.each(["high", "medium"])("the air fades over Foundry's soft edge and stays cut where the edge is hard (%s)", q => {
  const { hard, soft, hardAgain } = r.softEdge[q];
  expect(hard.rim).toBeGreaterThan(0.8 * hard.within);
  expect(soft.rim).toBeLessThan(0.3 * hard.rim);
  expect(soft.middle).toBeGreaterThan(soft.rim);
  expect(soft.middle).toBeLessThan(0.9 * hard.middle);
  expect(Math.abs(soft.within - hard.within)).toBeLessThan(2);
  for (const look of [hard, soft]) { expect(Math.abs(look.past)).toBeLessThan(1); expect(Math.abs(look.offScene)).toBeLessThan(1); }
  expect(hardAgain).toEqual(hard);
});
