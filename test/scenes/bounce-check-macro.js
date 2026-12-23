// Penumbra – Bounce guided test, one scene for each subject. Build it with
// `npx foundry-test guide test/scenes/bounce-check-macro.js` (`--only <key>` builds one scene again), or run it as GM in a
// world with Guided Test on.
(async () => {
  const test = "Penumbra – Bounce";
  if (!game.user.isGM) return ui.notifications.warn(`${test}: GM only.`);
  const guided = game.modules.get("guided-test");
  if (!guided?.active) return ui.notifications.error(`${test}: needs the Guided Test module, which foundry-test installs in test worlds. Build it with npx foundry-test guide.`);
  if (!game.modules.get("penumbra")?.active) return ui.notifications.error(`${test}: Penumbra is off in this world.`);
  const api = game.modules.get("penumbra").api;
  // These start only on a reload; foundry-test reloads and runs the macro again when it answers reload.
  if (!api?.softShadows || !api?.directional) {
    for (const key of ["softShadows.enabled", "directional.enabled"]) await game.settings.set("penumbra", key, true);
    ui.notifications.warn(`${test}: switched Soft Shadows and Directional on. Reload, then run this again.`);
    return { reload: true };
  }
  const wallProfile = game.modules.get("wall-profile")?.api;
  if (!wallProfile) ui.notifications.warn(`${test}: Wall Profile is off, so the low wall counts as full height.`);

  const g = 100, sq = n => n * g;
  const S = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES, M = CONST.WALL_MOVEMENT_TYPES ?? S;
  const OPEN = CONST.WALL_DOOR_STATES.OPEN, CLOSED = CONST.WALL_DOOR_STATES.CLOSED;
  const bounds = top => (wallProfile ? foundry.utils.expandObject(wallProfile.wallBoundsUpdate(0, top)) : {});
  const mark = id => ({ flags: { "guided-test": { id } } });
  const wall = (x0, y0, x1, y1, extra = {}, top = 1000) => foundry.utils.mergeObject(
    { c: [sq(x0), sq(y0), sq(x1), sq(y1)], move: M.NORMAL, sight: S.NORMAL, light: S.NORMAL, sound: S.NORMAL, ...bounds(top) }, extra);
  const windowPane = { sight: S.NONE, light: S.NONE };
  const door = (id, ds) => ({ door: CONST.WALL_DOOR_TYPES.DOOR, ds, ...mark(id) });
  const box = (x0, y0, x1, y1) => [wall(x0, y0, x1, y0), wall(x1, y0, x1, y1), wall(x1, y1, x0, y1), wall(x0, y1, x0, y0)];
  const pillar = (x, y) => box(x, y, x + 1, y + 1);
  const lamp = (id, name, x, y, flags = {}) => ({
    name, x: sq(x), y: sq(y), config: { dim: 30, bright: 15, color: "#ffcf8a", alpha: 0.4 }, flags: { penumbra: flags, "guided-test": { id } }
  });
  // The icons are white, and so is the floor of the daylight scenes.
  const TOKEN_TINT = "#ff6a3d";
  const token = (name, x, y) => ({
    name, x: sq(x), y: sq(y), width: 1, height: 1, displayName: CONST.TOKEN_DISPLAY_MODES.ALWAYS, texture: { src: "icons/svg/mystery-man.svg", tint: TOKEN_TINT }, sight: { enabled: false }
  });
  const viewer = (x, y) => ({ ...token("Player POV", x, y), texture: { src: "icons/svg/eye.svg", tint: TOKEN_TINT }, sight: { enabled: true, range: 0 }, ...mark("viewer") });
  const label = (text, x, y) => ({ x: sq(x), y: sq(y), shape: { type: "r", width: sq(3), height: 40 }, strokeWidth: 0, strokeColor: "#ffffff", fillColor: "#ffffff", fillType: 0, text, fontSize: 26, textColor: "#ffffff", interface: true });
  const sceneData = (width, height) => ({
    width: sq(width), height: sq(height), padding: 0, grid: { size: g, distance: 5, units: "ft" },
    tokenVision: true, fog: { mode: CONST.FOG_EXPLORATION_MODES.DISABLED }, environment: { darknessLevel: 1, globalLight: { enabled: false } },
    // The world default (0.5) gives a lift too faint to judge.
    flags: { penumbra: { bounce: { strength: 1 } } }
  });
  const place = async (scene, documents) => {
    for (const [type, list] of Object.entries(documents)) await scene.createEmbeddedDocuments(type, list);
  };
  // Foundry's default light on its default grey floor gives a bounce too faint to judge.
  const paleFloor = { levels: [{ _id: "defaultLevel0000", name: "Level", elevation: { bottom: 0, top: 20 }, background: { color: "#ffffff" } }] };
  const sunlight = async (scene, x, y) => {
    const sun = await api.directional.create({ scene, x: sq(x), y: sq(y), rotation: 0, altitude: 40, epoch: 0 });
    await sun.update({ "flags.guided-test.id": "sun", "config.color": "#fff1d6", "config.alpha": 0.6, "config.luminosity": 0.6 });
  };

  const pan = (x, y, scale = 1) => ({ do: "pan", x: sq(x), y: sq(y), scale });
  // Bounce off for the scene's lights only: with the world's switch off, Bounce does not start after a reload.
  const bounce = on => ({ do: "scene", changes: { "flags.penumbra.bounce.directional": on ? "" : "off", "flags.penumbra.bounce.point": on ? "" : "off" } });
  const update = (type, id, changes) => ({ do: "update", type, id, changes });
  const doorTo = (id, ds) => update("Wall", id, { ds });
  const see = (x, y) => ({ do: "viewer", id: "viewer", x: sq(x), y: sq(y) });
  const VIEW = "You look through the Player POV token, which has no darkvision: a hard black wedge behind a pillar or wall is what that token cannot see.";
  const feature = key => ({ do: "setting", key: `penumbra.${key}.enabled`, value: true, reload: true });
  const world = (key, value) => ({ do: "setting", key: `penumbra.bounce.${key}`, value });
  const SETTINGS = [...["softShadows", "directional", "bounce"].map(feature), world("directional", true), world("point", true), world("tokens", false), world("strength", 0.5), world("spread", 0.5)];

  const flip = (label, actions, backLabel, backActions) => [{ label, actions, back: { label: backLabel, actions: backActions } }];
  const compare = label => `Look, then press ${label} to compare.`;
  const BOUNCE_ON = flip("Turn Bounce on", [bounce(true)], "Turn Bounce off", [bounce(false)]);
  const BOUNCE_OFF = flip("Turn Bounce off", [bounce(false)], "Turn Bounce on", [bounce(true)]);
  const AT_ROOM = pan(5.5, 5.5);
  const closedRoom = {
    key: "closed-room", title: "Closed room", data: { ...sceneData(14, 11), ...paleFloor },
    make: async scene => {
      await place(scene, { Wall: [wall(5, 4, 6.5, 4), wall(6.5, 4, 7.5, 4, door("door", CLOSED)), wall(7.5, 4, 9, 4), wall(9, 4, 9, 8), wall(9, 8, 5, 8), wall(5, 8, 5, 4)], Token: [viewer(6.5, 6), token("A", 5, 4)] });
      await sunlight(scene, 7, 1);
    },
    baseline: [bounce(true), doorTo("door", CLOSED), see(6.5, 6)],
    steps: [
      {
        title: "Shut door keeps the room black", conditions: "The room is in daylight and its door is shut. You look through the Player POV token, which stands inside the room and has no darkvision.", you: "Look while the door is shut. Open the door lets the daylight in, and Shut the door stops it again.",
        expect: "The floor inside the room is black while the door is shut.", pass: "The floor is black.", fail: "Any light shows inside while the door is shut.",
        setup: [AT_ROOM], press: flip("Open the door", [doorTo("door", OPEN)], "Shut the door", [doorTo("door", CLOSED)])
      },
      {
        title: "Open door lights the whole room", conditions: "The door is open, and Bounce is on.", you: compare("Shut the door"),
        expect: "The room's two top corners, on either side of the door, are faintly lit.",
        pass: "Both corners are well above black, and token A shows in the left one.", fail: "Either corner is black, or token A is missing.",
        setup: [doorTo("door", OPEN), AT_ROOM], press: flip("Shut the door", [doorTo("door", CLOSED)], "Open the door", [doorTo("door", OPEN)])
      },
      {
        title: "That light is Bounce's", conditions: "The door is open, and Bounce is off for this scene.", you: compare("Turn Bounce on"),
        expect: "The room's two top corners are black, and the only light is the patch of daylight inside the doorway.",
        pass: "Both corners are black and token A is hidden.", fail: "Either corner is lit, or token A shows.",
        setup: [doorTo("door", OPEN), bounce(false), AT_ROOM], press: BOUNCE_ON
      }
    ]
  };

  // Three rooms in a row. Daylight enters the first through a window in its top wall. The doors are 7.5 ft wide, off the
// grid, so an open one doesn't line up with a grid line across the window's light.
  const rooms = async scene => {
    await place(scene, {
      Wall: [wall(1, 3, 3, 3), wall(3, 3, 5, 3, windowPane), wall(5, 3, 12, 3), wall(12, 3, 12, 8), wall(12, 8, 1, 8), wall(1, 8, 1, 3),
        wall(6, 3, 6, 4.25), wall(6, 4.25, 6, 5.75, door("doorA", OPEN)), wall(6, 5.75, 6, 8), wall(9, 3, 9, 4.25), wall(9, 4.25, 9, 5.75, door("doorB", CLOSED)), wall(9, 5.75, 9, 8)],
      Token: [token("A", 1, 6), viewer(4, 4)],
      Drawing: [label("Room 1", 2, 2.4), label("Room 2", 6, 2.4), label("Room 3", 9, 2.4)]
    });
    await sunlight(scene, 7, 0.5);
  };
  const roomsBaseline = [bounce(true), doorTo("doorA", OPEN), doorTo("doorB", CLOSED), see(4, 4)];
  const AT_ROOMS = pan(2.9, 5.5, 0.72);
  const READ = "Wait until the doors stand still, then press the button.";
  const glowOf = (id, room) => ({
    label: `Read ${room}'s glow`,
    js: `const door = canvas.scene.walls.find(w => w.flags["guided-test"]?.id === "${id}");
const { lifts } = game.modules.get("penumbra").api.bounce.diagnose().simple;
return \`${room}'s glow: \${lifts.find(l => l.light === \`door.\${door.id}\`)?.lift ?? 0}\`;`
  });
  const threeRooms = {
    key: "rooms", title: "Rooms and doors", data: { ...sceneData(15, 11), ...paleFloor }, make: rooms, baseline: roomsBaseline,
    steps: [
      {
        title: "Without Bounce, room 1's shade is black", conditions: "Daylight enters room 1 through a window, and Bounce is off for this scene. You look through the Player POV token, which stands in room 1 and has no darkvision.", you: compare("Turn Bounce on"),
        expect: "The left part of room 1, beside the window's patch of light, is black.", pass: "It is black.", fail: "It is lit.",
        setup: [bounce(false), AT_ROOMS], press: BOUNCE_ON
      },
      {
        title: "Bounce lifts room 1's shade", conditions: "Daylight enters room 1 through a window, and Bounce is on.", you: compare("Turn Bounce off"),
        expect: "The left part of room 1, beside the window's patch of light, is lit faintly and evenly.", pass: "It is lit, with no blotches.", fail: "It is black, or lit in blotches.",
        setup: [AT_ROOMS], press: BOUNCE_OFF
      },
      {
        title: "Light passes an open door", conditions: "The door from room 1 to room 2 is open, the door from room 2 to room 3 is shut, and Bounce is on.", you: READ,
        expect: "Room 2's glow reads 0.02 or more: the floor beside its open door is faintly lit.", pass: "It reads 0.02 or more.", fail: "It reads less than 0.02.",
        setup: [AT_ROOMS], run: [glowOf("doorA", "Room 2")]
      },
      {
        title: "A shut door stops it", conditions: "The doors on both sides of room 2 are shut, and Bounce is on.", you: READ,
        expect: "Room 2's glow reads 0.", pass: "It reads 0.", fail: "It reads more than 0.",
        setup: [doorTo("doorA", CLOSED), AT_ROOMS], run: [glowOf("doorA", "Room 2")]
      },
      {
        title: "Light passes one doorway only", conditions: "Both doors are open, and Bounce is on.", you: READ,
        expect: "Room 3's glow reads 0: Bounce carries light through one doorway and no further.", pass: "It reads 0.", fail: "It reads more than 0.",
        setup: [doorTo("doorB", OPEN), AT_ROOMS], run: [glowOf("doorB", "Room 3")]
      },
      {
        title: "A token in bounced light is seen", conditions: "The Player POV token stands in room 1, and Bounce is on.", you: compare("Turn Bounce off"),
        expect: "Token A shows in the shade in the left part of room 1.", pass: "Token A shows.", fail: "Token A is missing.",
        setup: [see(4, 4), AT_ROOMS], press: BOUNCE_OFF
      }
    ]
  };

  const AT_WALL = pan(5.5, 5.5);
  const lowWall = {
    key: "low-wall", title: "Low wall in daylight", data: { ...sceneData(14, 11), ...paleFloor },
    make: async scene => {
      await place(scene, { Wall: [wall(5.5, 5, 9.5, 5, {}, 10)], Drawing: [label("Wall, 10 ft tall", 6, 4.3)], Token: [viewer(7, 8), token("A", 3, 7)] });
      await sunlight(scene, 7, 1);
    },
    baseline: [bounce(true), update("AmbientLight", "sun", { rotation: 0 }), see(7, 8)],
    steps: [
      {
        title: "A low wall's shade is lifted", conditions: `One wall, 10 ft tall, stands on open ground in daylight, and Bounce is on. ${VIEW}`, you: compare("Turn Bounce off"),
        expect: "The strip of shade below the wall is darker than the ground round it and lighter than black.", pass: "The strip shows, and it is lighter than black.", fail: "The strip is black, or there is no strip.",
        setup: [AT_WALL], press: BOUNCE_OFF
      },
      {
        title: "The lift turns with the light", conditions: "The wall's shade falls straight down from it, and Bounce is on.", you: "Press Turn the daylight by 45°.",
        expect: "After the turn, the strip of shade slants to one side and is lighter than black along its whole length.", pass: "The whole slanted strip is as light as it was before the turn.", fail: "Part of the strip is black, or a lifted patch stays where the old shade was.",
        setup: [AT_WALL], press: flip("Turn the daylight by 45°", [update("AmbientLight", "sun", { rotation: 45 })], "Turn the daylight back", [update("AmbientLight", "sun", { rotation: 0 })])
      }
    ]
  };

  const AT_LAMPS = pan(4.6, 6.9, 0.65);
  const lampBounce = mode => update("AmbientLight", "lampOn", { "flags.penumbra.bounce.mode": mode });
  const LAMP_SHEET = { do: "sheet", type: "AmbientLight", id: "lampOn", position: { left: 900, top: 80 } };
  const lamps = {
    key: "lamps", title: "Lamps", data: sceneData(12, 13),
    make: scene => place(scene, {
      Wall: [...box(3, 1, 10, 6), ...pillar(7, 3), ...box(3, 7, 10, 12), ...pillar(7, 9)],
      AmbientLight: [lamp("lampOn", "Lamp – Bounce default", 5, 3.5), lamp("lampDimOff", "Lamp – Dim light off", 5, 9.5, { bounce: { dim: false } })],
      Token: [token("B", 8, 3), token("C", 8, 9), viewer(8, 5)],
      Drawing: [label("Upper room", 3, 0.4), label("Lower room", 3, 6.3)]
    }),
    baseline: [bounce(true), update("AmbientLight", "lampOn", { "flags.penumbra.bounce.mode": "default" }), see(8, 5)],
    steps: [
      {
        title: "A lamp's bounce lifts a shadow", conditions: `Two rooms each have a lamp and a pillar, and the Player POV token stands in the upper room. ${VIEW}`, you: compare("Turn the lamp's Bounce off"),
        expect: "The shadow to the right of the upper pillar is faintly lit.", pass: "It is well above black.", fail: "It is black.",
        setup: [AT_LAMPS], press: flip("Turn the lamp's Bounce off", [lampBounce("off")], "Turn the lamp's Bounce on", [lampBounce("default")])
      },
      {
        title: "That lamp's Bounce switched off", conditions: "Bounce is off for the upper lamp alone, and the Player POV token stands in the upper room.", you: compare("Turn the lamp's Bounce on"),
        expect: "The shadow to the right of the upper pillar is black.", pass: "It is black, and token B, which stands in it, is hidden.", fail: "It is lit, or token B shows.",
        setup: [lampBounce("off"), AT_LAMPS], press: flip("Turn the lamp's Bounce on", [lampBounce("default")], "Turn the lamp's Bounce off", [lampBounce("off")])
      },
      {
        title: "Dim light on: a token in the shadow is seen", conditions: "The upper lamp's Bounce is at its default, with Dim light on, and the Player POV token stands in the upper room.",
        expect: "Token B shows in the shadow to the right of the upper pillar.", pass: "Token B shows.", fail: "Token B is missing.",
        setup: [see(8, 5), AT_LAMPS], press: flip("Move the Player POV token into the lower room", [see(8, 11)], "Move the Player POV token back into the upper room", [see(8, 5)])
      },
      {
        title: "Dim light off: it is hidden", conditions: "The Player POV token stands in the lower room, where the lamp's Dim light is off.",
        expect: "The shadow to the right of the lower pillar is faintly lit, and no token shows in it.", pass: "The shadow is lit and token C is hidden.", fail: "Token C shows.",
        setup: [see(8, 11), AT_LAMPS], press: flip("Move the Player POV token into the upper room", [see(8, 5)], "Move the Player POV token back into the lower room", [see(8, 11)])
      },
      {
        title: "Strength previews as you drag", conditions: "The upper lamp's sheet is open, and its Bounce is at its default.", you: "Open the sheet's Penumbra part, find Bounce, and drag Strength from one end to the other.",
        expect: "The shadow to the right of the upper pillar gets lighter and darker as you drag.", pass: "It follows the slider.", fail: "It changes only when you let go, or not at all.",
        setup: [pan(6, 4.5, 0.42), LAMP_SHEET], press: flip("Close the lamp's sheet", [{ do: "close" }], "Open the lamp's sheet", [LAMP_SHEET])
      }
    ]
  };

  const tint = {
    key: "tint", title: "Shadow tint", data: sceneData(12, 9),
    make: scene => place(scene, { Wall: [...box(3, 1, 10, 7), ...pillar(7, 3)], AmbientLight: [lamp("lamp", "Lamp – Shadow tint, Bounce off", 5, 3.5, { bounce: { mode: "off" }, shadows: { tint: "#3355aa" } })], Token: [viewer(8, 5), token("A", 4, 5)] }),
    baseline: [update("AmbientLight", "lamp", { "flags.penumbra.shadows.tint": "#3355aa" }), see(8, 5)],
    steps: [{
      title: "A tinted shadow is blue", conditions: `The lamp's shadows have a blue tint, and its Bounce is off. ${VIEW}`, you: compare("Remove the shadow tint"),
      expect: "The shadow to the right of the pillar is dark blue.", pass: "It is dark blue.", fail: "It is black, grey or yellow.",
      setup: [pan(4.6, 4.5)],
      press: flip("Remove the shadow tint", [update("AmbientLight", "lamp", { "flags.penumbra.shadows.tint": "" })], "Tint the shadows blue", [update("AmbientLight", "lamp", { "flags.penumbra.shadows.tint": "#3355aa" })])
    }]
  };

  const fog = {
    key: "fog", title: "Explored fog", data: { ...sceneData(15, 11), ...paleFloor, fog: { mode: CONST.FOG_EXPLORATION_MODES.INDIVIDUAL } }, make: rooms, baseline: [bounce(true), doorTo("doorA", OPEN), doorTo("doorB", OPEN), see(4, 4)],
    steps: [{
      title: "Fog keeps what was seen", conditions: "The Player POV token is in room 1 and selected, and both doors are open.", you: "Press the button: it moves the Player POV token through room 2 into room 3.",
      expect: "Room 1 stays on the map as a dim grey picture after the Player POV token leaves it.", pass: "The picture stays, with no black lines across it.", fail: "Room 1 goes black, or black lines cross it.",
      setup: [see(4, 4), AT_ROOMS],
      press: [{
        label: "Move the Player POV token into room 3", actions: [see(7, 4), see(10, 4)],
        back: { label: "Move the Player POV token back into room 1", actions: [see(7, 4), see(4, 4)] }
      }]
    }]
  };

  const ABOVE = { left: 600, top: 60, height: 520 };
  const windowOf = what => ({ do: "open", what, position: ABOVE });
  const CLOSE = (name, what) => flip(`Close the ${name} window without saving`, [{ do: "close" }], `Open the ${name} window`, [windowOf(what)]);
  const preview = {
    // The windows are wide: the rooms show below them.
    key: "settings", title: "Settings windows", data: { ...sceneData(15, 11), ...paleFloor }, make: rooms, baseline: roomsBaseline,
    steps: [
      {
        title: "Module settings preview live", conditions: "Foundry's settings window is open. The Player POV token stands in room 2, and the door from room 1 is open.", you: "Choose Penumbra, find Bounce spread (default), and drag its slider from one end to the other. Then press the button.",
        expect: "The glow in room 2 reaches further and less far as you drag, and returns to how it began when the settings window closes.", pass: "The glow follows the slider, then returns.", fail: "It changes only on saving, or not at all.",
        setup: [see(7, 4), pan(3.2, 2, 0.6), windowOf("settings")],
        press: CLOSE("settings", "settings")
      },
      {
        title: "Scene configuration previews live", conditions: "This scene's configuration window is open. The Player POV token stands in room 1.", you: "Open Environment, scroll to Penumbra's Bounce at the bottom, and drag the Strength slider from one end to the other. Then press the button.",
        expect: "The left part of room 1 gets lighter and darker as you drag, and returns to how it began when the window closes.", pass: "The light follows the slider, then returns.", fail: "It changes only on saving, or not at all.",
        setup: [pan(3.2, 2, 0.6), windowOf("sceneConfig")],
        press: CLOSE("scene configuration", "sceneConfig")
      }
    ]
  };

  const settings = ["bounce.enabled", "bounce.directional", "bounce.spot", "bounce.point", "bounce.tokens", "bounce.strength", "bounce.spread", "general.quality", "general.lightBlend", "general.brightnessAt"];
  return guided.api.build({
    test, scenes: [closedRoom, threeRooms, lowWall, lamps, tint, fog, preview].map(scene => ({ ...scene, baseline: [...SETTINGS, ...scene.baseline] })),
    report: { modules: ["penumbra", "wall-profile"], settings: settings.map(key => `penumbra.${key}`), calls: ["penumbra:status", "penumbra:bounce.diagnose"] }
  });
})();
