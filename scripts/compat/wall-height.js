// compat/wall-height.js — the only file that reads Wall Height's flags or globals.
// The same rules as Enhanced Wall Height's and Slow Doors' copies (checked
// against Wall Height's source, 2025-11):
//   - a wall's bounds live at flags["wall-height"].top / .bottom (null: no
//     limit); WallHeight.getWallBounds(wall) reads exactly those
//   - Token#losHeight = elevation + Wall Height's token height (its flag, else
//     its default: auto 0.89 × size × grid × scale, or a fixed height). Wall
//     Height puts a token's light at losHeight too (light.shape.origin.b / t)
//   - WallHeight.getSourceElevationBounds is for tokens and Levels ranges: it
//     gives nothing useful for a wall, so it isn't used here

const WALL_HEIGHT_ID = "wall-height";

export function isActive() {
  return globalThis.game?.modules?.get?.(WALL_HEIGHT_ID)?.active === true;
}

// { bottom, top } for a WallDocument (or Wall), as Wall Height sees it.
export function getBounds(wallDoc) {
  const helper = globalThis.WallHeight?.getWallBounds;
  let raw = null;
  if (typeof helper === "function") {
    try { raw = helper.call(globalThis.WallHeight, wallDoc); } catch { raw = null; }
  }
  raw ??= (wallDoc?.document ?? wallDoc)?.flags?.[WALL_HEIGHT_ID] ?? {};
  const num = v => (v === null || v === undefined || v === "" ? NaN : Number(v));
  const bottom = num(raw?.bottom), top = num(raw?.top);
  return { bottom: Number.isFinite(bottom) ? bottom : -Infinity, top: Number.isFinite(top) ? top : Infinity };
}

// A token's height above its elevation as Wall Height has it (its eye,
// losHeight − elevation), or null without Wall Height or a placeable.
export function tokenHeightOf(tokenDoc) {
  if (!isActive()) return null;
  const token = tokenDoc?.object;
  const eye = Number(token?.losHeight), elev = Number(tokenDoc?.elevation ?? 0) || 0;
  return Number.isFinite(eye) && eye > elev ? eye - elev : null;
}

// 0.53.9: Wall Height rebuilds every light in the scene whenever the viewer's height changes (a token selected or
// released, a selected token's elevation changed): ~135 ms on a 3000-wall scene, each time. Only lights without
// Advanced Lighting follow the viewer's height (Wall Height's own rule, setSourceElevation); one with it (or with
// Advanced Lighting on for the world) keeps its own heights, so rebuilding it changes nothing. Same debounce and
// steps as Wall Height's; tokens' lights (at their own eye) only when they shine. Anything unexpected: Wall Height's
// own rebuild.
export function rebuildOnlyWhatFollows() {
  const wh = globalThis.WallHeight;
  if (!isActive() || !wh || typeof wh.reinitializeLightSources !== "function" || wh._penumbraRebuild) return false;
  const original = wh.reinitializeLightSources;
  let lastGlobal = null;
  const run = () => {
    try {
      if (game.Levels3DPreview?._active) return;
      const global = game.settings.get(WALL_HEIGHT_ID, "globalAdvancedLighting") === true;
      // The world switch just changed: every light follows the new rule once.
      const all = lastGlobal !== null && lastGlobal !== global;
      lastGlobal = global;
      for (const l of canvas.lighting?.placeables ?? []) {
        if (!all && (global || l.document?.getFlag?.(WALL_HEIGHT_ID, "advancedLighting"))) continue;
        l.initializeLightSource();
      }
      for (const t of canvas.tokens?.placeables ?? []) {
        const light = t.document?.light;
        if (all || Number(light?.dim) > 0 || Number(light?.bright) > 0) t.initializeLightSource();
      }
      wh.processRegions?.();
    } catch (err) {
      console.error("penumbra | wall-height | light rebuild failed; Wall Height's own instead", err);
      try { original(); } catch { /* nothing more to do */ }
    }
  };
  try { lastGlobal = game.settings.get(WALL_HEIGHT_ID, "globalAdvancedLighting") === true; } catch { lastGlobal = null; }
  const debounce = globalThis.foundry?.utils?.debounce;
  wh.reinitializeLightSources = typeof debounce === "function" ? debounce(run, 16) : run;
  // 0.53.10: and its perception update asked Foundry for "initializeLightSources" too (v14 reads that as "rebuild
  // every light"), after the selective rebuild: measured live, every light was still rebuilt on selecting a token.
  // The same update without that flag; the lights that follow the viewer are rebuilt above.
  const schedule = wh.schedulePerceptionUpdate;
  if (typeof schedule === "function") {
    wh.schedulePerceptionUpdate = function (reinitializeLightSources = true) {
      if (!canvas?.ready) return;
      if (reinitializeLightSources) this.reinitializeLightSources();
      canvas.perception.update({ initializeSounds: true, initializeVision: true, refreshLighting: true, refreshSounds: true, refreshOcclusion: true, refreshVision: true }, true);
    };
  }
  wh._penumbraRebuild = { original, schedule };
  return true;
}
