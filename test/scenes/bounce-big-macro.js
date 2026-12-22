// Penumbra – Bounce big test scene. Paste into a Script macro and run it as GM.
// Builds the scene from modules/penumbra/test/scenes/bounce-big.json (the layout Penumbra's
// headless test test/render/bounce-big.test.js uses): a cave with a grate and doors, a turned room, an
// L-shaped room, a courtyard (10 ft walls), a slit hall, a room with a low (5 ft) side, a sealed
// room, pillars and freestanding walls; one directional light, one spotlight, four point lights
// (one 50 ft up over the courtyard). Needs Penumbra with Directional and Spotlights on, and Wall
// Height for the wall heights. Run it again for a fresh copy.
(async () => {
  const base = "modules/penumbra/test/scenes/";
  const api = game.modules.get("penumbra")?.api;
  if (!game.user.isGM) return ui.notifications.warn("Bounce big test: GM only.");
  if (!api?.directional || !api?.spot) return ui.notifications.error("Bounce big test: Penumbra's Directional lights and Spotlights must be on.");
  const L = await (await fetch(base + "bounce-big.json")).json();
  const g = L.grid.size, [cols, rows] = L.squares;
  const scene = await Scene.create({
    name: L.name, width: cols * g, height: rows * g, padding: 0,
    grid: { size: g, distance: L.grid.distance, units: L.grid.units },
    backgroundColor: "#3a3a3a",
    environment: { darknessLevel: L.darkness },
    tokenVision: false
  });
  await scene.view();

  const S = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES, M = CONST.WALL_MOVEMENT_TYPES ?? S;
  const px = ([x, y]) => [x * g, y * g];
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const wallProfile = game.modules.get("wall-profile")?.api;
  const wallBounds = (bottom, top) => (wallProfile ? foundry.utils.expandObject(wallProfile.wallBoundsUpdate(bottom, top)) : {});
  const walls = [];
  const add = (a, b, kind, top) => {
    const w = { c: [...px(a), ...px(b)], move: M.NORMAL, sight: S.NORMAL, light: S.NORMAL, sound: S.NORMAL, ...wallBounds(0, top) };
    if (kind === "window") Object.assign(w, { sight: S.NONE, light: S.NONE });
    if (kind === "open" || kind === "closed") Object.assign(w, { door: CONST.WALL_DOOR_TYPES.DOOR, ds: kind === "open" ? CONST.WALL_DOOR_STATES.OPEN : CONST.WALL_DOOR_STATES.CLOSED });
    walls.push(w);
  };
  const square = (x, y, s, top) => {
    const q = [[x - s / 2, y - s / 2], [x + s / 2, y - s / 2], [x + s / 2, y + s / 2], [x - s / 2, y + s / 2]];
    for (let i = 0; i < 4; i++) add(q[i], q[(i + 1) % 4], "wall", top);
  };
  for (const r of L.rooms) {
    const top = r.court ? L.courtTop : L.roomTop;
    for (let i = 0; i < r.outline.length; i++) {
      const a = r.outline[i], b = r.outline[(i + 1) % r.outline.length];
      const cuts = r.openings.filter(o => o.side === i).sort((x, y) => x.t[0] - y.t[0]);
      let t = 0;
      for (const c of cuts) {
        if (c.t[0] > t) add(lerp(a, b, t), lerp(a, b, c.t[0]), "wall", top);
        if (c.kind === "grate") {
          const n = 15;
          for (let k = 0; k < n; k++) add(lerp(a, b, c.t[0] + (c.t[1] - c.t[0]) * k / n), lerp(a, b, c.t[0] + (c.t[1] - c.t[0]) * (k + 1) / n), k % 2 ? "window" : "wall", top);
        } else add(lerp(a, b, c.t[0]), lerp(a, b, c.t[1]), c.kind === "low" ? "wall" : c.kind, c.kind === "low" ? L.lowTop : top);
        t = c.t[1];
      }
      if (t < 1) add(lerp(a, b, t), b, "wall", top);
    }
    for (const [x, y, s] of r.pillars ?? []) square(x, y, s, L.roomTop);
  }
  for (const [x, y, s] of L.outside.pillars) square(x, y, s, L.roomTop);
  for (const [a, b] of L.outside.walls) add(a, b, "wall", L.roomTop);
  await scene.createEmbeddedDocuments("Wall", walls);

  const D = L.lights.directional;
  await api.directional.create({ x: D.x * g, y: D.y * g, rotation: D.rotation, altitude: D.altitude });
  const Sp = L.lights.spot;
  try { await api.spot.createSpotlight?.({ x: Sp.x * g, y: Sp.y * g, elevation: Sp.elevation, targetX: Sp.target[0] * g, targetY: Sp.target[1] * g }); }
  catch (err) { console.warn("Bounce big test: spotlight not created", err); }
  await scene.createEmbeddedDocuments("AmbientLight", L.lights.points.map(p => ({
    x: p.x * g, y: p.y * g, elevation: p.elevation,
    config: { dim: p.dim * L.grid.distance, bright: p.bright * L.grid.distance, color: "#ffb060", alpha: 0.4 },
    flags: { penumbra: { bounce: { mode: "on" } } }
  })));
  ui.notifications.info(`${L.name}: ${walls.length} walls, ${2 + L.lights.points.length} lights. Turn the directional light and move the lights about.`);
})();
