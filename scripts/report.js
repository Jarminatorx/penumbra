// Failure reports, with no Foundry in them, so the pure PIXI modules (bounce-field.js, bounce-simple.js) report too.

/**
 * A failure, reported whatever the debug settings: console.error once per key, since the paths that report
 * through here run for every wall in every frame.
 */
const reported = new Set();
export function errorOnce(key, message, err) {
  if (reported.has(key)) return;
  reported.add(key);
  console.error(`penumbra | ${message}`, err);
}
