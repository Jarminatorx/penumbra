// Linking (scripts/follow.js): point lights, spotlights and spotlight targets moving with a token.
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const hooks = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] ??= []).push(f), callAll: (n, ...a) => (hooks[n] ?? []).forEach(f => f(...a)) };
// Wall Profile's eye: the token's elevation + its test height, else its size × 5 ft.
const wallProfile = { active: true, api: { eye: t => { const d = t.document ?? t; return d.elevation + (d.testHeight ?? 5 * Math.max(d.width, d.height)); } } };
const withWallProfile = { get: id => (id === "wall-profile" ? wallProfile : undefined) };
globalThis.game = { user: { isGM: true, id: "gm" }, i18n: { localize: k => k, format: (k, d) => `${k} ${JSON.stringify(d)}` }, modules: withWallProfile };
const setProp = (o, path, v) => { const ks = path.split("."); let x = o; for (const k of ks.slice(0, -1)) x = (x[k] ??= {}); x[ks.at(-1)] = v; };

const writes = [];
function mkLight(id, data) {
  const doc = {
    id, documentName: "AmbientLight", x: data.x, y: data.y, elevation: data.elevation ?? 0, flags: data.flags ?? {},
    updateSource(ch) { for (const [k, v] of Object.entries(ch)) setProp(this, k, v); },
    async update(ch, opts = {}) {
      const changes = {};
      for (const [k, v] of Object.entries(ch)) { setProp(this, k, v); setProp(changes, k, v); }
      writes.push({ id, changes, opts });
      Hooks.callAll("updateAmbientLight", this, changes, opts, game.user.id);
      return this;
    }
  };
  doc.object = { initialized: 0, initializeLightSource() { this.initialized++; }, renderFlags: { set() {} } };
  return doc;
}
const token = { id: "tok", x: 1000, y: 1000, width: 1, height: 1, elevation: 0, name: "Hero" };
const other = { id: "tok2", x: 3000, y: 3000, width: 2, height: 2, elevation: 10, name: "Ogre", testHeight: 15 };
const tokens = [token, other];
const lights = new Map();
globalThis.canvas = { dimensions: { size: 100, distance: 5 }, scene: { grid: { distance: 5, units: "ft" }, tokens: Object.assign(tokens, { get: id => tokens.find(t => t.id === id) }), lights: { get: id => lights.get(id), [Symbol.iterator]: () => lights.values() } } };

// The menu (the panel kit's in Foundry): records what it was offered and lets the test pick.
const menu = { opened: null, open(x, y, items) { this.opened = items; return null; }, close() {} };
const pick = async id => { const it = menu.opened?.find(i => i.id === id); menu.opened = null; return it?.action(); };
const wait = ms => new Promise(r => setTimeout(r, ms));

let follow, lamp, tgt;
const placeable = { document: token, x: 1100, y: 1000, w: 100, h: 100, isPreview: false };

beforeAll(async () => {
  follow = await import("../../scripts/follow.js");
  follow.init({ menu });
  lamp = mkLight("lamp", { x: 200, y: 200, elevation: 10 });
  lamp.parent = canvas.scene;
  lights.set("lamp", lamp);
});

// Linked: on the token's centre at ⅔ of its height (a 1-square token on a 5 ft grid: 5 ft tall).
test("linked: on the token's centre at ⅔ of its height, its old elevation kept", async () => {
  await follow.startFollowing(lamp, "tok");
  const f = follow.followOf(lamp);
  expect(f.token).toBe("tok");
  expect(f.dx).toBe(0);
  expect(f.dy).toBe(0);
  expect(Math.abs(f.dz - 3.33)).toBeLessThan(1e-9);
  expect(f.was).toBe(10);
  expect(lamp.x).toBe(1050);
  expect(lamp.y).toBe(1050);
  expect(Math.abs(lamp.elevation - 3.33)).toBeLessThan(1e-9);
});

test("token height: Wall Profile's eye − elevation", () => {
  expect(follow.tokenHeight(other)).toBe(15);
  expect(follow.linkHeight(other)).toBe(10);
  expect(follow.tokenHeight(token)).toBe(5);
});

test("token height: Wall Profile's eye − elevation while it runs, else its size", () => {
  const eyed = { ...other, testHeight: 0.89 * 5 * 2 };
  const withWP = follow.tokenHeight(eyed);
  let withoutWP, inactiveWP;
  try {
    game.modules = { get: () => undefined };
    withoutWP = follow.tokenHeight(eyed);
    game.modules = { get: id => (id === "wall-profile" ? { ...wallProfile, active: false } : undefined) };
    inactiveWP = follow.tokenHeight(eyed);
  } finally {
    game.modules = withWallProfile;
  }
  expect(Math.abs(withWP - 8.9), "running").toBeLessThan(1e-9);
  expect(withoutWP, "absent").toBe(10);
  expect(inactiveWP, "inactive").toBe(10);
});

