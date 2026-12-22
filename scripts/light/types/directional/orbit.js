import { FLAGS, hundredths } from "../../../core/flag-schema.js";
import { everyFrame } from "../../../host/frame/schedule.js";
import { onTearDown } from "../../../host/lifecycle/lifetime.js";
import { incomingFlag, setIncomingFlag } from "../../../host/scene/flags.js";
import { onLightEvent, rebuildLights } from "../../../host/scene/light-events.js";
import { quality } from "../../../host/settings/quality.js";
import { typeState } from "../../descriptor.js";
import { currentRotation, DEFAULTS, dirFlags, isDirectional } from "./flags.js";
import { directionalLights, markLight } from "./marker.js";

// Each move recomputes shadows, so a light moves only after it turns the update step and the update interval passes.
const orbit = { frames: null, last: new Map() };

function orbiting(mode) {
  return directionalLights().filter(l => !l.isPreview && dirFlags(l.document)?.orbit === mode);
}

function moveLights(lights, force) {
  const now = performance.now();
  const { orbitStep: step, orbitMs: interval } = quality();
  const due = [];
  for (const light of lights) {
    const prev = orbit.last.get(light.id) ?? { rotation: typeState(light, "directional")?.rotation ?? 0, at: -Infinity };
    if (!force && now - prev.at < interval) continue;
    const rotation = currentRotation(light.document);
    const delta = Math.abs(((rotation - prev.rotation + 540) % 360) - 180);
    if (delta < step && !force) continue;
    orbit.last.set(light.id, { rotation, at: now });
    due.push(light);
  }
  return rebuildLights(due, "directional.orbit", markLight);
}

export function syncOrbit() {
  if (canvas?.ready && orbiting("realtime").length > 0) orbit.frames.start();
  else orbit.frames.stop();
}

// A changed light measures its next orbit step from where it is.
export function forgetTurn(id) {
  orbit.last.delete(id);
}

export const orbitRunning = () => orbit.frames.running;

export function installOrbit() {
  orbit.frames = everyFrame("update", "directional.orbit", () => { moveLights(orbiting("realtime"), false); });

  // Re-anchoring the clock on a direction or orbit change lets the light carry on from where it is.
  onLightEvent("preUpdateAmbientLight", "directional.orbitClock", (doc, changes) => {
    const incoming = incomingFlag(changes, FLAGS.directional);
    if (!isDirectional(doc) && !incoming) return;
    const before = dirFlags(doc) ?? DEFAULTS;
    const after = { ...before, ...(incoming ?? {}) };
    const orbitChanged = ["orbit", "speed", "dayLength"].some(k => incoming && k in incoming && incoming[k] !== before[k]);
    if (!("rotation" in changes) && !orbitChanged) return;
    if (!("rotation" in changes) && before.orbit !== "off") {
      // The light stays where it has turned to.
      changes.rotation = hundredths(currentRotation(doc, before));
    }
    if (after.orbit !== "off" || before.orbit !== "off") {
      setIncomingFlag(changes, FLAGS.directional, "epoch", Date.now());
      setIncomingFlag(changes, FLAGS.directional, "worldEpoch", game.time.worldTime);
    }
  }, { everyScene: true });

  Hooks.on("updateWorldTime", () => { if (canvas?.ready) moveLights(orbiting("worldtime"), false); });
  onLightEvent("createAmbientLight", "directional.orbit", () => syncOrbit());
  onLightEvent("deleteAmbientLight", "directional.orbit", doc => { orbit.last.delete(doc.id); syncOrbit(); });
  // Foundry fires canvasTearDown only for a canvas that was ready, so a failed draw skips the disposer and this repeats its reset.
  Hooks.on("canvasReady", () => { orbit.last.clear(); syncOrbit(); });
  onTearDown("directional.orbit", () => {
    orbit.frames.stop();
    orbit.last.clear();
  });
}
