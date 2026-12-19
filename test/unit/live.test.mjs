// Live changes (scripts/live.js): applied locally without saving, sent to everyone (rate-capped, merged),
// taken only from a GM, restored by clear / duration, and a real save makes a field the light's own.
// Run: node test/unit/live.test.mjs
const getProperty = (o, k) => k.split(".").reduce((a, p) => (a == null ? undefined : a[p]), o);
const flattenObject = (o, pre = "", out = {}) => { for (const [k, v] of Object.entries(o)) { if (v && typeof v === "object" && !Array.isArray(v)) flattenObject(v, `${pre}${k}.`, out); else out[`${pre}${k}`] = v; } return out; };
const expandObject = o => { const out = {}; for (const [k, v] of Object.entries(o)) { const parts = k.split("."); let t = out; parts.slice(0, -1).forEach(p => { t = t[p] ??= {}; }); t[parts.at(-1)] = v; } return out; };
const merge = (a, b) => { for (const [k, v] of Object.entries(b)) { if (v && typeof v === "object" && !Array.isArray(v)) merge(a[k] ??= {}, v); else a[k] = v; } return a; };
globalThis.foundry = { utils: { getProperty, flattenObject, expandObject, deepClone: v => (v == null ? v : JSON.parse(JSON.stringify(v))) } };
const hooks = {}, sent = [], handlers = {};
globalThis.Hooks = { on: (n, f) => (hooks[n] ??= []).push(f), once: (n, f) => (hooks[n] ??= []).push(f), callAll() {} };
const gm = { id: "gm", isGM: true }, player = { id: "p1", isGM: false };
globalThis.game = { user: gm, users: new Map([["gm", gm], ["p1", player]]), socket: { emit: (c, m) => sent.push(m), on: (c, f) => (handlers[c] = f) }, i18n: { localize: k => k } };
globalThis.ui = { notifications: { warn() {} } };
let rebuilds = 0;
const mkDoc = id => {
  const d = { id, documentName: "AmbientLight", parent: { id: "S" }, _source: { config: { alpha: 0.5, color: "#ff9900" }, flags: { penumbra: {} } }, object: { initializeLightSource: () => rebuilds++ } };
  d.updateSource = ch => merge(d._source, ch);
  return d;
};
const doc = mkDoc("L1");
globalThis.canvas = { scene: { id: "S", lights: new Map([["L1", doc]]) }, perception: { update() {} } };
const L = await import("../../scripts/live.js");
L.init();
hooks.ready.forEach(f => f());
let fails = 0, passes = 0;
const check = (ok, msg) => { if (ok) passes++; else { fails++; console.log("FAIL", msg); } };
const wait = ms => new Promise(r => setTimeout(r, ms));

L.live(doc, { "config.alpha": 0.9, config: { color: "#ffffff" } });
check(doc._source.config.alpha === 0.9 && doc._source.config.color === "#ffffff" && rebuilds === 1, "applied to the local copy at once, light rebuilt");
check(sent.length === 1 && sent[0].changes["config.alpha"] === 0.9, "sent to everyone at once (first call)");
for (let i = 0; i < 10; i++) L.live(doc, { "config.alpha": 0.1 * i });
check(sent.length === 1, "calls within LIVE_MS aren't sent one by one");
await wait(L.LIVE_MS + 20);
check(sent.length === 2 && Math.abs(sent[1].changes["config.alpha"] - 0.9) < 1e-9, `…they go out once, with the latest value (${sent.length} messages)`);
L.clear(doc);
check(doc._source.config.alpha === 0.5 && doc._source.config.color === "#ff9900" && !L.isLive(doc), "clear: the values from before the first live change come back");

// Receiving: only from a GM, only for this scene.
handlers["module.penumbra"]({ type: "live", scene: "S", id: "L1", changes: { "config.alpha": 0.2 } }, "p1");
check(doc._source.config.alpha === 0.5, "a player's message is ignored");
handlers["module.penumbra"]({ type: "live", scene: "S", id: "L1", changes: { "config.alpha": 0.2 } }, "gm");
check(doc._source.config.alpha === 0.2, "a GM's message is applied");
// A real save of a field: it's the light's own now, clear doesn't restore it.
hooks.updateAmbientLight.forEach(f => f(doc, { config: { alpha: 0.2 } }));
handlers["module.penumbra"]({ type: "live", scene: "S", id: "L1", clear: true }, "gm");
check(doc._source.config.alpha === 0.2, "after a real save, the field isn't restored");

// Duration: clears by itself.
await wait(L.LIVE_MS + 5);
L.live(doc, { "flags.penumbra.shadows.size": 3 }, { duration: 60 });
check(doc._source.flags.penumbra.shadows.size === 3, "duration: applied");
await wait(150);
check(doc._source.flags.penumbra.shadows.size == null && sent.at(-1).clear === true, "duration: cleared by itself, everywhere");
console.log(fails ? `live: ${fails} FAILED` : `live: ${passes} passed`);
process.exit(fails ? 1 : 0);
