// Follow (scripts/follow.js): point lights and spotlights moving with a token.
// Run: node test/follow.test.mjs
let fails = 0, passes = 0;
const check = (ok, msg) => { if (ok) passes++; else { fails++; console.log("FAIL", msg); } };

const hooks = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] ??= []).push(f), callAll: (n, ...a) => (hooks[n] ?? []).forEach(f => f(...a)) };
globalThis.game = { user: { isGM: true, id: "gm" }, i18n: { localize: k => k } };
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
const lights = new Map();
globalThis.canvas = { dimensions: { size: 100 }, scene: { tokens: { get: id => (id === "tok" ? token : undefined), [Symbol.iterator]: function* () { yield token; } }, lights: { get: id => lights.get(id), [Symbol.iterator]: () => lights.values() } } };

const follow = await import("../scripts/follow.js");
follow.init();
const lamp = mkLight("lamp", { x: 200, y: 200, elevation: 10 });
lamp.parent = canvas.scene;
lights.set("lamp", lamp);
const wait = ms => new Promise(r => setTimeout(r, ms));

await follow.startFollowing(lamp, "tok");
const f = follow.followOf(lamp);
check(f?.token === "tok" && f.dx === 0 && f.dy === 0 && f.dz === 10 && lamp.x === 1050 && lamp.y === 1050 && lamp.elevation === 10,
  `picked: on the token's centre, at its height above it (${JSON.stringify(f)} at ${lamp.x},${lamp.y},${lamp.elevation})`);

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

// Moved by hand: keeps following at the new offset.
writes.length = 0;
await lamp.update({ x: 1330, y: 1050 });
await lamp.update({ x: 1350, y: 1050 });
check(writes.length === 2, `hand moves: no offset write while they keep coming (${writes.length})`);
await wait(follow.OFFSET_WAIT + 50);
check(writes.length === 3, `then one offset write (${writes.length})`);
const g = follow.followOf(lamp);
// A token refresh that isn't a move (hover) doesn't pull a hand-moved light back.
{
  await lamp.update({ x: 1400, y: 1050 });
  Hooks.callAll("refreshToken", placeable);
  check(lamp.x === 1400, `a token refresh without a move leaves a hand-moved light alone (${lamp.x})`);
  await lamp.update({ x: 1350, y: 1050 });
  await wait(follow.OFFSET_WAIT + 50);
}
check(g?.token === "tok" && g.dx === 100 && g.dy === 0, `moved by hand: still following, beside it (${JSON.stringify(g)})`);
placeable.x = 1300; token.x = 1300;
Hooks.callAll("refreshToken", placeable);
check(lamp.x === 1450, `then keeps that offset as the token moves (${lamp.x})`);

// A spotlight's target doesn't use this Follow; a directional light can't follow.
const tgt = mkLight("tgt", { x: 0, y: 0, flags: { penumbra: { spot: { role: "target" } } } });
const dir = mkLight("dir", { x: 0, y: 0, flags: { penumbra: { directional: { altitude: 45 } } } });
const spotSrc = mkLight("src", { x: 0, y: 0, flags: { penumbra: { spot: { role: "source" } } } });
check(!follow.canFollow(tgt) && !follow.canFollow(dir) && follow.canFollow(spotSrc) && follow.canFollow(lamp), "point lights and spotlights follow; targets and directional lights don't");

// The token deleted: it stops following.
Hooks.callAll("deleteToken", token);
await wait(10);
check(follow.followOf(lamp) === null, "token deleted: no longer following");

console.log(fails ? `follow: ${fails} FAILED` : `follow: ${passes} passed`);
process.exit(fails ? 1 : 0);
