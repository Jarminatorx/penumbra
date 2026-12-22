// This file imports no Foundry, so the pure PIXI modules can report too.

const reported = new Map();

function record(key, message, err) {
  const known = reported.get(key);
  if (known) { known.count++; return false; }
  reported.set(key, { key, message, error: String(err?.stack ?? err), at: new Date().toISOString(), count: 1 });
  return true;
}

// For paths that run per wall or per frame: console.error for the first failure of a key, a count for the rest.
export function errorOnce(key, message, err) {
  if (record(key, message, err)) console.error(`penumbra | ${message}`, err);
}

export function reportError(message, err) {
  record(message, message, err);
  console.error(`penumbra | ${message}`, err);
}

// Every failure reported this session, the first of each key with its repeat count, for api.status().
export const failures = () => [...reported.values()].map(f => ({ ...f }));
