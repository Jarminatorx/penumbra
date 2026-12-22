import { FLAG } from "./steps.js";

const SHARED = Symbol.for(FLAG);

const shared = () => (globalThis[SHARED] ??= { offers: [], running: null });

/** Offer this copy of the panel. Once every module has offered its own, the newest starts; `start` answers what other code may call. */
export function offer(version, start) {
  const { offers } = shared();
  offers.push({ version, start });
  if (offers.length === 1) Hooks.once("setup", startNewest);
}

function startNewest() {
  const newest = shared().offers.reduce((best, next) => (foundry.utils.isNewerVersion(next.version, best.version) ? next : best));
  shared().running = newest.start();
}

/** The copy that runs, whichever module it came from: `{ browse, tests, openTest }`. */
export const running = () => shared().running;
