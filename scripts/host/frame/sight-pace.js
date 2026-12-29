import { errorOnce } from "../../core/report.js";
import { defineFeature } from "../lifecycle/feature.js";
import { quality } from "../settings/quality.js";

// Foundry works out a sliding token's sight in every frame; here 20 (Quality 1) to 50 (Quality 5) times a second, and once
// more when the slide ends. Foundry explores only what a worked-out sight covers: at 10 a second a token slid past openings unseen.
const TOKEN = "foundry.canvas.placeables.Token.prototype";
// A frame this little early (ms) counts as on time.
const EARLY = 1;

// token → when its next look is due. Each is set from the last one's due time, so a look that waits for a frame
// doesn't put the rest off: 50 a second comes out as five frames of six at 60 fps.
const dueAt = new WeakMap();
function lookNext(token, now) {
  const ms = quality().sightMs, due = dueAt.get(token) ?? -Infinity;
  dueAt.set(token, now - due > ms ? now + ms : Math.max(due + ms, now + ms / 2));
}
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
    if (updating === this && now < (dueAt.get(this) ?? -Infinity) - EARLY) {
      held.add(this);
      catchUp.start();
      return undefined;
    }
    held.delete(this);
    lookNext(this, now);
    return wrapped(...args);
  }, missing, "MIXED");

  host.onTearDown("sightPace", () => { held.clear(); catchUp.stop(); });
}

export const feature = defineFeature({ id: "sightPace", init });