// The token animates: the light moves locally, then the GM saves where it ends up (once).
test("live: moved locally, not saved yet", () => {
  writes.length = 0;
  Hooks.callAll("refreshToken", placeable);
  expect(lamp.x).toBe(1150);
  expect(lamp.y).toBe(1050);
  expect(lamp.object.initialized).toBeGreaterThan(0);
  expect(writes).toHaveLength(0);
});

test("saved once where it stopped", async () => {
  placeable.x = 1200; Hooks.callAll("refreshToken", placeable);
  token.x = 1200;
  await wait(200);
  expect(writes).toHaveLength(1);
  expect(writes[0].changes.x).toBe(1250);
  expect(writes[0].opts.penumbraFollow).toBeTruthy();
});

// A drag preview: followed live, never saved; a cancelled drag goes back.
test("drag preview followed, the real token's refreshes ignored meanwhile", () => {
  writes.length = 0;
  const preview = { document: token, x: 1500, y: 1500, w: 100, h: 100, isPreview: true };
  Hooks.callAll("refreshToken", preview);
  Hooks.callAll("refreshToken", placeable);   // the real token refreshing meanwhile doesn't pull it back
  expect(lamp.x).toBe(1550);
  expect(lamp.y).toBe(1550);
  Hooks.callAll("destroyToken", preview);
});

test("cancelled drag: back under the token", async () => {
  await wait(200);
  expect(lamp.x).toBe(1250);
  expect(lamp.y).toBe(1050);
});

// Dragged by hand: once the moves stop, a menu asks; the token doesn't pull it meanwhile.
test("hand moves: no menu while they keep coming, the token doesn't pull it back", async () => {
  writes.length = 0;
  await lamp.update({ x: 1330, y: 1050 });
  await lamp.update({ x: 1350, y: 1050 });
  placeable.x = 1210; Hooks.callAll("refreshToken", placeable);
  expect(lamp.x).toBe(1350);
  expect(menu.opened).toBeFalsy();
});

test("then the menu: keep here, detach (keep, back to 10 ft, down to 0), cancel", async () => {
  placeable.x = 1200; Hooks.callAll("refreshToken", placeable);
  await wait(follow.OFFSET_WAIT + 50);
  const ids = menu.opened.filter(i => !i.info).map(i => i.id);
  expect(ids).toEqual(["keep", "detach", "detachWas", "detachFloor", "cancel"]);
});

test("Detach back: says to which elevation", () => {
  expect(menu.opened.find(i => i.id === "detachWas").label).toContain("10 ft");
});

test("Keep linked here: a new offset, beside the token", async () => {
  await pick("keep");
  const g = follow.followOf(lamp);
  expect(g.token).toBe("tok");
  expect(g.dx).toBe(100);
  expect(g.dy).toBe(0);
  expect(g.was).toBe(10);
});

test("then keeps that offset as the token moves", () => {
  placeable.x = 1300; token.x = 1300;
  Hooks.callAll("refreshToken", placeable);
  expect(lamp.x).toBe(1450);
});

// Cancel: back by the token, still linked.
test("Cancel: back by the token, link unchanged", async () => {
  await lamp.update({ x: 600, y: 600 });
  await wait(follow.OFFSET_WAIT + 50);
  await pick("cancel");
  await wait(50);
  expect(lamp.x).toBe(1450);
  expect(lamp.y).toBe(1050);
  expect(follow.followOf(lamp).dx).toBe(100);
});

// Dropped on another token: Link to it (⅔ of its height above it).
test("dropped on another token: Link to it is offered", async () => {
  await lamp.update({ x: 3100, y: 3100 });
  await wait(follow.OFFSET_WAIT + 50);
  expect(menu.opened.some(i => i.id === "relink" && i.label.includes("Ogre"))).toBe(true);
});

test("Link to: on the new token's centre, ⅔ of its 15 ft above its 10 ft", async () => {
  await pick("relink");
  const h = follow.followOf(lamp);
  expect(h.token).toBe("tok2");
  expect(h.dz).toBe(10);
  expect(h.was).toBe(10);
  expect(lamp.x).toBe(3100);
  expect(lamp.y).toBe(3100);
  expect(lamp.elevation).toBe(20);
});

// Detach, back to where it was before it was linked.
test("Detach back: unlinked where it was dropped, at its old elevation", async () => {
  await lamp.update({ x: 3300, y: 3300 });
  await wait(follow.OFFSET_WAIT + 50);
  await pick("detachWas");
  expect(follow.followOf(lamp)).toBeNull();
  expect(lamp.elevation).toBe(10);
  expect(lamp.x).toBe(3300);
});

