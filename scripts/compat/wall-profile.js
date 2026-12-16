// compat/wall-profile.js — the only place Penumbra touches Wall Profile (optional): heights through its api.
// Each call asks for the api afresh, as Wall Profile's README requires; never cache it at init.

const WALL_PROFILE_ID = "wall-profile";

function api() {
  const mod = globalThis.game?.modules?.get?.(WALL_PROFILE_ID);
  return mod?.active ? mod.api ?? null : null;
}

function call(name, ...args) {
  const fn = api()?.[name];
  if (typeof fn !== "function") return undefined;
  try { return fn(...args); } catch { return undefined; }
}

export function isActive() {
  return !!api();
}

// Wall Profile's Advanced Vision switch for the scene; off makes every wall full height.
// A Wall Profile without heightsApply predates the switch, so its heights always apply.
function heightsApply(scene) {
  return call("heightsApply", scene ?? globalThis.canvas?.scene) !== false;
}

function sceneOf(wall) {
  return (wall?.document ?? wall)?.parent ?? null;
}

// Where getWallBounds' answers come from, for diagnostics.
export function wallBoundsProvider(wall) {
  return isActive() && heightsApply(sceneOf(wall)) ? WALL_PROFILE_ID : "full height";
}

// { bottom, top } for a Wall placeable or WallDocument; ±Infinity for no limit.
export function getWallBounds(wall) {
  const b = wall && heightsApply(sceneOf(wall)) ? call("getWallBounds", wall) : undefined;
  return {
    bottom: Number.isFinite(b?.bottom) ? b.bottom : -Infinity,
    top: Number.isFinite(b?.top) ? b.top : Infinity
  };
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
function levelBase(level) {
  const e = level?.elevation;
  const v = Number(typeof e === "number" ? e : e?.base ?? e?.bottom ?? level?.bottom);
  return Number.isFinite(v) ? v : 0;
}

// Always the light's own level: floorAt({ source }) is for vision sources and would give a light the viewed level.
export function floorOf(level) {
  if (!level) return 0;
  const v = Number(call("floorAt", { level }));
  return Number.isFinite(v) ? v : levelBase(level);
}
