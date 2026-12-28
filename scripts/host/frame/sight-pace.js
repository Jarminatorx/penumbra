import { errorOnce } from "../../core/report.js";
import { defineFeature } from "../lifecycle/feature.js";
import { getSetting } from "../settings/values.js";

// Foundry works out a sliding token's sight in every frame; here about 30 times a second, and once more when the slide ends.
// The pace is the same at every Quality: Foundry explores only what a worked-out sight covers, so a slower pace leaves gaps.
const TOKEN = "foundry.canvas.placeables.Token.prototype";
// Just under two frames and six at 60 fps, so a frame that comes a little early still counts as the last.
const SIGHT_MS = { 30: 30, 10: 95 };
const sightMs = () => SIGHT_MS[getSetting("general.sightPace")] ?? SIGHT_MS[30];

const lastAt = new WeakMap();
const held = new Set();
let updating = null;

// Works out a held token's sight once its slide has ended.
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
  const missing = "a sliding token's sight is worked out in every frame";

  host.wrap(`${TOKEN}._onAnimationUpdate`, function (wrapped, ...args) {
    const outer = updating;
    updating = this;
    try { return wrapped(...args); }
    finally { updating = outer; }
  }, missing);

  host.wrap(`${TOKEN}.initializeSources`, function (wrapped, ...args) {
    const now = performance.now();
    if (updating === this && now - (lastAt.get(this) ?? -Infinity) < sightMs()) {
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
