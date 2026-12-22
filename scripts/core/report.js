// Failure reports, with no Foundry in them, so the pure PIXI modules (bounce-mesh.js) report too.

const reported = new Map();

function record(key, message, err) {
  const known = reported.get(key);
  if (known) { known.count++; return false; }
  reported.set(key, { key, message, error: String(err?.stack ?? err), at: new Date().toISOString(), count: 1 });
  return true;
}

/** A failure on a path that runs for every wall or in every frame: console.error for the first of its key, counted after. */
export function errorOnce(key, message, err) {
  if (record(key, message, err)) console.error(`penumbra | ${message}`, err);
}

/** A failure of something done once or by hand: console.error every time. */
export function reportError(message, err) {
  record(message, message, err);
  console.error(`penumbra | ${message}`, err);
}

/** Every failure reported this session, the first of each key with the count of its repeats, for api.status(). */
export const failures = () => [...reported.values()].map(f => ({ ...f }));