// The sheet (elevation slider, X / Y boxes) moves it on the token without asking.
test("from the sheet: no menu, still linked at the new offset", async () => {
  await follow.startFollowing(lamp, "tok");
  writes.length = 0;
  await lamp.update({ elevation: 12 }, { penumbraSheet: true });
  await lamp.update({ x: 1360 }, { penumbraSheet: true });
  await wait(follow.OFFSET_WAIT + 50);
  expect(menu.opened).toBeFalsy();
  expect(follow.followOf(lamp).dz).toBe(12);
  expect(follow.followOf(lamp).dx).toBe(10);
});

// A target linked before 0.29 (flags.penumbra.spot.follow) is read, and cleared when linked anew.
test("an old target link is read (under the token, at its elevation)", () => {
  tgt = mkLight("tgt", { x: 0, y: 0, elevation: 0, flags: { penumbra: { spot: { role: "target", follow: "tok" } } } });
  tgt.parent = canvas.scene; lights.set("tgt", tgt);
  const old = follow.followOf(tgt);
  expect(old.token).toBe("tok");
  expect(old.dz).toBe(0);
  expect(old.legacy).toBeTruthy();
});

test("linked anew: the old flag cleared", async () => {
  await follow.startFollowing(tgt, "tok");
  expect(tgt.flags.penumbra.spot.follow).toBeNull();
  expect(follow.followOf(tgt).token).toBe("tok");
  expect(follow.followOf(tgt).legacy).toBeFalsy();
});

test("point lights, spotlights and targets link; directional lights don't", () => {
  const dir = mkLight("dir", { x: 0, y: 0, flags: { penumbra: { directional: { altitude: 45 } } } });
  const spotSrc = mkLight("src", { x: 0, y: 0, flags: { penumbra: { spot: { role: "source" } } } });
  expect(follow.canFollow(tgt), "target").toBe(true);
  expect(follow.canFollow(dir), "directional").toBe(false);
  expect(follow.canFollow(spotSrc), "spotlight").toBe(true);
  expect(follow.canFollow(lamp), "point light").toBe(true);
});

test("token deleted: no longer linked", async () => {
  Hooks.callAll("deleteToken", token);
  await wait(10);
  expect(follow.followOf(lamp)).toBeNull();
  expect(follow.followOf(tgt)).toBeNull();
});

// One token-height rule: a 2×1 token with no Wall Profile height is 10 ft, in tokenHeight and in Volumetrics' tokenCut.
describe("a 2×1 token with no Wall Profile height", () => {
  const wide = { elevation: 0, width: 2, height: 1 };
  let V;
  beforeAll(async () => {
    game.modules = { get: () => undefined };
    class Matrix { a = 1; b = 0; tx = 0; ty = 0; clone() { return new Matrix(); } invert() { return this; } append() { return this; } }
    globalThis.PIXI = {
      Matrix, Container: class { addChild() {} },
      Color: class { constructor(v) { this.v = v; } toNumber() { return this.v; } },
      Sprite: class { anchor = { set() {} }; transform = { setFromMatrix() {} }; },
      RenderTexture: { create: ({ width, height }) => ({ width, height, resize() {} }) }
    };
    globalThis.game.settings = { get() {} };
    Object.assign(canvas, { stage: { worldTransform: new Matrix() }, app: { renderer: { render() {} } } });
    V = await import("../../scripts/volumes.js");
  });
  afterAll(() => {
    delete canvas.tokens;
    V._test.state.entries.clear();
    game.modules = withWallProfile;
  });

  test("tokenHeight: a 2×1 token is 10 ft", () => {
    expect(follow.tokenHeight(wide)).toBe(10);
  });

  // A spotlight pointing straight down with its lamp 4 ft up over the token: the beam holds the token's lowest 4 ft,
  // so a 10 ft token is lit 3 of 8 samples (× 1.5 = 0.5625); a 5 ft one would be lit fully.
  test("tokenCut: the 2×1 token is 10 ft against the beam", () => {
    const { state, tokenCut } = V._test;
    const Matrix = PIXI.Matrix;
    const ppu = 20;
    state.entries.set("beam", { rect: [0, 0, 400, 400], floorZ: 0, mesh: { shader: { uniforms: { uOrigin: [100, 50] } } }, beam: { h: 4 * ppu, axis: [0, 0, -1], inner: 0.1, outer: 0.2 } });
    const mesh = { texture: { baseTexture: { uid: 1 } }, tint: 0xffffff, anchor: { x: 0, y: 0 }, worldTransform: new Matrix() };
    canvas.tokens = { placeables: [{ mesh, center: { x: 100, y: 50 }, document: wide }] };
    tokenCut([0, 0, 400, 400], 1);
    const lit = Math.round(255 * 0.5625);
    expect(state.cut.sprites[0].tint).toBe((lit << 16) | (lit << 8) | lit);
  });
});
