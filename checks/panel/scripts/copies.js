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

/** Keep the panel off the canvas until the page reloads. */
export function silencePanel() {
  shared().held = (shared().held ?? 0) + 1;
}

/** Keep the panel from following the canvas during `work`, which changes scenes one after another; it looks once at the end. */
export async function holdPanel(work) {
  const state = shared();
  silencePanel();
  try {
    return await work();
  } finally {
    state.held -= 1;
    await state.running.sync();
  }
}

export const panelHeld = () => shared().held > 0;

/** The copy that runs, whichever module it came from: `{ browse, tests, openTest }`. */
export const running = () => shared().running;
