import { errorOnce } from "../core/report.js";
import { defineFeature } from "./feature.js";

/*
 * While a token slides, Foundry works out its sight and its own light again in every frame of the slide: most of the
 * frame on a scene with thousands of walls. Here that happens about 30 times a second, and once more when the slide
 * ends, so a token at rest sees exactly from where it stands. Foundry explores only what a worked-out sight covered,
 * so the pace is the same at every Quality: a slower one would leave gaps in what that player has explored.
 */
const TOKEN = "foundry.canvas.placeables.Token.prototype";
/** Just under two frames at 60 fps, so a frame that comes a little early still counts as the second. */
const SIGHT_MS = 30;

const lastAt = new WeakMap();
const held = new Set();
let updating = null;

/** Works out a held token's sight once its slide has ended. */
function settle(token) {
  if (!token.destroyed && token.animationContexts.size > 0) return;
  held.delete(token);
  if (token.destroyed) return;
  try { token.initializeSources(); }
  catch (err) { errorOnce("sightPace.catchUp", "a token's sight couldn't be worked out where it stopped", err); }
}

function init(host) {
  const catchUp = host.everyFrame("early", "sightPace.catchUp", () => {
    for (const token of [...held]) settle(token);
    if (!held.size) catchUp.stop();
  });
  const missing = path => errorOnce("sightPace.wrap", `${path} not found; a sliding token's sight is worked out in every frame`, new Error(path));

  host.wrap(`${TOKEN}._onAnimationUpdate`, function (wrapped, ...args) {
    const outer = updating;
    updating = this;
    try { return wrapped(...args); }
    finally { updating = outer; }
  }, missing);

  host.wrap(`${TOKEN}.initializeSources`, function (wrapped, ...args) {
    const now = performance.now();
    if (updating === this && now - (lastAt.get(this) ?? -Infinity) < SIGHT_MS) {
      held.add(this);
      catchUp.start();
      return undefined;
    }
    held.delete(this);
    lastAt.set(this, now);
    return wrapped(...args);
  }, missing, "MIXED");

  host.onTearDown("sightPace", () => { held.clear(); catchUp.stop(); });
}

export const feature = defineFeature({ id: "sightPace", init });
