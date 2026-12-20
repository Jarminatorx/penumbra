// Failure reports, with no Foundry in them, so the pure PIXI modules (bounce-simple.js) report too.

/**
 * A failure, reported whatever the debug settings: console.error once per key, since the paths that report
 * through here run for every wall in every frame.
 */
const reported = new Map();
export function errorOnce(key, message, err) {
  if (reported.has(key)) return;
  reported.set(key, { key, message, error: String(err?.stack ?? err), at: new Date().toISOString() });
  console.error(`penumbra | ${message}`, err);
}

/** Every failure reported this session, first of each kind, for api.status(). */
export const failures = () => [...reported.values()].map(f => ({ ...f }));
