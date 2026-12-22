import { makeLogger } from "../../host/log.js";

export const FEATURE = "bounce";
export const S = k => `${FEATURE}.${k}`;

export let active = false;
export function setActive() { active = true; }
export let debug = false;
export function setDebug(on) { debug = on; }
export const { log } = makeLogger("bounce", () => debug);

export const simpleState = { areas: null, grid: null, ids: null, key: null, wallStats: null, doors: [], timing: null, tintLights: new Set(), instant: false, entries: [], shown: new Map(), mesh: null, companion: null, see: null, nearMaps: new Map(), nearTex: null, nearRect: new Float32Array([0, 0, 1, 1]), nearSize: new Float32Array([1, 1]), nearAtlas: new Float32Array([1, 1, 1]), ranges: [], seeRanges: [], order: [], lastTick: 0, easing: false, ms: 0 };
