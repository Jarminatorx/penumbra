// Penumbra – Roofs guided test: what a Define Surface region does to a directional light, a lamp and a spotlight. Build it with
// `npx foundry-test guide test/scenes/roofs-check-macro.js`, or run it as GM in a world with Guided Test on.
(async () => {
  const test = "Penumbra – Roofs";
  if (!game.user.isGM) return ui.notifications.warn(`${test}: GM only.`);
  const guided = game.modules.get("guided-test");
  if (!guided?.active) return ui.notifications.error(`${test}: needs the Guided Test module, which foundry-test installs in test worlds. Build it with npx foundry-test guide.`);
  if (!game.modules.get("penumbra")?.active) return ui.notifications.error(`${test}: Penumbra is off in this world.`);
  const api = game.modules.get("penumbra").api;
  // These start only on a reload; foundry-test reloads and runs the macro again when it answers reload.
  if (!api?.softShadows || !api?.directional || !api?.spot) {
    for (const key of ["softShadows.enabled", "directional.enabled", "spot.enabled"]) await game.settings.set("penumbra", key, true);
    ui.notifications.warn(`${test}: switched Soft Shadows, Directional and Spotlights on. Reload, then run this again.`);
    return { reload: true };
  }
  const wallProfile = game.modules.get("wall-profile").api;

  const g = 100, sq = n => n * g;
  const S = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES, M = CONST.WALL_MOVEMENT_TYPES ?? S;
  const mark = id => ({ flags: { "guided-test": { id } } });
  const heights = top => foundry.utils.expandObject(wallProfile.wallBoundsUpdate(0, top));
  const ROOF = 10, TALL = 1000;
  const wall = (id, x0, y0, x1, y1) => foundry.utils.mergeObject(
    { c: [sq(x0), sq(y0), sq(x1), sq(y1)], move: M.NORMAL, sight: S.NORMAL, light: S.NORMAL, sound: S.NORMAL, ...heights(ROOF) }, mark(id));
  // A low wall inside: the viewer sees over it, and it still casts a shadow.
  const innerWall = { ...wall("inner", 5.6, 6.2, 6.6, 6.2), sight: S.NONE };
  const rect = (x0, y0, x1, y1, hole = false) => ({ type: "rectangle", x: sq(x0), y: sq(y0), width: sq(x1 - x0), height: sq(y1 - y0), rotation: 0, hole });
  const region = (id, name, color, elevation, shapes, more = {}, sight = false) => ({
    name, color, shapes, elevation: { bottom: elevation, top: elevation + 1 }, ...more, ...mark(id),
    behaviors: [{ name: "Define Surface", type: "defineSurface", system: { placement: "bottom", light: true, move: false, sight, sound: false } }]
  });
  const TOKEN_TINT = "#ff6a3d";
  const token = (name, x, y, more = {}) => ({
    name, x: sq(x), y: sq(y), width: 1, height: 1, displayName: CONST.TOKEN_DISPLAY_MODES.ALWAYS, texture: { src: "icons/svg/mystery-man.svg", tint: TOKEN_TINT }, sight: { enabled: false }, ...more
  });
  const viewer = { ...token("Player POV", 9.5, 7.5), texture: { src: "icons/svg/eye.svg", tint: TOKEN_TINT }, sight: { enabled: true, range: 0 }, ...mark("viewer") };

  const update = (type, id, changes) => ({ do: "update", type, id, changes });
  const light = (rotation, altitude = 45) => update("AmbientLight", "sun", { rotation, "flags.penumbra.directional.altitude": altitude });
  const only = id => ["sun", "lamp", "spot"].map(light => update("AmbientLight", light, { hidden: light !== id }));
  // Over the roof just north of the house, or inside it under the hole.
  const LAMP_UP = { x: sq(6.5), y: sq(2.5), elevation: 25 }, LAMP_DOWN = { x: sq(6.5), y: sq(4.5), elevation: 5 };
  const lamp = place => update("AmbientLight", "lamp", place);
  const roof = (id, on) => update("Region", id, { hidden: !on });
  const SIDES = ["north", "east", "south", "west"];
  const sides = top => SIDES.map(id => update("Wall", id, heights(top)));
  // Full-height walls keep the light outside from bouncing in.
  const bounce = on => ({ do: "scene", changes: { "flags.penumbra.bounce": Object.fromEntries(["directional", "point", "spot"].map(type => [type, on ? "on" : "off"])) } });
  const pan = { do: "pan", x: sq(5.2), y: sq(6), scale: 0.85 };
  const flip = (label, actions, backLabel, backActions) => [{ label, actions, back: { label: backLabel, actions: backActions } }];
  const compare = label => `Look, then press ${label} to compare.`;
  const VIEW = "You look through the Player POV token, which stands inside and has no darkvision.";

  const roofScene = {
    key: "collapsed-roof", title: "Collapsed roof",
    data: {
      width: sq(14), height: sq(12), padding: 0, grid: { size: g, distance: 5, units: "ft" },
      tokenVision: true, fog: { mode: CONST.FOG_EXPLORATION_MODES.DISABLED }, environment: { darknessLevel: 1, globalLight: { enabled: false } },
      levels: [{ _id: "defaultLevel0000", name: "Level", elevation: { bottom: 0, top: 20 }, background: { color: "#ffffff" } }],
      // Bounce lifts the dark the other checks look at, so it has checks of its own.
      flags: { penumbra: { bounce: { directional: "off", point: "off", spot: "off" } } }
    },
    make: async scene => {
      await scene.createEmbeddedDocuments("Wall", [wall("north", 3, 3, 11, 3), wall("east", 11, 3, 11, 10), wall("south", 11, 10, 3, 10), wall("west", 3, 10, 3, 3), innerWall]);
      await scene.createEmbeddedDocuments("Region", [
        region("roof", "Roof, 10 ft up, with a hole", "#4da3ff", ROOF, [rect(3, 3, 11, 10), rect(5, 3.4, 8, 5.6, true)]),
        region("canopy", "Canopy, 15 ft up", "#ffb84d", 15, [rect(7, 2.6, 8.2, 3.6)], { hidden: true }),
        region("solidRoof", "The same roof, and it stops sight too", "#8f6bff", ROOF, [rect(3, 3, 11, 10), rect(5, 3.4, 8, 5.6, true)], { hidden: true }, true),
        region("lid", "Covers the hole, 10 ft up", "#ff6a8b", ROOF, [rect(5, 3.4, 8, 5.6)], { hidden: true })
      ]);
      await scene.createEmbeddedDocuments("Token", [token("A", 6.7, 6.5), token("B", 3.3, 8), token("C", 3.3, 5.5, { elevation: ROOF }), viewer]);
      const sun = await api.directional.create({ scene, x: sq(1), y: sq(1), rotation: 0, altitude: 45, epoch: 0 });
      await sun.update({ "flags.guided-test.id": "sun", "config.color": "#cfe0ff", "config.alpha": 0.6, "config.luminosity": 0.5 });
      await scene.createEmbeddedDocuments("AmbientLight", [{ name: "Lamp", ...LAMP_UP, hidden: true, config: { dim: 70, bright: 35, color: "#ffcf8a", alpha: 0.4 }, ...mark("lamp") }]);
      const pair = await api.spot.createSpotlight({ x: LAMP_UP.x, y: LAMP_UP.y, elevation: 25, targetX: sq(6.5), targetY: sq(6), cone: 50, color: "#ff9fd0", alpha: 0.5 });
      await pair.find(l => l.flags.penumbra.spot.role === "source").update({ hidden: true, "flags.guided-test.id": "spot" });
    },
    baseline: [
      { do: "setting", key: "penumbra.softShadows.enabled", value: true, reload: true },
      { do: "setting", key: "penumbra.spot.enabled", value: true, reload: true },
      ...sides(ROOF), light(0), ...only("sun"), lamp(LAMP_UP), roof("roof", true), roof("canopy", false), roof("solidRoof", false), roof("lid", false), bounce(false), { do: "viewer", id: "viewer", x: sq(9.5), y: sq(7.5) }
    ],
    steps: [
      {
        title: "Moonlight falls through the hole", did: `Opened a scene with a house in moonlight. Its roof is a region 10 ft up with a hole in it. ${VIEW}`, you: compare("Take the roof away"),
        look: "The floor inside the house.", pass: "One patch is lit, about 3 squares wide with a slightly soft edge, and the rest of the floor is black.", fail: "The whole floor is lit, no patch shows, or the patch has no clear edge.",
        setup: [pan], press: flip("Take the roof away", [roof("roof", false)], "Put the roof back", [roof("roof", true)])
      },
      {
        title: "A wall inside keeps its shadow", did: "Left the roof as it was. A short wall stands inside the house, in the left half of the patch.", you: "Look.",
        look: "The patch, below that short wall.", pass: "A dark strip runs down from the wall to the patch's lower edge.", fail: "The patch is lit on both sides of the wall.",
        setup: [pan]
      },
      {
        title: "Tokens: lit in the patch, hidden in the dark", did: "Left the roof as it was. Token A stands in the patch, token B in the dark at the lower left, and token C above it on the left, on top of the roof, 10 ft up.", you: compare("Take the roof away"),
        look: "The three tokens.", pass: "A and C show with their names, and can be targeted. C may look dark, because the floor under it is. B does not show until the roof is away.", fail: "B shows under the roof, or A or C is missing, has no name or can't be targeted.",
        setup: [pan], press: flip("Take the roof away", [roof("roof", false)], "Put the roof back", [roof("roof", true)])
      },
      {
        title: "A roof that stops sight hides the token on it", did: "Swapped the roof for one that stops sight as well as light. Token C still stands on it.", you: compare("Let sight through"),
        look: "The dark on the left, where token C was.", pass: "C is gone, with no trace of its shape. It shows again, dark, when the roof lets sight through.", fail: "A dim shape of C shows in the dark.",
        setup: [roof("roof", false), roof("solidRoof", true), pan], press: flip("Let sight through", [roof("solidRoof", false), roof("roof", true)], "Stop sight again", [roof("roof", false), roof("solidRoof", true)])
      },
      {
        title: "A second roof adds its own shadow", did: "Left the roof as it was. A small canopy, 15 ft up, is hidden.", you: compare("Show the canopy"),
        look: "The patch's right side.", pass: "The canopy darkens part of it, and the rest of the patch stays lit.", fail: "Nothing changes, or the whole patch goes dark.",
        setup: [pan], press: flip("Show the canopy", [roof("canopy", true)], "Hide the canopy", [roof("canopy", false)])
      },
      {
        title: "The patch moves with the light", did: "Left the roof as it was.", you: "Press Turn the moon by 30°.",
        look: "The patch of moonlight.", pass: "It moves to one side in one piece, nothing stays lit where it was, and no faint line crosses the dark floor or Player POV.", fail: "It stays where it was, leaves a lit piece behind, or a faint line shows round the house's shadow.",
        setup: [pan], press: flip("Turn the moon by 30°", [light(30)], "Turn the moon back", [light(0)])
      },
      {
        title: "No faint line under a low moon", did: "Lowered the moon from 45° to 25° and turned it by 30°, so the shadows are longer.", you: "Look.",
        look: "The dark floor inside the house, and Player POV.", pass: "The dark is even, with no faint line where the shadow of the walls meets that of the roof.", fail: "A thin line of light crosses the dark floor or Player POV.",
        setup: [light(30, 25), pan]
      },
      {
        title: "It works with walls of full height", did: "Gave the house's outer walls full height, so without a hole no light could enter.", you: compare("Take the roof away"),
        look: "The patch of moonlight.", pass: "It looks as it did with 10 ft walls. With the roof away the whole floor is black, because such walls have no end.", fail: "There is no patch while the roof is there.",
        setup: [...sides(TALL), pan], press: flip("Take the roof away", [roof("roof", false)], "Put the roof back", [roof("roof", true)])
      },
      {
        title: "A lamp over the roof", did: "Switched the moon off and a lamp on. It hangs just north of the house, 25 ft up, well over the roof.", you: compare("Take the roof away"),
        look: "The floor inside the house, and the three tokens.", pass: "One patch is lit, larger than the hole, and the rest of the floor inside is black. The short wall's shadow keeps its shape down to the patch's edge. A and C show, and B does not until the roof is away.", fail: "The whole floor is lit, no patch shows, or B shows under the roof.",
        setup: [...only("lamp"), pan], press: flip("Take the roof away", [roof("roof", false)], "Put the roof back", [roof("roof", true)])
      },
      {
        title: "A lamp under the roof", did: "Moved the lamp into the house, 5 ft up, under the hole.", you: compare("Take the roof away"),
        look: "The floor inside the house, and token C on the roof.", pass: "The floor is lit as in any room, and A and B show. C does not show until the roof is away.", fail: "The roof darkens the floor, or C shows on top of the roof.",
        setup: [...only("lamp"), lamp(LAMP_DOWN), pan], press: flip("Take the roof away", [roof("roof", false)], "Put the roof back", [roof("roof", true)])
      },
      {
        title: "A spotlight over the roof", did: "Switched the lamp off and a pink spotlight on. It hangs where the lamp did and points down through the hole.", you: compare("Take the roof away"),
        look: "The floor inside the house.", pass: "The spotlight's round pool shows only where the hole lets it in, with straight sides. With the roof away the whole pool shows, with no trace of the roof's shadow.", fail: "The whole pool shows with the roof there, or none of it does.",
        setup: [...only("spot"), pan], press: flip("Take the roof away", [roof("roof", false)], "Put the roof back", [roof("roof", true)])
      },
      {
        title: "Moonlight in a patch bounces round the room", did: "Switched the moon back on, and Bounce with it, and gave the outer walls full height.", you: compare("Cover the hole"),
        look: "The dark floor round the patch of moonlight.", pass: "It is lifted faintly, most of all near the patch. With the hole covered, the whole floor is black.", fail: "The floor is black beside the patch, or any glow stays once the hole is covered.",
        setup: [...sides(TALL), bounce(true), pan], press: flip("Cover the hole", [roof("lid", true)], "Open the hole", [roof("lid", false)])
      },
      {
        title: "Lamplight through the hole bounces too", did: "Switched the moon off and the lamp over the roof on, with Bounce on and the outer walls at full height.", you: compare("Cover the hole"),
        look: "The dark floor round the patch of lamplight.", pass: "It is lifted faintly, most of all near the patch. With the hole covered, the whole floor is black.", fail: "The floor is black beside the patch, or any glow stays once the hole is covered.",
        setup: [...only("lamp"), ...sides(TALL), bounce(true), pan], press: flip("Cover the hole", [roof("lid", true)], "Open the hole", [roof("lid", false)])
      }
    ]
  };

  return guided.api.build({
    test, scenes: [roofScene],
    report: { modules: ["penumbra", "wall-profile"], settings: ["general.quality", "general.lightBlend", "general.brightnessAt", "bounce.enabled"].map(key => `penumbra.${key}`), calls: ["penumbra:status"] }
  });
})();
