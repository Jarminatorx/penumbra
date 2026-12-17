// compat/wall-profile.js — the only place Penumbra touches Wall Profile (optional): heights through its api.
// Each call asks for the api afresh, as Wall Profile's README requires; never cache it at init.

const WALL_PROFILE_ID = "wall-profile";

function api() {
  const mod = globalThis.game?.modules?.get?.(WALL_PROFILE_ID);
  return mod?.active ? mod.api ?? null : null;
}

// Logged once per api name: some of these run for every wall in every frame.
const failed = new Set();
function call(name, ...args) {
  const fn = api()?.[name];
  if (typeof fn !== "function") return undefined;
  try { return fn(...args); }
  catch (err) {
    if (!failed.has(name)) { failed.add(name); console.error(`penumbra | Wall Profile's api.${name} failed; walls count as full height`, err); }
    return undefined;
  }
}

export function isActive() {
  return !!api();
}

// Wall Profile's Advanced Vision switch for the scene; off makes every wall full height.
// An undefined scene lets Wall Profile fall back to the viewed one.
function heightsApply(scene) {
  return call("heightsApply", scene) !== false;
}

function sceneOf(wall) {
  return (wall?.document ?? wall)?.parent ?? undefined;
}

// { bottom, top, from } for a Wall placeable or WallDocument; ±Infinity for no limit.
// context ({ level } or { poly }): the floor Wall Profile counts a bottomless wall's Default Wall Height from.
export function getWallBounds(wall, context) {
  const on = !!wall && isActive() && heightsApply(sceneOf(wall));
  const b = on ? call("getWallBounds", wall, context) : undefined;
  return {
    bottom: Number.isFinite(b?.bottom) ? b.bottom : -Infinity,
    top: Number.isFinite(b?.top) ? b.top : Infinity,
    from: on ? WALL_PROFILE_ID : "full height"
  };
}

export function onDefaultWallHeightChanged(fn) {
  globalThis.Hooks?.on?.("wallProfile.defaultWallHeightChanged", fn);
}

export function eyeOf(token) {
  const v = token ? Number(call("eye", token)) : NaN;
  return Number.isFinite(v) ? v : null;
}

export function tokenHeightOf(tokenDoc) {
  const eye = eyeOf(tokenDoc);
  const elev = Number(tokenDoc?.elevation ?? 0) || 0;
  return eye !== null && eye > elev ? eye - elev : null;
}

// Wall Profile's own rule, copied: the level's base elevation (elevation.base, else elevation.bottom).
function baseElevation(level) {
  const e = level?.elevation;
  const v = Number(typeof e === "number" ? e : e?.base ?? e?.bottom ?? level?.bottom);
  return Number.isFinite(v) ? v : 0;
}

// Always the light's own level: floorAt({ source }) is for vision sources and would give a light the viewed level.
export function floorOf(level) {
  if (!level) return 0;
  const v = Number(call("floorAt", { level }));
  return Number.isFinite(v) ? v : baseElevation(level);
}
