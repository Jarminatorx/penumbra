/**
 * Fog of war speed-ups (0.53.16, the user: fog is Foundry's, so one setting turns it all off): while tokens slide,
 * cap how often the fog of war is stamped (FogManager#commit) and how big that stamp is.
 *
 * - Commit throttle during a slide: at most once every Quality's `fogMs`, with one more the moment every slide
 *   ends (so the explored area is always exact when the token stops).
 * - Resolution cap: the fog texture is at most Quality's `fogRes` pixels on its longer side; Foundry's resolution
 *   is scaled down to fit. Quality 5 is unchanged (the user). Vision's own texture is not touched: this changes
 *   FogManager's getter, not CanvasVisibility's.
 *
 * The setting `general.fogThrottle` turns both off. The resolution cap takes effect on the next canvas load.
 */
import { MODULE_ID, quality, wrapPath } from "./shared.js";

let lastCommit = -Infinity;
let pending = false;

const on = () => { try { return game.settings.get(MODULE_ID, "general.fogThrottle") !== false; } catch { return true; } };
const commitMs = () => { const ms = quality()?.fogMs; return (ms > 0 && on()) ? ms : 0; };
const resCap = () => { const cap = quality()?.fogRes; return (cap > 0 && on()) ? cap : 0; };

function anyTokenSliding() {
  for (const t of canvas?.tokens?.placeables ?? []) if (t.animationContexts?.size > 0) return true;
  return false;
}

export function init() {
  // Throttle fog commits during a slide.
  // 0.53.17: "MIXED" (not the default "WRAPPER"): when throttled, the call is skipped (no chain). "WRAPPER" demands
  // a chain on every call; libWrapper unregistered this wrapper and Wall Murals' hit the next error.
  wrapPath("foundry.canvas.perception.FogManager.prototype.commit", function (wrapped, ...args) {
    const ms = commitMs();
    if (!(ms > 0) || !anyTokenSliding()) {
      lastCommit = performance.now();
      pending = false;
      return wrapped(...args);
    }
    const now = performance.now();
    if (now - lastCommit >= ms) {
      lastCommit = now;
      pending = false;
      return wrapped(...args);
    }
    pending = true;
  }, undefined, "MIXED");

  // Cap FogManager's texture resolution. Changes its getter only; vision's own texture is untouched.
  try {
    const FM = foundry?.canvas?.perception?.FogManager;
    if (FM?.prototype) {
      const base = Object.getOwnPropertyDescriptor(FM.prototype, "textureConfiguration");
      if (base?.get) {
        Object.defineProperty(FM.prototype, "textureConfiguration", {
          configurable: true,
          get() {
            const cfg = base.get.call(this);
            const cap = resCap();
            if (!(cap > 0) || !cfg?.resolution) return cfg;
            const side = Math.max(cfg.width, cfg.height) * cfg.resolution;
            if (side <= cap) return cfg;
            return { ...cfg, resolution: cfg.resolution * (cap / side) };
          }
        });
      }
    }
  } catch (err) { console.error(`${MODULE_ID} | fog: cap texture`, err); }

  // When every slide ends, if a commit was held back, fire it so the explored area is exact.
  Hooks.once("canvasReady", () => {
    try {
      canvas.app.ticker.add(() => {
        if (!pending || anyTokenSliding()) return;
        pending = false;
        lastCommit = performance.now();
        try { canvas.fog?.commit?.(); } catch (err) { console.error(`${MODULE_ID} | fog: catch-up commit`, err); }
      });
    } catch (err) { console.error(`${MODULE_ID} | fog: ticker`, err); }
  });
}

export const _test = { state: () => ({ lastCommit, pending }), reset: () => { lastCommit = -Infinity; pending = false; } };
