import { FLAGS } from "../../../core/flag-schema.js";
import { everyFrame } from "../../../host/frame/schedule.js";
import { onTearDown } from "../../../host/lifecycle/lifetime.js";
import { incomingFlag, setIncomingFlag } from "../../../host/scene/flags.js";
import { onLightEvent, rebuildLights } from "../../../host/scene/light-events.js";
import { quality } from "../../../host/settings/quality.js";
import { typeState } from "../../descriptor.js";
import { currentRotation, DEFAULTS, dirFlags, isDirectional } from "./flags.js";
import { directionalLights, markLight } from "./marker.js";

/*
 * Orbit: work in every frame (host/frame/schedule.js) while any light orbits in real time. A light
 * moves once it has turned at least the update step and the update interval
 * has passed (each move recomputes its shadows).
 */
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

/** A light changed: its next orbit step is measured from where it is now. */
export function forgetTurn(id) {
  orbit.last.delete(id);
}

export const orbitRunning = () => orbit.frames.running;

export function installOrbit() {
  orbit.frames = everyFrame("update", "directional.orbit", () => { moveLights(orbiting("realtime"), false); });

  /*
   * Orbiting lights: re-anchor the clock whenever the direction or the orbit
   * settings change, so the light carries on from where it is. Runs on the
   * client making the change (changes are already diffed).
   */
  onLightEvent("preUpdateAmbientLight", "directional.orbitClock", (doc, changes) => {
    const incoming = incomingFlag(changes, FLAGS.directional);
    if (!isDirectional(doc) && !incoming) return;
    const before = dirFlags(doc) ?? DEFAULTS;
    const after = { ...before, ...(incoming ?? {}) };
    const orbitChanged = ["orbit", "speed", "dayLength"].some(k => incoming && k in incoming && incoming[k] !== before[k]);
    if (!("rotation" in changes) && !orbitChanged) return;
    if (!("rotation" in changes) && before.orbit !== "off") {
      // Keep the light where it is now (not where it was at the last anchor).
      changes.rotation = Math.round(currentRotation(doc, before) * 100) / 100;
    }
    if (after.orbit !== "off" || before.orbit !== "off") {
      setIncomingFlag(changes, FLAGS.directional, "epoch", Date.now());
      setIncomingFlag(changes, FLAGS.directional, "worldEpoch", game.time.worldTime);
    }
  }, { everyScene: true });

  Hooks.on("updateWorldTime", () => { if (canvas?.ready) moveLights(orbiting("worldtime"), false); });
  onLightEvent("createAmbientLight", "directional.orbit", () => syncOrbit());
  onLightEvent("deleteAmbientLight", "directional.orbit", doc => { orbit.last.delete(doc.id); syncOrbit(); });
  // Foundry fires canvasTearDown only for a canvas that was ready: after a failed draw the disposer never ran, so the reset is repeated here.
  Hooks.on("canvasReady", () => { orbit.last.clear(); syncOrbit(); });
  onTearDown("directional.orbit", () => {
    orbit.frames.stop();
    orbit.last.clear();
  });
}
