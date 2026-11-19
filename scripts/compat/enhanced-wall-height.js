// compat/enhanced-wall-height.js — Enhanced Wall Height (optional).
//
// The floor: the ground a level's lights shine on and its shadows fall on.
// Enhanced Wall Height's api.floorAt({ level }) when it runs (Heightmaps'
// terrain will answer through it later), else its own rule, copied: the
// level's base elevation (elevation.base, else elevation.bottom); 0 without a
// level. Always pass the light's own level: floorAt({ source }) is for vision
// sources (their sight's level) and would give a light the viewed level.

const EWH_ID = "enhanced-wall-height";

function ownRule(level) {
  const e = level?.elevation;
  const v = Number(typeof e === "number" ? e : e?.base ?? e?.bottom ?? level?.bottom);
  return Number.isFinite(v) ? v : 0;
}

export function floorOf(level) {
  if (!level) return 0;
  const mod = globalThis.game?.modules?.get?.(EWH_ID);
  const fn = mod?.active ? mod.api?.floorAt : null;
  if (typeof fn === "function") {
    try {
      const v = Number(fn({ level }));
      if (Number.isFinite(v)) return v;
    } catch { /* fall through to the same rule */ }
  }
  return ownRule(level);
}
