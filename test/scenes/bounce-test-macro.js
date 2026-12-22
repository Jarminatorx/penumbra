// Penumbra – Bounce test scene. Paste into a Script macro and run it as GM.
// Builds the scene from modules/penumbra/test/scenes/bounce-test.json (the
// same layout Penumbra's headless tests use): floor image, walls, windows, an
// open door, and one directional light (the directional light, from the south).
// Needs Penumbra with Directional on. Run it again for a fresh copy.
(async () => {
  const base = "modules/penumbra/test/scenes/";
  const api = game.modules.get("penumbra")?.api;
  if (!game.user.isGM) return ui.notifications.warn("Bounce test: GM only.");
  if (!api?.directional) return ui.notifications.error("Bounce test: Penumbra's Directional lights are off (module settings).");
  const L = await (await fetch(base + "bounce-test.json")).json();
  const g = L.grid.size, [cols, rows] = L.squares;

  const scene = await Scene.create({
    name: L.name, width: cols * g, height: rows * g, padding: 0,
    grid: { size: g, distance: L.grid.distance, units: L.grid.units },
    background: { src: base + "bounce-test.webp" },
    environment: { darknessLevel: L.darkness },
    tokenVision: false
  });
  await scene.view();

  // Walls: each room's outline, with its windows (light and sight pass, movement doesn't)
  // and doors cut out of the solid sides.
  const S = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES, M = CONST.WALL_MOVEMENT_TYPES ?? S;
  const px = ([x, y]) => [x * g, y * g];
  const onSide = (a, b, [p, q]) => {
    const cross = (u, v, w) => (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]);
    if (Math.abs(cross(a, b, p)) > 1e-6 || Math.abs(cross(a, b, q)) > 1e-6) return null;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const t = r => ((r[0] - a[0]) * (b[0] - a[0]) + (r[1] - a[1]) * (b[1] - a[1])) / (len * len);
    const t0 = Math.min(t(p), t(q)), t1 = Math.max(t(p), t(q));
    return t1 > 1e-6 && t0 < 1 - 1e-6 ? [Math.max(0, t0), Math.min(1, t1)] : null;
  };
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const wallProfile = game.modules.get("wall-profile")?.api;
  const wallBounds = (bottom, top) => (wallProfile ? foundry.utils.expandObject(wallProfile.wallBoundsUpdate(bottom, top)) : {});
  const walls = [];
  const add = (a, b, top, kind = "wall") => {
    const w = { c: [...px(a), ...px(b)], move: M.NORMAL, sight: S.NORMAL, light: S.NORMAL, sound: S.NORMAL,
      ...wallBounds(0, top) };
    if (kind === "window") Object.assign(w, { sight: S.NONE, light: S.NONE });
    if (kind === "open" || kind === "closed") Object.assign(w, { door: CONST.WALL_DOOR_TYPES.DOOR, ds: kind === "open" ? CONST.WALL_DOOR_STATES.OPEN : CONST.WALL_DOOR_STATES.CLOSED });
    walls.push(w);
  };
  for (const r of L.rooms) {
    const top = r.court ? L.courtTop : L.roomTop;
    const openings = [...(r.windows ?? []).map(w => [w[0], w[1], "window"]), ...(r.doors ?? []).map(d => [d[0], d[1], d[2] ?? "closed"])];
    const pts = r.outline;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const cuts = openings.map(o => ({ span: onSide(a, b, [o[0], o[1]]), kind: o[2] })).filter(c => c.span).sort((x, y) => x.span[0] - y.span[0]);
      let t = 0;
      for (const c of cuts) {
        if (c.span[0] > t) add(lerp(a, b, t), lerp(a, b, c.span[0]), top);
        add(lerp(a, b, c.span[0]), lerp(a, b, c.span[1]), top, c.kind);
        t = c.span[1];
      }
      if (t < 1) add(lerp(a, b, t), b, top);
    }
    for (const [a, b] of r.corridor?.walls ?? []) add(a, b, top);
  }
  await scene.createEmbeddedDocuments("Wall", walls);

  // The directional light: a directional light from the south (travelling north), 35° up.
  await api.directional.create({ x: L.directional.x * g, y: L.directional.y * g, rotation: L.directional.rotation, altitude: L.directional.altitude });
  ui.notifications.info(`${L.name}: ${walls.length} walls, one light. Room walls are roofed (1000 ft), the courtyard's are 10 ft.`);
})();
