// Penumbra – Step 6 check scene. Build it with `npx foundry-test guide test/scenes/step-6-check-macro.js`, or run it as GM
// in a world with Guided Test on; `npx foundry-test record` films it. Run it again for a fresh copy. Five stations for the
// checks that step 6 of docs/architecture.md left to make in Foundry. The scene carries its checks (flags["guided-test"].checks), so the guided-test panel
// opens whenever a GM views it. A step that switches a feature reloads the page and carries on.
// Switches Spot and Directional on when they are off, and asks for a reload. Station 2 needs Slow Doors and Wall Profile.
(async () => {
  if (!game.user.isGM) return ui.notifications.warn("Step 6 check: GM only.");
  if (!game.modules.get("guided-test")?.active) return ui.notifications.error("Step 6 check: needs the Guided Test module, which foundry-test installs in test worlds. Build it with npx foundry-test guide.");
  if (!game.modules.get("penumbra")?.active) return ui.notifications.error("Step 6 check: Penumbra is off in this world.");
  const api = game.modules.get("penumbra").api;
  // Spot and Directional start only on a reload; foundry-test reloads and runs the macro again when it answers reload.
  if (!api?.spot || !api?.directional) {
    for (const key of ["spot.enabled", "directional.enabled"]) await game.settings.set("penumbra", key, true);
    ui.notifications.warn("Step 6 check: switched Spot and Directional on. Reload, then run this again.");
    return { reload: true };
  }
  const wallProfile = game.modules.get("wall-profile")?.api;
  if (!wallProfile) ui.notifications.warn("Step 6 check: Wall Profile is off, so station 2 has no door panels to stop light.");
  if (!game.modules.get("slow-doors")?.active) ui.notifications.warn("Step 6 check: Slow Doors is off, so station 2's door has no moving panels.");

  const name = "Penumbra – Step 6 check";
  for (const s of game.scenes.filter(s => s.name === name)) await s.delete();
  const g = 100, sq = n => n * g;
  const scene = await Scene.create({
    name, width: sq(36), height: sq(22), padding: 0, backgroundColor: "#8a8478",
    grid: { size: g, distance: 5, units: "ft" },
    tokenVision: false, fog: { exploration: false },
    environment: { darknessLevel: 1, globalLight: { enabled: false } },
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
  const CLOSED = CONST.WALL_DOOR_STATES.CLOSED, OPEN = CONST.WALL_DOOR_STATES.OPEN;
  const bounds = top => (wallProfile ? foundry.utils.expandObject(wallProfile.wallBoundsUpdate(0, top)) : {});
  const mark = id => ({ flags: { "guided-test": { id } } });
  const walls = [];
  const wall = (x0, y0, x1, y1, extra = {}) =>
    walls.push(foundry.utils.mergeObject({ c: [sq(x0), sq(y0), sq(x1), sq(y1)], move: M.NORMAL, sight: S.NORMAL, light: S.NORMAL, sound: S.NORMAL, ...bounds(1000) }, extra));
  const box = (x0, y0, x1, y1) => { wall(x0, y0, x1, y0); wall(x1, y0, x1, y1); wall(x1, y1, x0, y1); wall(x0, y1, x0, y0); };
  const pillar = (x, y) => box(x, y, x + 1, y + 1);

  // Station 1: a lamp with mist beside a wall that ends in the open, and a pillar.
  wall(5, 3, 5, 7); pillar(8, 6);

  // Station 2: a room cut in two by a wall with a slow door. The lights stand north of it.
  box(13, 2, 23, 10);
  wall(13, 6, 17, 6); wall(19, 6, 23, 6);
  wall(17, 6, 19, 6, { door: CONST.WALL_DOOR_TYPES.DOOR, ds: CLOSED, animation: { type: "swing", duration: 8000 }, ...mark("door") });

  // Station 4: a spotlight over a pillar, and a pillar for the directional light.
  pillar(29, 5); pillar(29, 14);

  // Station 5: a hall of pillars with a lamp in each bay.
  box(2, 12, 22, 20);
  for (let x = 4; x < 22; x += 4) for (let y = 14; y < 20; y += 3) pillar(x - 0.5, y - 0.5);

  await scene.createEmbeddedDocuments("Wall", walls);

  const mist = { enabled: true, useDefaults: false, brightness: 1, falloff: "quadratic", distance: null, sourceBlur: 0.5, sourceGlow: 0.5, fan: 2,
    rays: { brightness: 0, density: 0.5, scale: 1, drift: 1, tint: null }, motes: { brightness: 0, density: 0.5, scale: 1, drift: 1, tint: null },
    mist: { brightness: 2, density: 0.8, scale: 1.5, drift: 1, tint: "#5fd0ff" } };
  const lamp = (id, label, x, y, flags = {}, config = {}) => ({
    name: label, x: sq(x), y: sq(y), elevation: 5, walls: true, config: { dim: 30, bright: 15, color: "#ffcf8a", alpha: 0.4, ...config }, flags: { penumbra: flags, "guided-test": { id } }
  });
  const hall = [];
  for (let x = 3; x < 22; x += 2) for (let y = 13; y < 20; y += 2) hall.push(lamp(`hall${hall.length}`, "Hall lamp", x, y, {}, { dim: 15, bright: 8 }));
  await scene.createEmbeddedDocuments("AmbientLight", [
    lamp("airLamp", "Lamp with mist", 7, 5, { volumes: mist, shadows: { bulb: 3 } }),
    { ...lamp("doorLamp", "Lamp on the floor north of the door", 16, 4), elevation: 0 },
    ...hall
  ]);

  const doorSpot = await api.spot.createSpotlight({ x: sq(20), y: sq(3), targetX: sq(18.5), targetY: sq(5.5), elevation: 20, cone: 50, color: "#9fd0ff", alpha: 0.5 });
  const flagSpot = await api.spot.createSpotlight({ x: sq(26), y: sq(5.5), targetX: sq(29), targetY: sq(5.5), elevation: 20, cone: 45, color: "#ff9fd0", alpha: 0.5 });
  const sourceOf = pair => pair.find(l => l.flags.penumbra.spot.role === "source");
  await sourceOf(doorSpot).update({ name: "Spotlight north of the door" });
  await sourceOf(flagSpot).update({ name: "Spotlight – feature check", "flags.guided-test.id": "spot", "flags.penumbra.volumes": mist });
  const sun = await api.directional.create({ scene, x: sq(27), y: sq(12), rotation: 45, altitude: 40 });
  // With Directional off it is a lamp; its own 10 ft would stop short of the lower pillar.
  await sun.update({ name: "Directional – feature check", hidden: true, "config.dim": 30, "config.bright": 15, "flags.guided-test.id": "sun", "flags.penumbra.volumes": { ...mist, enabled: false } });

  const DISPLAY = CONST.TOKEN_DISPLAY_MODES?.ALWAYS ?? 50;
  await scene.createEmbeddedDocuments("Token", [{
    name: "Torch bearer", x: sq(14), y: sq(4), width: 1, height: 1, displayName: DISPLAY, texture: { src: "icons/svg/mystery-man.svg" },
    sight: { enabled: false }, light: { dim: 25, bright: 12, color: "#ffb060", alpha: 0.4 }, ...mark("torch")
  }]);

  const label = (text, x, y) => ({
    x: sq(x), y: sq(y), shape: { type: "r", width: sq(10), height: 60 }, strokeWidth: 0, fillType: 0, text, fontSize: 36, textColor: "#ffffff"
  });
  await scene.createEmbeddedDocuments("Drawing", [
    label("1 – Mist stops at walls", 3, 1.2),
    label("2 – Light stops at a moving door", 13, 1.2),
    label("4 – Lights with their feature off", 25, 1.2),
    label("5 – Many lamps at once", 2, 11.2)
  ]);

  const pan = (x, y, scale = 1) => ({ do: "pan", x: sq(x), y: sq(y), scale });
  const update = (type, id, changes) => ({ do: "update", type, id, changes });
  const feature = (key, on) => ({ do: "setting", key: `penumbra.${key}.enabled`, value: on, reload: true });
  const AT = { air: pan(7, 5), door: pan(18, 6), features: pan(28, 11, 0.6), hall: pan(12, 16, 0.7), all: pan(18, 11, 0.45) };
  // Feature switches stay out of the baseline: each needs a reload, so a step sets the ones it is about.
  const baseline = [
    update("Wall", "door", { ds: CLOSED }),
    update("AmbientLight", "sun", { hidden: true, "flags.penumbra.volumes.enabled": false }),
    update("AmbientLight", "spot", { hidden: false }),
    update("AmbientLight", "airLamp", { "flags.penumbra.shadows.mode": "default" }),
    { do: "scene", changes: { "environment.globalLight.enabled": false, "environment.darknessLevel": 1 } },
    { do: "gm" }
  ];
  const allOn = ["softShadows", "spot", "directional"].map(key => feature(key, true));
  const LOOK = "Nothing to operate. Look, then answer below.";
  // hold: seconds a recording films the check; a door takes eight to swing.
  const step = (group, title, did, text, setup, you = LOOK) => ({ group, title, did, text, you, setup, hold: group === D ? 11 : 7 });
  const A = "1 – Mist stops at walls", D = "2 – Light stops at a moving door", G = "3 – Global light", F = "4 – Lights with their feature off", H = "5 – Many lamps at once";
  const WATCH = "Watch the door for its eight seconds. Run again closes the door, waits for it, and opens it again. You can also click the door icon in the doorway.";
  const openDoor = update("Wall", "door", { ds: OPEN });
  // The spotlight stands beside the upper pillar; its wedge of shadow reads as the directional light's.
  const hideSpot = update("AmbientLight", "spot", { hidden: true });
  const steps = [
    step(A, "Blue mist round a lamp",
      "Moved the view to the lamp left of the pillar. Nothing was switched. The lamp's light is warm yellow; its mist is a drifting pale-blue haze, tinted blue so you can tell it from the light.",
      "The shadows of the wall and the pillar have wide blurred edges that fan out with distance: that blur is Soft Shadows drawing a large bulb. Blue haze drifts in the lit ground round the lamp and thins out across each blurred edge, as the light does. The fully dark ground behind the wall and the pillar holds no blue haze. If you see no blue haze anywhere, blue haze deep inside a shadow, or haze that ends at a sharp line inside a blurred edge, answer Looks different.",
      [...allOn, AT.air]),
    step(A, "The same lamp, shadows made hard",
      "Switched Soft Shadows off for this one lamp.",
      "The blur is gone: each shadow now has one crisp edge. The blue haze stops at that same edge, with none in the dark behind the wall and the pillar.",
      [...allOn, update("AmbientLight", "airLamp", { "flags.penumbra.shadows.mode": "off" }), AT.air]),
    step(A, "Blue mist under a directional light",
      "Hid the pink spotlight, showed the directional light and gave it the same blue mist. Moved the view to the two pillars on the right.",
      "Both pillars throw a parallel shadow down to the left, each with a blurred edge. Blue haze drifts over the lit ground and thins out across each blurred edge. Deep inside each shadow there is no blue haze.",
      [...allOn, hideSpot, update("AmbientLight", "sun", { hidden: false, "flags.penumbra.volumes.enabled": true }), AT.features]),
    step(D, "Door closed",
      "Closed the door in the middle wall. If it was open, it takes eight seconds to shut.",
      "Once the door is shut, the south half of the room is dark: no light from the lamp, the blue spotlight or the torch bearer crosses the middle wall.",
      [...allOn, AT.door], "Wait until the door stands still, then look."),
    step(D, "Door open and at rest",
      "Opened the door. It takes eight seconds to swing open, then stands still.",
      "Once the door stands open, light from all three lights falls through the doorway into the south half. The open panel throws its own shadow.",
      [...allOn, openDoor, AT.door], "Wait until the door stands still, then look."),
    step(D, "Door swinging",
      "Closed the door, waited for it, then opened it. It takes eight seconds to swing.",
      "While the door swings, the light falling through the doorway is cut off at the moving panel: the ground behind the panel is dark, and that shadow sweeps round with the panel. Nothing snaps or flashes when the door starts or stops.",
      [...allOn, openDoor, AT.door], WATCH),
    step(D, "Soft Shadows feature switched off, door closed",
      "Switched the Soft Shadows feature off for the whole world and reloaded the page. The door is closed.",
      "Every shadow in the scene has a crisp edge. The south half of the room is dark.",
      [feature("softShadows", false), AT.door], "Wait until the door stands still, then look."),
    step(D, "Door swinging, feature off",
      "Opened the door, with the Soft Shadows feature still off.",
      "As in the check before last: the ground behind the moving panel is dark and that shadow sweeps round with it. Before step 6 the three lights shone through the moving panel.",
      [feature("softShadows", false), openDoor, AT.door], WATCH),
    step(G, "Global light",
      "Switched every feature back on (the page reloads if one was off), then switched the scene's global light on.",
      "The whole scene is evenly lit and stays so. No red penumbra lines appear in the console (F12).",
      [...allOn, { do: "scene", changes: { "environment.globalLight.enabled": true, "environment.darknessLevel": 0 } }, AT.all]),
    step(F, "Spotlight as a spotlight",
      "Moved the view to the pink spotlight. Spot is on.",
      "A pink beam points east over the pillar, with blue haze in the beam and a shadow behind the pillar.",
      [...allOn, AT.features]),
    step(F, "Spotlight with Spot switched off",
      "Switched the Spot feature off for the whole world and reloaded the page.",
      "The same light is now an ordinary lamp: a round pool of light, a soft shadow behind the pillar, and blue haze in a circle round it. Its target, three squares east, is dark.",
      [feature("spot", false), AT.features]),
    step(F, "Directional light as a directional light",
      "Switched Spot back on and reloaded, hid the pink spotlight, then showed the hidden directional light.",
      "Both pillars throw a shadow of even width running diagonally down to the left, the two shadows parallel. The room walls' shadows run at the same angle.",
      [...allOn, hideSpot, update("AmbientLight", "sun", { hidden: false }), AT.features]),
    step(F, "Directional light with Directional switched off",
      "Switched the Directional feature off for the whole world and reloaded the page. The pink spotlight stays hidden; the directional light is still shown.",
      "The parallel shadows are gone. The light is an ordinary round lamp at its own position, up and left of the lower pillar. That pillar throws a soft shadow down and to the right, away from the lamp.",
      [feature("directional", false), hideSpot, update("AmbientLight", "sun", { hidden: false }), AT.features]),
    {
      ...step(H, "Forty lamps",
        "Switched every feature back on and moved the view to the hall.",
        "The view moves smoothly while you drag it about the hall. The counts show how often each lamp's shadow mask was redrawn and how long it took.",
        [...allOn, AT.hall], "Press Start counting, drag the view about for ten seconds, then press Read the counts. The panel keeps the counts in its report."),
      run: [
        { label: "Start counting", js: 'game.modules.get("penumbra").api.softShadows.perf(true);\nreturn "Counting from now.";' },
        { label: "Read the counts", js: 'return game.modules.get("penumbra").api.softShadows.perf();' },
      ],
    },
    step(H, "Scene at rest",
      "Put everything back: all features on, door closed, directional light hidden.",
      "The scene looks as it did when you started.",
      [...allOn, AT.all])
  ];
  const settings = ["softShadows.enabled", "spot.enabled", "directional.enabled", "volumes.enabled", "bounce.enabled", "general.quality"];
  await scene.update({ "flags.guided-test.checks": {
    title: name, baseline, steps,
    report: { modules: ["penumbra", "wall-profile", "slow-doors"], settings: settings.map(key => `penumbra.${key}`), calls: ["penumbra:status", "penumbra:softShadows.diagnose"] }
  } });
  ui.notifications.info(`${name}: ${walls.length} walls, ${scene.lights.size} lights. Each check in the panel sets the scene up for itself.`);
  return { scene: scene.id, walls: walls.length, lights: scene.lights.size };
})();
