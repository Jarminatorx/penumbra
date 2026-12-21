// Node checks for scripts/fog-pace.js (0.53.16): fog commits throttled during a token slide, exact at the end,
// resolution capped per Quality, and the whole thing turned off by the setting.
// Run: node test/fog-pace.test.mjs
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? "ok  " : "FAIL"} ${msg}`); if (!ok) failed++; };

const settings = { "penumbra.general.quality": "5", "penumbra.general.fogThrottle": true, "core.performanceMode": 3 };
globalThis.game = { settings: { get: (m, k) => settings[`${m}.${k}`] }, modules: { get: () => ({ active: true }) } };
globalThis.CONST = { CANVAS_PERFORMANCE_MODES: { LOW: 0, MED: 1, HIGH: 2, MAX: 3 } };
const wrappers = new Map();
globalThis.libWrapper = { register: (_m, path, fn, _t) => wrappers.set(path, fn) };
globalThis.Hooks = { on() {}, once() {} };

class FakeFog {
  commits = 0;
  commit() { this.commits++; }
}
const fogProto = FakeFog.prototype;
const baseCfg = { width: 10000, height: 10000, resolution: 0.4096 };
Object.defineProperty(fogProto, "textureConfiguration", { configurable: true, get() { return baseCfg; } });
globalThis.foundry = { canvas: { perception: { FogManager: FakeFog } } };

const token = { animationContexts: new Map() };
globalThis.canvas = { tokens: { placeables: [token] }, fog: new FakeFog(), app: { ticker: { add() {} } } };

const fp = await import("../scripts/fog-pace.js");
fp.init();
const fog = canvas.fog;
const commitFn = wrappers.get("foundry.canvas.perception.FogManager.prototype.commit");
const call = () => commitFn.call(fog, () => fog.commit());

// 1. Not sliding: every commit runs, no throttle.
fog.commits = 0; fp._test.reset();
for (let i = 0; i < 5; i++) call();
check(fog.commits === 5, `not sliding: every commit runs (${fog.commits})`);

// 2. Sliding: first commit runs, following ones within fogMs are held, one is pending.
fog.commits = 0; fp._test.reset();
token.animationContexts.set("a", {});
call(); call(); call(); call();
check(fog.commits === 1 && fp._test.state().pending, `sliding: first commit runs, rest held, pending (${fog.commits})`);

// 3. After fogMs (100 at Quality 5), the next commit fires.
await new Promise(r => setTimeout(r, 120));
call();
check(fog.commits === 2, `after Quality 5's 100 ms the next commit fires (${fog.commits})`);

// 4. Resolution cap: Quality 5 keeps the full texture (its cap is 4096).
let cfg = fogProto.textureConfiguration;
check(Math.abs(cfg.resolution - baseCfg.resolution) < 1e-9, `Quality 5: resolution unchanged (${cfg.resolution})`);

// 5. Quality 1: resolution scaled so the longer side is 1024.
settings["penumbra.general.quality"] = "1";
cfg = fogProto.textureConfiguration;
const side = Math.max(cfg.width, cfg.height) * cfg.resolution;
check(Math.round(side) === 1024, `Quality 1: texture capped at 1024 (${Math.round(side)})`);

// 6. Setting off: no throttle, no cap.
settings["penumbra.general.fogThrottle"] = false;
settings["penumbra.general.quality"] = "5";
cfg = fogProto.textureConfiguration;
check(cfg === baseCfg, "setting off: resolution unchanged");
fog.commits = 0; fp._test.reset();
token.animationContexts.set("a", {});
call(); call(); call();
check(fog.commits === 3, `setting off: every commit runs even sliding (${fog.commits})`);

console.log(failed ? `${failed} FAILED` : "fog pace checks passed");
process.exitCode = failed ? 1 : 0;
