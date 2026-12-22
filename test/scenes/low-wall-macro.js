// Penumbra: low wall shadow test scene (0.52.7). Paste into a Script macro and run it as GM. Needs Wall Profile on.
// Builds and opens a scene "Penumbra – Low wall test": a 12 ft wall, a directional light from the north at 30°
// (its shadow behind the wall is 12 ÷ tan 30° ≈ 21 ft long, sloping from 12 ft tall at the wall to nothing), and
// tokens of different heights south of it, each named for what it should be. Darkness is full, so a token is only
// seen where light reaches it. Select "Viewer" to see as it does (it's south of the wall, with no darkvision).
//
// What to look for (Viewer selected):
//   Seen:   "Seen – eyes 5 ft, far back"   (the shadow there is under 3 ft tall)
//           "Seen – flying 10 ft, near"    (eyes at 15 ft, over the shadow's 9 ft)
//           "Seen – 12 ft giant, near"     (eyes at the wall's top)
//           "Seen – out of the shadow"
//   Hidden: "Hidden – eyes 5 ft, near"     (the shadow there is 6–9 ft tall)
//           "Hidden – eyes 2 ft, mid"      (the shadow there is 3–6 ft tall)
// Then the bounce re-test: open the light's sheet and set Bounce to On, Dim Light ticked: Bounce's lift reveals the
// hidden two at once (no token moved); Off again: they vanish at once. If they only change after you move something,
// Foundry isn't re-testing tokens when the bounce changes: tell Claude.
// The console (F12) logs each test that lands in the wall's shadow (elevation Foundry passed, eye used, result):
// copy a few lines for Claude. game.modules.get("penumbra").api.softShadows.lowWallLog(false) stops it.
(async () => {
  if (!game.user.isGM) return ui.notifications.warn("GM only.");
  const wallProfile = game.modules.get("wall-profile")?.api;
  if (!wallProfile) ui.notifications.warn("Wall Profile isn't on: the wall counts as full height and every token behind it is hidden.");
  const api = game.modules.get("penumbra")?.api;
  if (!api?.directional) return ui.notifications.error("Penumbra's directional lights aren't on.");
  const name = "Penumbra – Low wall test";
  for (const s of game.scenes.filter(s => s.name === name)) await s.delete();
  const g = 100, sq = n => n * g;
  const scene = await Scene.create({
    name, width: sq(24), height: sq(14), padding: 0.1, grid: { size: g, distance: 5, units: "ft" },
    tokenVision: true, fog: { exploration: false },
    environment: { darknessLevel: 1, globalLight: { enabled: false } }
  });
  await scene.view();
  await new Promise(r => setTimeout(r, 500));
  const ox = canvas.dimensions.sceneRect.x, oy = canvas.dimensions.sceneRect.y;
  const at = (c, r) => ({ x: ox + sq(c), y: oy + sq(r) });
  // The wall, 12 ft tall, along row 4.
  const a = at(2, 4), b = at(17, 4);
  const tokenHeight = h => (wallProfile ? foundry.utils.expandObject(wallProfile.tokenHeightUpdate(h)) : {});
  await scene.createEmbeddedDocuments("Wall", [{ c: [a.x, a.y, b.x, b.y], ...(wallProfile ? foundry.utils.expandObject(wallProfile.wallBoundsUpdate(0, 12)) : {}) }]);
  // The light: from the north (travelling south), altitude 30°, Bounce off for now.
  const lightDoc = await api.directional.create({ x: at(10, 1).x, y: at(10, 1).y, rotation: 0, altitude: 30 });
  await lightDoc.update({ "flags.penumbra.bounce.mode": "off", "config.luminosity": 0.75 });
  // Tokens (no actors): column, row (top-left square), eye height above their elevation, elevation.
  const tokens = [
    ["Hidden – eyes 5 ft, near", 4, 5, 5, 0],
    ["Hidden – eyes 2 ft, mid", 7, 6, 2, 0],
    ["Seen – eyes 5 ft, far back", 10, 7, 5, 0],
    ["Seen – flying 10 ft, near", 12, 5, 5, 10],
    ["Seen – 12 ft giant, near", 14, 5, 12, 0],
    ["Seen – out of the shadow", 8, 10, 5, 0]
  ];
  const DISPLAY = CONST.TOKEN_DISPLAY_MODES?.ALWAYS ?? 50;
  const data = tokens.map(([n, c, r, h, e]) => ({
    name: n, ...at(c, r), elevation: e, width: 1, height: 1, displayName: DISPLAY, texture: { src: "icons/svg/mystery-man.svg" },
    sight: { enabled: false }, ...tokenHeight(h)
  }));
  data.push({ name: "Viewer", ...at(20, 6), width: 1, height: 1, displayName: DISPLAY, texture: { src: "icons/svg/eye.svg" },
    sight: { enabled: true, range: 0 }, ...tokenHeight(5) });
  await scene.createEmbeddedDocuments("Token", data);
  api.softShadows?.lowWallLog?.(true);
  ui.notifications.info("Low wall test ready: select Viewer (Token layer) and compare the names with what you see.");
})();
