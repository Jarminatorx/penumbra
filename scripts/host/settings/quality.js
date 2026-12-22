import { isInteracting } from "../frame/interaction.js";
import { getSetting } from "./values.js";

/**
 * One quality setting for the whole module (this client), driving every
 * feature's cost: Soft Shadows' mask resolution cap, Volumetrics' resolution /
 * beam samples / noise layers, how often Bounce rebuilds and how finely a
 * directional light's orbit steps. "auto" follows Foundry's own Performance
 * Mode (Low → 2, Medium → 3, High → 4, Maximum → 5), so the two never fight;
 * 1 (Lowest) only when chosen.
 */
const QUALITY_LEVELS = {
  // 0.17.0: every level one step cheaper (finite-height strips, mask size and density, volumetrics at the top).
  // 0.36.0 (performance pass): finite strips 6/8/12/16/20 → 5/6/8/12/16; volumetrics a little cheaper from Quality 3
  // up, their soft part drawn every `every` frames; orbits stepped less often (orbitMs 500/250/100/50/16 → 500/300/150/100/50) and in bigger
  // steps at the top. Quality 5's largest mask 3072 → 2560.
  // zoomSlack: how far the zoom may change before a directional light's mask, which covers the view, is drawn again.
  // maskBudgetMB: what every lamp's mask may take together, about one scene background's worth of texture.
  1: { finiteSteps: 5, softMask: 768, maskBudgetMB: 32, maskTexel: 3, volumes: { resolution: 0.25, maxSamples: 4, octaves: 2, every: 3 }, bounceMs: 250, orbitBounceMs: 4000, orbitStep: 2, orbitMs: 500, motionMs: 100, zoomSlack: 2 },
  2: { finiteSteps: 6, softMask: 1024, maskBudgetMB: 32, maskTexel: 2, volumes: { resolution: 0.25, maxSamples: 6, octaves: 2, every: 2 }, bounceMs: 160, orbitBounceMs: 3000, orbitStep: 1, orbitMs: 300, motionMs: 66, zoomSlack: 1.8 },
  3: { finiteSteps: 8, softMask: 1536, maskBudgetMB: 64, maskTexel: 2, volumes: { resolution: 0.25, maxSamples: 6, octaves: 3, every: 2 }, bounceMs: 110, orbitBounceMs: 2000, orbitStep: 0.5, orbitMs: 150, motionMs: 50, zoomSlack: 1.5 },
  4: { finiteSteps: 12, softMask: 2048, maskBudgetMB: 64, maskTexel: 2, volumes: { resolution: 0.4, maxSamples: 8, octaves: 3, every: 2 }, bounceMs: 80, orbitBounceMs: 1500, orbitStep: 0.25, orbitMs: 100, motionMs: 33, zoomSlack: 1.3 },
  5: { finiteSteps: 16, softMask: 2560, maskBudgetMB: 128, maskTexel: 1, volumes: { resolution: 0.5, maxSamples: 12, octaves: 3, every: 2 }, bounceMs: 50, orbitBounceMs: 1000, orbitStep: 0.2, orbitMs: 50, motionMs: 16, zoomSlack: 1.3 }
};

const FROM_PERFORMANCE_MODE = { 0: 2, 1: 3, 2: 4, 3: 5 };

/** This client's quality level, 1–5. */
export function qualityLevel() {
  const n = Number(getSetting("general.quality"));
  if (n >= 1 && n <= 5) return Math.round(n);
  return FROM_PERFORMANCE_MODE[game.settings.get("core", "performanceMode")];
}

/** The current level's numbers (cheaper while interacting). */
export const quality = () => {
  const q = QUALITY_LEVELS[qualityLevel()];
  if (!isInteracting()) return q;
  return { ...q, finiteSteps: Math.min(q.finiteSteps, 6), softMask: Math.min(q.softMask, 1024), maskTexel: Math.max(q.maskTexel ?? 1, 2) };
};
