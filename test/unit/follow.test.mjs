// Linking (scripts/follow.js): point lights, spotlights and spotlight targets moving with a token.
// Run: node test/unit/follow.test.mjs
let fails = 0, passes = 0;
const check = (ok, msg) => { if (ok) passes++; else { fails++; console.log("FAIL", msg); } };

const hooks = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] ??= []).push(f), callAll: (n, ...a) => (hooks[n] ?? []).forEach(f => f(...a)) };
// Wall Profile's eye: the token's elevation + its test height, else its size × 5 ft.
const wallProfile = { active: true, api: { eye: t => { const d = t.document ?? t; return d.elevation + (d.testHeight ?? 5 * Math.max(d.width, d.height)); } } };
const withWallProfile = { get: id => (id === "wall-profile" ? wallProfile : undefined) };
globalThis.game = { user: { isGM: true, id: "gm" }, i18n: { localize: k => k, format: (k, d) => `${k} ${JSON.stringify(d)}` }, modules: withWallProfile };
const getProp = (o, path) => path.split(".").reduce((a, k) => a?.[k], o);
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

const follow = await import("../../scripts/follow.js");
follow.init({ menu });
const lamp = mkLight("lamp", { x: 200, y: 200, elevation: 10 });
lamp.parent = canvas.scene;
lights.set("lamp", lamp);
const wait = ms => new Promise(r => setTimeout(r, ms));

// Linked: on the token's centre at ⅔ of its height (a 1-square token on a 5 ft grid: 5 ft tall).
await follow.startFollowing(lamp, "tok");
const f = follow.followOf(lamp);
check(f?.token === "tok" && f.dx === 0 && f.dy === 0 && Math.abs(f.dz - 3.33) < 1e-9 && f.was === 10 && lamp.x === 1050 && lamp.y === 1050 && Math.abs(lamp.elevation - 3.33) < 1e-9,
  `linked: on the token's centre at ⅔ of its height, its old elevation kept (${JSON.stringify(f)} at ${lamp.x},${lamp.y},${lamp.elevation})`);
check(follow.tokenHeight(other) === 15 && follow.linkHeight(other) === 10 && follow.tokenHeight(token) === 5, "token height: Wall Profile's eye − elevation");
{
  const eyed = { ...other, testHeight: 0.89 * 5 * 2 };
  const withWP = follow.tokenHeight(eyed);
  game.modules = { get: () => undefined };
  const withoutWP = follow.tokenHeight(eyed);
  game.modules = { get: id => (id === "wall-profile" ? { ...wallProfile, active: false } : undefined) };
  const inactiveWP = follow.tokenHeight(eyed);
  game.modules = withWallProfile;
  check(Math.abs(withWP - 8.9) < 1e-9 && withoutWP === 10 && inactiveWP === 10,
    `token height: Wall Profile's eye − elevation while it runs, else its size (${withWP}, ${withoutWP}, ${inactiveWP})`);
}

// The token animates: the light moves locally, then the GM saves where it ends up (once).
writes.length = 0;
const placeable = { document: token, x: 1100, y: 1000, w: 100, h: 100, isPreview: false };
Hooks.callAll("refreshToken", placeable);
check(lamp.x === 1150 && lamp.y === 1050 && lamp.object.initialized > 0 && writes.length === 0, `live: moved locally, not saved yet (${lamp.x},${lamp.y})`);
placeable.x = 1200; Hooks.callAll("refreshToken", placeable);
token.x = 1200;
await wait(200);
check(writes.length === 1 && writes[0].changes.x === 1250 && writes[0].opts.penumbraFollow, `saved once where it stopped (${JSON.stringify(writes)})`);

