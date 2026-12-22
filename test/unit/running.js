/**
 * Stand-in features a test switches on and off: `running.add("spot")`. isRunning asks the part defined last under an
 * id, so call this after importing the real parts.
 */
export async function standInFeatures(ids) {
  const { defineFeature } = await import("../../scripts/host/lifecycle/feature.js");
  const on = new Set();
  for (const id of ids) defineFeature({ id, isActive: () => on.has(id) });
  return on;
}
