// Penumbra – Bounce check scene (0.55.0). Build it with `npx foundry-test guide test/scenes/bounce-check-macro.js`, or run
// it as GM in a world with Guided Test on. Run it again for a fresh copy. It builds one scene with five labelled stations.
// The scene carries its checks (flags["guided-test"].checks), so the guided-test panel opens whenever a GM views it.
// Switches Directional on when it is off, and asks for a reload.
(async () => {
  if (!game.user.isGM) return ui.notifications.warn("Bounce check: GM only.");
  if (!game.modules.get("guided-test")?.active) return ui.notifications.error("Bounce check: needs the Guided Test module, which foundry-test installs in test worlds. Build it with npx foundry-test guide.");
  if (!game.modules.get("penumbra")?.active) return ui.notifications.error("Bounce check: Penumbra is off in this world.");
  const api = game.modules.get("penumbra").api;
  // Directional starts only on a reload; foundry-test reloads and runs the macro again when it answers reload.
  if (!api?.directional) {
    await game.settings.set("penumbra", "directional.enabled", true);
    ui.notifications.warn("Bounce check: switched Directional on. Reload, then run this again.");
    return { reload: true };
  }
  const wallProfile = game.modules.get("wall-profile")?.api;
  if (!wallProfile) ui.notifications.warn("Bounce check: Wall Profile is off, so station 3's low wall counts as full height.");

  const name = "Penumbra – Bounce check";
  for (const s of game.scenes.filter(s => s.name === name)) await s.delete();
  const g = 100, sq = n => n * g;
  const scene = await Scene.create({
    name, width: sq(34), height: sq(20), padding: 0, backgroundColor: "#8a8478",
    grid: { size: g, distance: 5, units: "ft" },
    tokenVision: true, fog: { exploration: true },
    environment: { darknessLevel: 1, globalLight: { enabled: false } },
    // The world default (0.5) gives a lift too faint to judge.
    flags: { penumbra: { bounce: { strength: 1 } } }
  });
  // Foundry refuses a switch while a canvas loads, and with no scene in view it draws a new scene by itself.
  for (let waited = 0; !(canvas.ready && canvas.scene === scene); waited += 100) {
    if (waited > 30000) throw new Error(`${name}: the scene did not draw`);
    if (!canvas.loading && canvas.scene !== scene) await scene.view();
    await new Promise(r => setTimeout(r, 100));
  }
  await new Promise(r => setTimeout(r, 500));

  const S = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES, M = CONST.WALL_MOVEMENT_TYPES ?? S;
  const OPEN = CONST.WALL_DOOR_STATES.OPEN, CLOSED = CONST.WALL_DOOR_STATES.CLOSED;
  const bounds = top => (wallProfile ? foundry.utils.expandObject(wallProfile.wallBoundsUpdate(0, top)) : {});
  const mark = id => ({ flags: { "guided-test": { id } } });
  const ROOF = 1000;
  const walls = [];
  const wall = (x0, y0, x1, y1, extra = {}, top = ROOF) =>
    walls.push({ c: [sq(x0), sq(y0), sq(x1), sq(y1)], move: M.NORMAL, sight: S.NORMAL, light: S.NORMAL, sound: S.NORMAL, ...bounds(top), ...extra });
  const windowPane = { sight: S.NONE, light: S.NONE };
  const door = (id, ds) => ({ door: CONST.WALL_DOOR_TYPES.DOOR, ds, ...mark(id) });
  const box = (x0, y0, x1, y1) => { wall(x0, y0, x1, y0); wall(x1, y0, x1, y1); wall(x1, y1, x0, y1); wall(x0, y1, x0, y0); };
  const pillar = (x, y) => box(x, y, x + 1, y + 1);

  // Station 1: a closed room with a door in the wall that faces the light, clear of the other rooms' shadows.
  wall(18, 13, 19.5, 13); wall(19.5, 13, 20.5, 13, door("doorBox", CLOSED)); wall(20.5, 13, 22, 13);
  wall(22, 13, 22, 17); wall(22, 17, 18, 17); wall(18, 17, 18, 13);

  // Station 2: three rooms in a row. Light enters the first through a window in its north wall.
  wall(2, 5, 3, 5); wall(3, 5, 5, 5, windowPane); wall(5, 5, 14, 5);
  wall(14, 5, 14, 10); wall(14, 10, 2, 10); wall(2, 10, 2, 5);
  wall(6, 5, 6, 7); wall(6, 7, 6, 8, door("doorA", OPEN)); wall(6, 8, 6, 10);
  wall(10, 5, 10, 7); wall(10, 7, 10, 8, door("doorB", CLOSED)); wall(10, 8, 10, 10);

  // Station 3: a free-standing wall, 10 ft tall, on open ground.
  wall(17, 7, 22, 7, {}, 10);

  // Station 4: two sealed rooms, each with a lamp and a pillar.
  box(25, 4, 32, 9); pillar(29, 6);
  box(25, 10, 32, 15); pillar(29, 12);

  // Station 5: a sealed room with a tinted lamp and a pillar.
  box(2, 13, 9, 18); pillar(6, 15);

  await scene.createEmbeddedDocuments("Wall", walls);

  const sun = await api.directional.create({ scene, x: sq(16), y: sq(1), rotation: 0, altitude: 40 });
  await sun.update({ "flags.guided-test.id": "sun" });
  const lamp = (id, label, x, y, flags = {}) => ({
    name: label, x: sq(x), y: sq(y), config: { dim: 30, bright: 15, color: "#ffcf8a", alpha: 0.4 }, flags: { penumbra: flags, "guided-test": { id } }
  });
  await scene.createEmbeddedDocuments("AmbientLight", [
    lamp("lampOn", "Lamp – Bounce default", 27, 6.5),
    lamp("lampDimOff", "Lamp – Dim light off", 27, 12.5, { bounce: { dim: false } }),
    lamp("lampTint", "Lamp – Shadow tint, Bounce off", 4, 15.5, { bounce: { mode: "off" }, shadows: { tint: "#3355aa" } })
  ]);

  const DISPLAY = CONST.TOKEN_DISPLAY_MODES?.ALWAYS ?? 50;
  const HOME = { x: sq(16), y: sq(12) };
  const token = (label, x, y) => ({
    name: label, x: sq(x), y: sq(y), width: 1, height: 1, displayName: DISPLAY, texture: { src: "icons/svg/mystery-man.svg" }, sight: { enabled: false }
  });
  await scene.createEmbeddedDocuments("Token", [
    token("1 – in the closed room", 18, 16),
    token("2a – shade of the lit room", 5, 8),
    token("2b – past the open door", 7, 7),
    token("2c – behind the closed door", 11, 7),
    token("3 – in the low wall's shade", 19, 7.5),
    token("4a – behind the pillar, Dim light on", 30, 6),
    token("4b – behind the pillar, Dim light off", 30, 12),
    token("5 – behind the pillar, tinted shade", 7, 15),
    { ...token("Viewer", 16, 12), texture: { src: "icons/svg/eye.svg" }, sight: { enabled: true, range: 0 }, ...mark("viewer") }
  ]);

  const label = (text, x, y) => ({
    x: sq(x), y: sq(y), shape: { type: "r", width: sq(8), height: 60 }, strokeWidth: 0, fillType: 0,
    text, fontSize: 36, textColor: "#ffffff"
  });
  await scene.createEmbeddedDocuments("Drawing", [
    label("1 – Closed room", 18, 11.8),
    label("2 – Rooms and doors", 2, 4.2),
    label("3 – Open ground", 16, 6.2),
    label("4 – Lamps", 25, 3.2),
    label("5 – Shadow tint", 2, 12.2)
  ]);

  // What each check's button does. Every step starts from the baseline, so the order of clicks doesn't matter.
  const pan = (x, y, scale = 1) => ({ do: "pan", x: sq(x), y: sq(y), scale });
  // Bounce off for the scene's lights only: with the world's switch off, Bounce does not start after a reload.
  const bounce = on => ({ do: "scene", changes: { "flags.penumbra.bounce.directional": on ? "" : "off", "flags.penumbra.bounce.point": on ? "" : "off" } });
  const update = (type, id, changes) => ({ do: "update", type, id, changes });
  const viewer = (x, y) => ({ do: "viewer", id: "viewer", x: sq(x), y: sq(y) });
  const AT = { box: pan(20, 15), rooms: pan(8, 7.5), ground: pan(19.5, 8), lamps: pan(28.5, 9.5, 0.8), tint: pan(5.5, 15.5), all: pan(17, 10, 0.45) };
  const baseline = [
    bounce(true),
    update("Wall", "doorBox", { ds: CLOSED }),
    update("Wall", "doorA", { ds: OPEN }),
    update("Wall", "doorB", { ds: CLOSED }),
    update("AmbientLight", "sun", { rotation: 0 }),
    update("AmbientLight", "lampOn", { "flags.penumbra.bounce.mode": "default" }),
    { do: "viewer", id: "viewer", ...HOME },
    { do: "gm" }
  ];
  const step = (group, title, text, setup) => ({ group, title, text, setup });
  const B = "1 – Closed room", R = "2 – Rooms and doors", G = "3 – Open ground", P = "4 – Lamps", T = "5 – Shadow tint", W = "Whole scene";
  const steps = [
    step(B, "Door closed", "The room is black inside.", [AT.box]),
    step(B, "Door open", "Light falls through the doorway and the whole room becomes illuminated. This is the test that Bounce works.", [update("Wall", "doorBox", { ds: OPEN }), AT.box]),
    step(B, "Door open, Bounce off", "For comparison: only the doorway's patch of light shows; the rest of the room is black.", [update("Wall", "doorBox", { ds: OPEN }), bounce(false), AT.box]),
    step(R, "Bounce off", "For comparison: the first room is black outside the window's patch of light.", [bounce(false), AT.rooms]),
    step(R, "Bounce on", "The first room's shade is lifted evenly.", [AT.rooms]),
    step(R, "Open door", "A glow reaches the second room through the open door and fades with distance. The third room is black.", [AT.rooms]),
    step(R, "Both doors open", "The glow eases into the third room.", [update("Wall", "doorB", { ds: OPEN }), AT.rooms]),
    step(R, "Viewer in the first room", "Token 1a shows, standing in lifted shade.", [viewer(2, 6), AT.rooms]),
    step(G, "Low wall", "The wall's shade is lifted, lighter near its edges.", [AT.ground]),
    step(G, "Light turned 90°", "The shade and its lift follow the new direction.", [update("AmbientLight", "sun", { rotation: 90 }), AT.ground]),
    step(P, "Both lamps", "In both rooms the shade behind the pillar is lifted.", [AT.lamps]),
    step(P, "Lamp's Bounce off", "For comparison: the upper room's shade behind the pillar is black.", [update("AmbientLight", "lampOn", { "flags.penumbra.bounce.mode": "off" }), AT.lamps]),
    step(P, "Viewer, Dim light on", "Token 3a shows behind the pillar.", [viewer(30, 8), AT.lamps]),
    step(P, "Viewer, Dim light off", "Token 3b stays hidden behind the pillar; the shade still looks lifted.", [viewer(30, 14), AT.lamps]),
    step(P, "Lamp's sheet", "The Bounce section has Bounce, Dim light, Strength and Spread. Each slider changes the lift as it moves.", [AT.lamps, { do: "sheet", type: "AmbientLight", id: "lampOn" }]),
    step(T, "Tinted shade", "The shade behind the pillar is blue, with Bounce off for this lamp.", [AT.tint]),
    step(W, "Fog", "Walk Viewer through the stations: explored fog keeps what was seen, with no black lines at the edges of lifted shade.", [viewer(16, 12), AT.all]),
    step(W, "Module settings", "Under Bounce, Strength and Spread preview live.", [AT.rooms, { do: "open", what: "settings" }]),
    step(W, "Scene configuration", "Environment: the Penumbra rows show the kinds of light, Strength and Spread.", [AT.all, { do: "open", what: "sceneConfig" }])
  ];
  const settings = ["bounce.enabled", "bounce.directional", "bounce.spot", "bounce.point", "bounce.tokens", "bounce.strength", "bounce.spread", "general.quality", "general.lightBlend", "general.brightnessAt"];
  await scene.update({ "flags.guided-test.checks": {
    title: name, baseline, steps,
    report: { modules: ["penumbra", "wall-profile"], settings: settings.map(key => `penumbra.${key}`), calls: ["penumbra:status", "penumbra:bounce.diagnose"] }
  } });
  ui.notifications.info(`${name}: ${walls.length} walls, ${scene.lights.size} lights. Each check in the panel sets the scene up for itself.`);
  return { scene: scene.id, walls: walls.length };
})();