// A drag preview: followed live, never saved; a cancelled drag goes back.
writes.length = 0;
const preview = { document: token, x: 1500, y: 1500, w: 100, h: 100, isPreview: true };
Hooks.callAll("refreshToken", preview);
Hooks.callAll("refreshToken", placeable);   // the real token refreshing meanwhile doesn't pull it back
check(lamp.x === 1550 && lamp.y === 1550, `drag preview followed, the real token's refreshes ignored meanwhile (${lamp.x},${lamp.y})`);
Hooks.callAll("destroyToken", preview);
await wait(200);
check(lamp.x === 1250 && lamp.y === 1050, `cancelled drag: back under the token (${lamp.x},${lamp.y})`);

// Dragged by hand: once the moves stop, a menu asks; the token doesn't pull it meanwhile.
writes.length = 0;
await lamp.update({ x: 1330, y: 1050 });
await lamp.update({ x: 1350, y: 1050 });
placeable.x = 1210; Hooks.callAll("refreshToken", placeable);
check(lamp.x === 1350 && !menu.opened, `hand moves: no menu while they keep coming, the token doesn't pull it back (${lamp.x})`);
placeable.x = 1200; Hooks.callAll("refreshToken", placeable);
await wait(follow.OFFSET_WAIT + 50);
const ids = (menu.opened ?? []).filter(i => !i.info).map(i => i.id);
check(JSON.stringify(ids) === '["keep","detach","detachWas","detachFloor","cancel"]', `then the menu: keep here, detach (keep, back to 10 ft, down to 0), cancel (${ids})`);
check(menu.opened?.find(i => i.id === "detachWas")?.label.includes("10 ft"), "Detach back: says to which elevation");
await pick("keep");
const g = follow.followOf(lamp);
check(g?.token === "tok" && g.dx === 100 && g.dy === 0 && g.was === 10, `Keep linked here: a new offset, beside the token (${JSON.stringify(g)})`);
placeable.x = 1300; token.x = 1300;
Hooks.callAll("refreshToken", placeable);
check(lamp.x === 1450, `then keeps that offset as the token moves (${lamp.x})`);

// Cancel: back by the token, still linked.
await lamp.update({ x: 600, y: 600 });
await wait(follow.OFFSET_WAIT + 50);
await pick("cancel");
await wait(50);
check(lamp.x === 1450 && lamp.y === 1050 && follow.followOf(lamp)?.dx === 100, `Cancel: back by the token, link unchanged (${lamp.x},${lamp.y})`);

// Dropped on another token: Link to it (⅔ of its height above it).
await lamp.update({ x: 3100, y: 3100 });
await wait(follow.OFFSET_WAIT + 50);
check(menu.opened?.some(i => i.id === "relink" && i.label.includes("Ogre")), "dropped on another token: Link to it is offered");
await pick("relink");
const h = follow.followOf(lamp);
check(h?.token === "tok2" && h.dz === 10 && h.was === 10 && lamp.x === 3100 && lamp.y === 3100 && lamp.elevation === 20, `Link to: on the new token's centre, ⅔ of its 15 ft above its 10 ft (${JSON.stringify(h)}, ${lamp.elevation})`);

// Detach, back to where it was before it was linked.
await lamp.update({ x: 3300, y: 3300 });
await wait(follow.OFFSET_WAIT + 50);
await pick("detachWas");
check(follow.followOf(lamp) === null && lamp.elevation === 10 && lamp.x === 3300, `Detach back: unlinked where it was dropped, at its old elevation (${lamp.elevation})`);

// The sheet (elevation slider, X / Y boxes) moves it on the token without asking.
await follow.startFollowing(lamp, "tok");
writes.length = 0;
await lamp.update({ elevation: 12 }, { penumbraSheet: true });
await lamp.update({ x: 1360 }, { penumbraSheet: true });
await wait(follow.OFFSET_WAIT + 50);
check(!menu.opened && follow.followOf(lamp)?.dz === 12 && follow.followOf(lamp)?.dx === 10, `from the sheet: no menu, still linked at the new offset (${JSON.stringify(follow.followOf(lamp))})`);

