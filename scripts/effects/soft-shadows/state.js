import { MODULE_ID } from "../../core/ids.js";
import { makeLogger } from "../../host/log.js";

export const FEATURE = "softShadows";
export const KEY = Symbol(`${MODULE_ID}.${FEATURE}`);
/** Full setting key for this feature. */
export const S = k => `${FEATURE}.${k}`;

export let debug = false;
export function setDebug(on) { debug = on; }
export const { log } = makeLogger("soft-shadows", () => debug);

/** Whether init() ran (the feature is on): the light sheet only shows the section then. */
export let active = false;
export function setActive() { active = true; }

/*
 * Timing (diagnose().perf, api.perf()): per light, how long its mask update
 * takes; overall, wall cache hits / misses, builds, draws, unchanged masks
 * kept and draws deferred to the next frame.
 */
export const perf = { since: performance.now(), hits: 0, misses: 0, keyHits: 0, builds: 0, buildMs: 0, dynBuilds: 0, draws: 0, unchanged: 0, deferred: 0, shapeMs: 0, shapes: 0, sweepsSkipped: 0, baseDraws: 0, baseCopies: 0 };

/** A light's own record: Soft Shadows keeps everything it knows of a light here. */
export const lightState = source => (source[KEY] ??= {});

const lightPerf = st => (st.perf ??= { n: 0, ms: 0, max: 0, last: 0, shapeMs: 0, shapes: 0 });
export function recordTiming(st, ms) {
  const p = lightPerf(st);
  p.n++; p.ms += ms; p.last = ms; p.max = Math.max(p.max, ms);
}
export function recordShape(st, ms) {
  const p = lightPerf(st);
  p.shapes++; p.shapeMs += ms;
}
