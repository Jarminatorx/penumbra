// Penumbra – vision check (0.50.33; 0.50.38: more about each light and viewer). Run as a Script macro on the client that sees too much (a player, or the GM
// with the token selected). It prints one JSON line to the console (F12): copy it into the chat with Claude.
// It lists every light source Foundry holds (even ones that look off), how big its drawn shape and its lit area are,
// and how Foundry's vision is put together, so we can tell which light shows through walls, and why.
(() => {
  const area = pts => { let a = 0; if (!pts) return 0; for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) a += pts[j] * pts[i + 1] - pts[i] * pts[j + 1]; return Math.round(Math.abs(a) / 2); };
  const api = game.modules.get("penumbra")?.api;
  const lights = [];
  const listOf = c => { if (!c) return []; if (typeof c.entries === "function") return [...c.entries()]; if (typeof c.values === "function") return [...c.values()].map((s, i) => [s?.sourceId ?? i, s]); if (Array.isArray(c)) return c.map((s, i) => [s?.sourceId ?? i, s]); return Object.entries(c); };
  for (const [id, s] of listOf(canvas.effects?.lightSources)) {
    const doc = s.object?.document;
    const st = Object.getOwnPropertySymbols(s).map(k => s[k]).find(v => v && "detectShape" in v);
    lights.push({
      id, cls: s.constructor?.name, name: doc?.name ?? null, docHidden: !!doc?.hidden, active: s.active, disabled: !!s.data?.disabled,
      luminosity: s.data?.luminosity, vision: !!s.data?.vision, walls: s.data?.walls, global: !!s.isGlobal,
      shape: area(s.shape?.points), lit: area(st?.detectShape?.points), hard: area(st?.hardShape?.points),
      // 0.50.38: is the light still a light on the canvas (a leftover source would light the map with nothing there)?
      objectGone: !s.object || !!s.object.destroyed, onLayer: !!canvas.lighting?.placeables?.includes?.(s.object), docInScene: !!(doc && canvas.scene?.lights?.get?.(doc.id)),
      layers: Object.keys(s.layers ?? {}).filter(k => s.layers[k]?.active !== false), hasActiveLayer: s.hasActiveLayer, kind: doc?.flags?.penumbra?.kind ?? null
    });
  }
  const v = canvas.visibility, vis = v?.vision;
  const kids = o => (o?.children ?? []).map(c => `${c.name || c.constructor?.name}${c.visible === false ? "(hidden)" : ""}${c.mask ? "[masked]" : ""}`);
  const viewers = listOf(canvas.effects?.visionSources).map(([id, s]) => ({ id, active: s.active, los: area(s.los?.points), fov: area(s.fov?.points ?? s.shape?.points), range: s.data?.radius ?? null, mode: s.visionMode?.id ?? s.data?.visionMode ?? null, token: s.object?.name ?? null }));
  const out = {
    penumbra: game.modules.get("penumbra")?.version, user: game.user?.name, gm: game.user?.isGM,
    darkness: canvas.environment?.darknessLevel, globalLight: !!canvas.environment?.globalLightSource?.active,
    modules: [...game.modules.values()].filter(m => m.active).map(m => m.id),
    softShadowsClient: game.settings.get("penumbra", "softShadows.thisClient"),
    visionPatched: api?.softShadows ? (() => { try { return api.softShadows.diagnose?.()?.visionPatched; } catch { return "?"; } })() : "no soft shadows",
    lights, viewers,
    vision: { parts: kids(vis), light: kids(vis?.light), lightMask: vis?.light?.mask ? (vis.light.mask.constructor?.name ?? "yes") : null },
    sceneLights: canvas.scene?.lights?.size ?? null, fogExploration: canvas.scene?.fog?.exploration ?? canvas.scene?.tokenVision ?? null
  };
  console.log("penumbra | vision check", out);
  console.log(JSON.stringify(out));
  ui.notifications.info("Penumbra vision check: one line printed in the console (F12). Copy it to Claude.");
})();