// A target linked before 0.29 (flags.penumbra.spot.follow) is read, and cleared when linked anew.
const tgt = mkLight("tgt", { x: 0, y: 0, elevation: 0, flags: { penumbra: { spot: { role: "target", follow: "tok" } } } });
tgt.parent = canvas.scene; lights.set("tgt", tgt);
const old = follow.followOf(tgt);
check(old?.token === "tok" && old.dz === 0 && old.legacy, "an old target link is read (under the token, at its elevation)");
await follow.startFollowing(tgt, "tok");
check(tgt.flags.penumbra.spot.follow === null && follow.followOf(tgt)?.token === "tok" && !follow.followOf(tgt).legacy, "linked anew: the old flag cleared");

// Kinds: point lights, spotlights and targets link; directional lights don't.
const dir = mkLight("dir", { x: 0, y: 0, flags: { penumbra: { directional: { altitude: 45 } } } });
const spotSrc = mkLight("src", { x: 0, y: 0, flags: { penumbra: { spot: { role: "source" } } } });
check(follow.canFollow(tgt) && !follow.canFollow(dir) && follow.canFollow(spotSrc) && follow.canFollow(lamp), "point lights, spotlights and targets link; directional lights don't");

// The token deleted: they stop following.
Hooks.callAll("deleteToken", token);
await wait(10);
check(follow.followOf(lamp) === null && follow.followOf(tgt) === null, "token deleted: no longer linked");

// One token-height rule: a 2×1 token with no Wall Profile height is 10 ft, in tokenHeight and in Volumetrics' tokenCut.
{
  game.modules = { get: () => undefined };
  const wide = { elevation: 0, width: 2, height: 1 };
  check(follow.tokenHeight(wide) === 10, `tokenHeight: a 2×1 token is 10 ft (${follow.tokenHeight(wide)})`);
  // A spotlight pointing straight down with its lamp 4 ft up over the token: the beam holds the token's lowest 4 ft,
  // so a 10 ft token is lit 3 of 8 samples (× 1.5 = 0.5625); a 5 ft one would be lit fully.
  class Matrix { a = 1; b = 0; tx = 0; ty = 0; clone() { return new Matrix(); } invert() { return this; } append() { return this; } }
  globalThis.PIXI = {
    Matrix, Container: class { addChild() {} },
    Color: class { constructor(v) { this.v = v; } toNumber() { return this.v; } },
    Sprite: class { anchor = { set() {} }; transform = { setFromMatrix() {} }; },
    RenderTexture: { create: ({ width, height }) => ({ width, height, resize() {} }) }
  };
  globalThis.game.settings = { get() {} };
  Object.assign(canvas, { stage: { worldTransform: new Matrix() }, app: { renderer: { render() {} } } });
  const V = await import("../../scripts/volumes.js");
  const { state, tokenCut } = V._test;
  const ppu = 20;
  state.entries.set("beam", { rect: [0, 0, 400, 400], floorZ: 0, mesh: { shader: { uniforms: { uOrigin: [100, 50] } } }, beam: { h: 4 * ppu, axis: [0, 0, -1], inner: 0.1, outer: 0.2 } });
  const mesh = { texture: { baseTexture: { uid: 1 } }, tint: 0xffffff, anchor: { x: 0, y: 0 }, worldTransform: new Matrix() };
  canvas.tokens = { placeables: [{ mesh, center: { x: 100, y: 50 }, document: wide }] };
  tokenCut([0, 0, 400, 400], 1);
  const lit = Math.round(255 * 0.5625);
  check(state.cut?.sprites?.[0]?.tint === ((lit << 16) | (lit << 8) | lit), `tokenCut: the 2×1 token is 10 ft against the beam (tint ${state.cut?.sprites?.[0]?.tint?.toString(16)})`);
  delete canvas.tokens;
  state.entries.clear();
  game.modules = withWallProfile;
}
console.log(fails ? `follow: ${fails} FAILED` : `follow: ${passes} passed`);
process.exit(fails ? 1 : 0);
