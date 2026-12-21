/**
 * Sight pace (0.53.14, the user's ask): while a token slides, Foundry works out its sight (and its own light) again
 * on every frame of the slide (Token#_onAnimationUpdate → initializeSources). On a big scene that is most of each
 * frame (3000 walls, unlimited sight: ~15–18 ms each time). Penumbra lets it happen at most every Quality's
 * `sightMs` (33 ms at Quality 5 → 30 a second … 100 ms at Quality 1 → 10 a second), and always once more as soon as
 * the slide ends, so a token that has stopped sees exactly where it stands. Only during a slide: every other change
 * (a door, a wall, the token placed) is as Foundry has it.
 */
import { quality, wrapPath } from "./shared.js";

const last = new WeakMap();
const pending = new Set();

/** How long to wait between sight updates during a slide (0: every frame, as Foundry). */
const paceMs = () => Math.max(0, Number(quality()?.sightMs) || 0);

/** Foundry's update for a token now, or later in the slide. */
export function paced(token, run, now = performance.now()) {
  const ms = paceMs();
  const t = last.get(token) ?? -Infinity;
  if (!(ms > 0) || now - t >= ms) {
    last.set(token, now);
    pending.delete(token);
    return run();
  }
  pending.add(token);
  return undefined;
}

/** Each frame: a token whose slide has ended, or whose wait is up, gets its sight now. */
export function catchUp(now = performance.now()) {
  if (!pending.size) return;
  const ms = paceMs();
  for (const token of [...pending]) {
    if (!token || token.destroyed) { pending.delete(token); continue; }
    const sliding = token.animationContexts?.size > 0;
    if (sliding && now - (last.get(token) ?? -Infinity) < ms) continue;
    pending.delete(token);
    last.set(token, now);
    try { token.initializeSources(); } catch (err) { console.error("penumbra | sight pace", err); }
  }
}

export function init() {
  wrapPath("foundry.canvas.placeables.Token.prototype._onAnimationUpdate", function (wrapped, changed, context) {
    if (!(paceMs() > 0)) return wrapped(changed, context);
    const self = this, own = Object.prototype.hasOwnProperty.call(self, "initializeSources"), real = self.initializeSources;
    self.initializeSources = function (...args) { return paced(self, () => real.apply(self, args)); };
    try { return wrapped(changed, context); } finally {
      if (own) self.initializeSources = real; else delete self.initializeSources;
    }
  });
  Hooks.on("canvasTearDown", () => pending.clear());
  Hooks.once("canvasReady", () => {
    try { canvas.app.ticker.add(() => catchUp()); } catch (err) { console.error("penumbra | sight pace: no ticker", err); }
  });
}

export const _test = { pending, last };
