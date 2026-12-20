// Penumbra – Bounce check scene (0.55.0). Paste into a Script macro and run it as GM. Run it again for a fresh copy.
// It builds one scene with four labelled stations. The scene carries its checklist (flags.penumbra.checks), so
// Penumbra opens the checks panel whenever the GM views it. Needs Directional on.
(async () => {
  if (!game.user.isGM) return ui.notifications.warn("Bounce check: GM only.");
  const api = game.modules.get("penumbra")?.api;
  if (!api?.directional) return ui.notifications.error("Bounce check: Penumbra's Directional lights are off (module settings).");
  const wallProfile = game.modules.get("wall-profile")?.api;
  if (!wallProfile) ui.notifications.warn("Bounce check: Wall Profile is off, so station 2's low wall counts as full height.");

  const name = "Penumbra – Bounce check";
  for (const s of game.scenes.filter(s => s.name === name)) await s.delete();
  const g = 100, sq = n => n * g;
  const scene = await Scene.create({
    name, width: sq(34), height: sq(20), padding: 0, backgroundColor: "#8a8478",
    grid: { size: g, distance: 5, units: "ft" },
    tokenVision: true, fog: { exploration: true },
    environment: { darknessLevel: 1, globalLight: { enabled: false } }
  });
  await scene.view();
  await new Promise(r => setTimeout(r, 500));

  const S = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES, M = CONST.WALL_MOVEMENT_TYPES ?? S;
  const bounds = top => (wallProfile ? foundry.utils.expandObject(wallProfile.wallBoundsUpdate(0, top)) : {});
  const ROOF = 1000;
  const walls = [];
  const wall = (x0, y0, x1, y1, kind = "wall", top = ROOF) => {
    const w = { c: [sq(x0), sq(y0), sq(x1), sq(y1)], move: M.NORMAL, sight: S.NORMAL, light: S.NORMAL, sound: S.NORMAL, ...bounds(top) };
    if (kind === "window") Object.assign(w, { sight: S.NONE, light: S.NONE });
    if (kind === "open" || kind === "closed") Object.assign(w, { door: CONST.WALL_DOOR_TYPES.DOOR, ds: CONST.WALL_DOOR_STATES[kind === "open" ? "OPEN" : "CLOSED"] });
    walls.push(w);
  };
  const box = (x0, y0, x1, y1) => { wall(x0, y0, x1, y0); wall(x1, y0, x1, y1); wall(x1, y1, x0, y1); wall(x0, y1, x0, y0); };
  const pillar = (x, y) => box(x, y, x + 1, y + 1);

  // Station 1: three rooms in a row. Light enters the first through a window in its north wall.
  wall(2, 5, 3, 5); wall(3, 5, 5, 5, "window"); wall(5, 5, 14, 5);
  wall(14, 5, 14, 10); wall(14, 10, 2, 10); wall(2, 10, 2, 5);
  wall(6, 5, 6, 7); wall(6, 7, 6, 8, "open"); wall(6, 8, 6, 10);
  wall(10, 5, 10, 7); wall(10, 7, 10, 8, "closed"); wall(10, 8, 10, 10);

  // Station 2: a free-standing wall, 10 ft tall, on open ground.
  wall(17, 7, 22, 7, "wall", 10);

  // Station 3: two sealed rooms, each with a lamp and a pillar.
  box(25, 4, 32, 9); pillar(29, 6);
  box(25, 10, 32, 15); pillar(29, 12);

  // Station 4: a sealed room with a tinted lamp and a pillar.
  box(2, 13, 9, 18); pillar(6, 15);

  await scene.createEmbeddedDocuments("Wall", walls);

  const sun = await api.directional.create({ scene, x: sq(16), y: sq(1), rotation: 0, altitude: 40 });
  const lamp = (x, y, flags = {}) => ({ x: sq(x), y: sq(y), config: { dim: 30, bright: 15, color: "#ffcf8a", alpha: 0.4 }, flags: { penumbra: flags } });
  await scene.createEmbeddedDocuments("AmbientLight", [
    { ...lamp(27, 6.5), name: "Lamp – Bounce default" },
    { ...lamp(27, 12.5, { bounce: { dim: false } }), name: "Lamp – Dim light off" },
    { ...lamp(4, 15.5, { bounce: { mode: "off" }, shadows: { tint: "#3355aa" } }), name: "Lamp – Shadow tint, Bounce off" }
  ]);

  const DISPLAY = CONST.TOKEN_DISPLAY_MODES?.ALWAYS ?? 50;
  const token = (label, x, y, sight = false) => ({
    name: label, x: sq(x), y: sq(y), width: 1, height: 1, displayName: DISPLAY,
    texture: { src: sight ? "icons/svg/eye.svg" : "icons/svg/mystery-man.svg" }, sight: { enabled: sight, range: 0 }
  });
  await scene.createEmbeddedDocuments("Token", [
    token("1a – shade of the lit room", 3, 8),
    token("1b – past the open door", 7, 7),
    token("1c – behind the closed door", 11, 7),
    token("2 – in the low wall's shade", 19, 7.5),
    token("3a – behind the pillar, Dim light on", 30, 6),
    token("3b – behind the pillar, Dim light off", 30, 12),
    token("4 – behind the pillar, tinted shade", 7, 15),
    token("Viewer", 16, 12, true)
  ]);

  const label = (text, x, y) => ({
    x: sq(x), y: sq(y), shape: { type: "r", width: sq(8), height: 60 }, strokeWidth: 0, fillType: 0,
    text, fontSize: 36, textColor: "#ffffff"
  });
  await scene.createEmbeddedDocuments("Drawing", [
    label("1 – Rooms and doors", 2, 4.2),
    label("2 – Open ground", 16, 6.2),
    label("3 – Lamps", 25, 3.2),
    label("4 – Shadow tint", 2, 12.2)
  ]);

  const checks = [
    ["1 – Rooms and doors", [
      "The first room's shade is lifted evenly from the window's patch of light.",
      "A glow reaches the second room through the open door and fades with distance.",
      "The third room, behind the closed door, is black. Open that door: the glow eases in.",
      "With Viewer inside the first room, token 1a shows."
    ]],
    ["2 – Open ground", [
      "The wall's shade is lifted, lighter near its edges.",
      "Rotate the directional light: the shade and its lift follow."
    ]],
    ["3 – Lamps", [
      "Both rooms: the shade behind the pillar is lifted.",
      "With Viewer in the upper room, token 3a shows. In the lower room (Dim light off), token 3b stays hidden.",
      "Open the upper lamp's sheet: the Bounce section has Bounce, Dim light, Strength and Spread. Each slider changes the lift as it moves."
    ]],
    ["4 – Shadow tint", [
      "The shade behind the pillar is blue, with Bounce off for this lamp."
    ]],
    ["Whole scene", [
      "Walk Viewer through the stations: explored fog keeps what was seen, with no black lines at the edges of lifted shade.",
      "Module settings, Bounce: Strength and Spread preview live. Switch Bounce off and on: the lift goes and returns without a reload.",
      "Scene configuration, Environment: the Penumbra rows show the kinds of light, Strength and Spread."
    ]]
  ];
  await scene.update({ "flags.penumbra.checks": {
    title: name, diagnose: "bounce",
    settings: ["bounce.enabled", "bounce.directional", "bounce.spot", "bounce.point", "bounce.tokens", "bounce.strength", "bounce.spread", "general.quality", "general.lightBlend", "general.brightnessAt"],
    groups: checks.map(([title, items]) => ({ title, items }))
  } });
  ui.notifications.info(`${name}: ${walls.length} walls, ${scene.lights.size} lights. The checklist is in the panel.`);
  return { scene: scene.id, sun: sun?.id ?? null, walls: walls.length };
})();
