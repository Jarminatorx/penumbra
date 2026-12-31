import { isInteracting } from "../frame/interaction.js";
import { getSetting } from "./values.js";

// One quality setting drives every feature's cost. "auto" follows Foundry's Performance Mode; 1 (Lowest) only when chosen.
const QUALITY_LEVELS = {
  // sightMs: how often a sliding token's sight is worked out, 20 to 50 times a second.
  // zoomSlack: how far the zoom may change before a directional light's mask, which covers the view, is drawn again.
  // terrainCells: how finely the shade of hills is worked out; terrainSlices: how many parts a wide light's disc is cut into for it.
  // maskBudgetMB: what every lamp's mask may take together, about one scene background's worth of texture.
  1: { terrainCells: 2.5e5, terrainSlices: 8, finiteSteps: 5, softMask: 768, maskBudgetMB: 32, maskTexel: 3, volumes: { resolution: 0.25, maxSamples: 4, octaves: 2, every: 3 }, bounceMs: 250, orbitBounceMs: 4000, orbitStep: 2, orbitMs: 500, motionMs: 100, zoomSlack: 2, sightMs: 50 },
  2: { terrainCells: 4e5, terrainSlices: 12, finiteSteps: 6, softMask: 1024, maskBudgetMB: 32, maskTexel: 2, volumes: { resolution: 0.25, maxSamples: 6, octaves: 2, every: 2 }, bounceMs: 160, orbitBounceMs: 3000, orbitStep: 1, orbitMs: 300, motionMs: 66, zoomSlack: 1.8, sightMs: 40 },
  3: { terrainCells: 6e5, terrainSlices: 16, finiteSteps: 8, softMask: 1536, maskBudgetMB: 64, maskTexel: 2, volumes: { resolution: 0.25, maxSamples: 6, octaves: 3, every: 2 }, bounceMs: 110, orbitBounceMs: 2000, orbitStep: 0.5, orbitMs: 150, motionMs: 50, zoomSlack: 1.5, sightMs: 33 },
  4: { terrainCells: 1e6, terrainSlices: 24, finiteSteps: 12, softMask: 2048, maskBudgetMB: 64, maskTexel: 2, volumes: { resolution: 0.4, maxSamples: 8, octaves: 3, every: 2 }, bounceMs: 80, orbitBounceMs: 1500, orbitStep: 0.25, orbitMs: 100, motionMs: 33, zoomSlack: 1.3, sightMs: 25 },
  5: { terrainCells: 1.5e6, terrainSlices: 32, finiteSteps: 16, softMask: 2560, maskBudgetMB: 128, maskTexel: 1, volumes: { resolution: 0.5, maxSamples: 12, octaves: 3, every: 2 }, bounceMs: 50, orbitBounceMs: 1000, orbitStep: 0.2, orbitMs: 50, motionMs: 16, zoomSlack: 1.3, sightMs: 20 }
};

const FROM_PERFORMANCE_MODE = { 0: 2, 1: 3, 2: 4, 3: 5 };

export function qualityLevel() {
  const n = Number(getSetting("general.quality"));
  if (n >= 1 && n <= 5) return Math.round(n);
  return FROM_PERFORMANCE_MODE[game.settings.get("core", "performanceMode")];
}

// Cheaper while interacting.
export const quality = () => {
  const q = QUALITY_LEVELS[qualityLevel()];
  if (!isInteracting()) return q;
  return { ...q, finiteSteps: Math.min(q.finiteSteps, 6), softMask: Math.min(q.softMask, 1024), maskTexel: Math.max(q.maskTexel ?? 1, 2) };
};
