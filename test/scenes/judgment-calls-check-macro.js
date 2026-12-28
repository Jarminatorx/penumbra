// Penumbra – Judgment Calls guided test: one scene for each note in docs/behaviour-notes.md that waits for Jeremy to weigh
// it. Pass means the recommended behaviour is right; Fail, with a note, means it should be otherwise. Build it with
// `npx foundry-test guide test/scenes/judgment-calls-check-macro.js` (`--only <key>` builds one scene again).
(async () => {
  const test = "Penumbra – Judgment Calls";
  if (!game.user.isGM) return ui.notifications.warn(`${test}: GM only.`);
  const guided = game.modules.get("guided-test");
  if (!guided?.active) return ui.notifications.error(`${test}: needs the Guided Test module, which foundry-test installs in test worlds. Build it with npx foundry-test guide.`);
  if (!game.modules.get("penumbra")?.active) return ui.notifications.error(`${test}: Penumbra is off in this world.`);
  const api = game.modules.get("penumbra").api;
  // These start only on a reload; foundry-test reloads and runs the macro again when it answers reload.
  if (!api?.softShadows || !api?.spot || !api?.bounce || !api?.volumes) {
    for (const key of ["softShadows.enabled", "spot.enabled", "directional.enabled", "bounce.enabled", "volumes.enabled"]) await game.settings.set("penumbra", key, true);
    ui.notifications.warn(`${test}: switched Soft Shadows, Spot, Directional, Bounce and Volumetrics on. Reload, then run this again.`);
    return { reload: true };
  }
  const wallProfile = game.modules.get("wall-profile")?.api;
  if (!wallProfile) ui.notifications.warn(`${test}: Wall Profile is off, so the short wall counts as full height.`);

  const g = 100, sq = n => n * g;
  const S = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES, M = CONST.WALL_MOVEMENT_TYPES ?? S;
  const bounds = top => (wallProfile ? foundry.utils.expandObject(wallProfile.wallBoundsUpdate(0, top)) : {});
  // A wall lower than a token's eyes is seen over.
  const wall = (x0, y0, x1, y1, top = 1000) => ({ c: [sq(x0), sq(y0), sq(x1), sq(y1)], move: M.NORMAL, sight: top < 5 ? S.NONE : S.NORMAL, light: S.NORMAL, sound: S.NORMAL, ...bounds(top) });
  const box = (x0, y0, x1, y1, top) => [wall(x0, y0, x1, y0, top), wall(x1, y0, x1, y1, top), wall(x1, y1, x0, y1, top), wall(x0, y1, x0, y0, top)];
  const label = (text, x, y) => ({ x: sq(x), y: sq(y), shape: { type: "r", width: 320, height: 40 }, strokeWidth: 0, strokeColor: "#ffffff", fillColor: "#ffffff", fillType: 0, text, fontSize: 24, textColor: "#ffffff", interface: true });
  const sceneData = (width, height) => ({
    width: sq(width), height: sq(height), padding: 0, grid: { size: g, distance: 5, units: "ft" },
    tokenVision: true, fog: { mode: CONST.FOG_EXPLORATION_MODES.DISABLED }, environment: { darknessLevel: 1, globalLight: { enabled: false } }
  });

  const pan = (x, y, scale = 1) => ({ do: "pan", x: sq(x), y: sq(y), scale });
  const feature = (key, on) => ({ do: "setting", key: `penumbra.${key}.enabled`, value: on, reload: true });
  const features = (off = null) => ["softShadows", "spot", "directional", "bounce", "volumes"].map(key => feature(key, key !== off));
  const see = (x, y) => ({ do: "viewer", id: "viewer", x: sq(x), y: sq(y) });
  // Penumbra is made for token vision: every check is seen through the Player POV, a token with no darkvision.
  const TOKEN_TINT = "#ff6a3d";
  const token = (name, x, y, more = {}) => ({
    name, x: sq(x), y: sq(y), width: 1, height: 1, displayName: CONST.TOKEN_DISPLAY_MODES.ALWAYS, texture: { src: "icons/svg/mystery-man.svg", tint: TOKEN_TINT }, sight: { enabled: false }, ...more
  });
  const viewer = (x, y) => token("Player POV", x, y, { texture: { src: "icons/svg/eye.svg", tint: TOKEN_TINT }, sight: { enabled: true, range: 0 }, flags: { "guided-test": { id: "viewer" } } });
  const VIEW = "You look through the Player POV token, which has no darkvision: a hard black wedge behind a pillar or wall is what that token cannot see.";
  const right = "Pass if this is how it should behave, with a note if a detail should change. Fail, with a note, if it should be otherwise.";

  const update = (type, id, changes) => ({ do: "update", type, id, changes });
  const flip = (label, actions, backLabel, backActions) => [{ label, actions, back: { label: backLabel, actions: backActions } }];
  const compare = label => `Look, then press ${label} to compare.`;
  const gobo = image => update("AmbientLight", "spot", { "flags.penumbra.gobo.image": image });
  const GOBO_OFF = flip("Remove the gobo", [gobo("none")], "Put the gobo back", [gobo("stained")]);
  const shadowTint = tint => update("AmbientLight", "lamp", { "flags.penumbra.shadows.tint": tint });
  const TINT_OFF = flip("Remove the shadow tint", [shadowTint("")], "Tint the shadows blue", [shadowTint("#3355aa")]);
  const tintDim = on => update("AmbientLight", "lamp", { "flags.penumbra.shadows.tintDim": on });
  const AT_GOBO = pan(7, 5.5);
  const goboSpotOff = {
    key: "gobo-spot-off", title: "Notes 1 and 2: a spotlight's gobo with Spotlights off", data: sceneData(14, 11),
    make: async scene => {
      await scene.createEmbeddedDocuments("Drawing", [label("✛ Light", 4.2, 4.5), label("✛ Target", 8.6, 6.3)]);
      const pair = await api.spot.createSpotlight({ x: sq(5), y: sq(5), targetX: sq(9), targetY: sq(6), elevation: 20, cone: 45, color: "#ffe2b0", alpha: 0.5 });
      const source = pair.find(l => l.flags.penumbra.spot.role === "source");
      await source.update({ name: "Spotlight with a gobo", "flags.guided-test.id": "spot", "flags.penumbra.gobo": { image: "stained", strength: 1 } });
      await scene.createEmbeddedDocuments("Token", [viewer(7, 9), token("A", 2.5, 4.5)]);
    },
    baseline: [gobo("stained"), see(7, 9)],
    steps: [
      {
        title: "With Spotlights on: the pattern in the beam", conditions: "The Spot feature is on, and the spotlight throws a stained-glass pattern. You look through the Player POV token, which has no darkvision.", you: compare("Remove the gobo"),
        expect: "The stained-glass pattern shows in the pool of light near “Target”.",
        pass: "The pattern shows there, and the floor to the left of “Light” is black.",
        fail: "There is no pattern, or light falls to the left of “Light”.",
        setup: [...features(), AT_GOBO], press: GOBO_OFF
      },
      {
        title: "Note 1. With Spotlights off: the pattern all round", conditions: "The Spot feature is off for the world, so Foundry draws the spotlight as a round lamp.", you: compare("Remove the gobo"),
        expect: "The stained-glass pattern shows all round “Light”, as a lamp's gobo does.",
        pass: `The pattern shows all round. ${right}`,
        fail: "The pool has no pattern (what Penumbra did before), or you would have it shown some other way.",
        setup: [...features("spot"), AT_GOBO], press: GOBO_OFF
      },
      {
        title: "Note 2. With Spotlights off: the sheet is a lamp's", conditions: "The Spot feature is off for the world.",
        you: "On the Lighting controls, double-click the light at “Light”. Look at the sheet's sections, then pick the Gobo tab and open its preview window from the card.",
        expect: "The sheet, the Gobo tab and the preview window all show a lamp's controls.",
        pass: `There is no Spotlight section, and both sets of Gobo rows have Projection and Copies. ${right}`,
        fail: "The preview window shows a spotlight's rows beside a lamp's sheet, or you would have the sheet stay a spotlight's.",
        setup: [...features("spot"), AT_GOBO]
      }
    ]
  };

  const AT_WALL = pan(7, 5.5);
  const tintShortWall = {
    key: "tint-short-wall", title: "Note 3: Shadow Tint behind a short wall", data: sceneData(14, 11),
    make: async scene => {
      await scene.createEmbeddedDocuments("Drawing", [label("Wall, 3 ft tall", 7.1, 2.4), label("Pillar, full height", 7.1, 7.9), label("Box, 3 ft walls", 3.6, 9.2)]);
      await scene.createEmbeddedDocuments("Wall", [wall(7, 3, 7, 5, 3), ...box(7, 6.5, 8, 7.5), ...box(4, 8, 5, 9, 3)]);
      await scene.createEmbeddedDocuments("AmbientLight", [{
        name: "Lamp with a blue Shadow Tint", x: sq(4.5), y: sq(5.5), elevation: 8, walls: true, config: { dim: 40, bright: 20, color: "#ffcf8a", alpha: 0.4 },
        flags: { penumbra: { shadows: { tint: "#3355aa", bulb: 2 }, bounce: { mode: "off" } }, "guided-test": { id: "lamp" } }
      }]);
      await scene.createEmbeddedDocuments("Token", [viewer(9.5, 9.5), token("A", 11, 3)]);
    },
    baseline: [shadowTint("#3355aa"), see(9.5, 9.5)],
    steps: [
      {
        title: "The tint in a full shadow", conditions: `The lamp is 8 ft up, its shadows have a blue tint, and a full-height pillar stands at the lower right. ${VIEW}`,
        expect: "The pillar's shadow, running to the right, is dark blue all along its length.",
        pass: "The whole shadow is dark blue.",
        fail: "The shadow is black or grey.",
        setup: [...features(), AT_WALL], press: TINT_OFF
      },
      {
        title: "Note 3. The tint behind a short wall", conditions: "The lamp is 8 ft up and its shadows have a blue tint. The wall at the upper right is 3 ft tall, so it casts a short shadow and the lamp lights the floor beyond it.",
        expect: "The short shadow just right of the 3 ft wall is blue, and the lit floor just beyond it has no blue.",
        pass: `The tint lies only where the lamp's light does not reach. ${right}`,
        fail: "The short shadow has no blue, or blue lies on the lit floor just beyond it.",
        setup: [...features(), AT_WALL], press: TINT_OFF
      },
      {
        title: "Note 3. A low box none of the light lands in", conditions: "The lamp is 8 ft up and its shadows have a blue tint. The box below it has 3 ft walls, and its near walls shade all of the floor inside.",
        expect: "The floor inside the box is dark with no blue, and the shadow on the box's far side is blue.",
        pass: `The box's floor is dark, as a closed room's would be: the tint starts from the floor the lamp lights and goes round walls from there, as Bounce does. ${right}`,
        fail: "You would have the floor inside the box blue, since the lamp shines over its walls (what Penumbra did before step 10).",
        setup: [...features(), AT_WALL], press: TINT_OFF
      },
      {
        title: "Note 9. The tint shows in the shadows alone", conditions: "The lamp's shadows have a blue tint.",
        expect: "The floor away from any wall has no blue at all, and the blue in the pillar's shadow gets darker further from the lamp and ends where its light does.",
        pass: `No blue ring shows round the lamp's light, and the button changes the shadows alone. ${right}`,
        fail: "The lit floor turns blue anywhere, most likely in a ring where the lamp's light fades out, or the shadows are too dark to read as blue.",
        setup: [...features(), AT_WALL], press: TINT_OFF
      }
    ]
  };

  const AT_SEEN = pan(7, 5.5);
  const tintSeen = {
    key: "tint-seen", title: "Note 10: a token in tinted shade",
    data: sceneData(14, 11),
    make: async scene => {
      await scene.createEmbeddedDocuments("Wall", [wall(7, 4, 7, 7)]);
      await scene.createEmbeddedDocuments("AmbientLight", [{
        name: "Lamp with a blue Shadow Tint", x: sq(4.5), y: sq(5.5), elevation: 8, walls: true, config: { dim: 40, bright: 20, color: "#ffcf8a", alpha: 0.4 },
        flags: { penumbra: { shadows: { tint: "#3355aa" }, bounce: { mode: "off" } }, "guided-test": { id: "lamp" } }
      }]);
      await scene.createEmbeddedDocuments("Token", [
        token("A, in the light", 6, 1.5), token("B, in the shadow", 8, 5),
        viewer(10, 8)
      ]);
    },
    baseline: [shadowTint("#3355aa"), tintDim(false), see(10, 8)],
    steps: [
      {
        title: "Note 10. The floor shows, the token on it stays hidden", conditions: "The lamp's shadows have a blue tint, and token B stands in the wall's shadow. You look through the Player POV token, which has no darkvision.",
        expect: "The floor in the shadow to the right of the wall shows in blue, and token B, which stands on it, is hidden.",
        pass: `Token A shows and token B is hidden: on its own, a Shadow Tint colours the shadow for everyone and changes nothing in who is seen. ${right}`,
        fail: "You would have token B seen, since the floor it stands on shows, or you would have the tinted floor hidden from players.",
        setup: [...features(), see(10, 8), AT_SEEN], press: TINT_OFF
      },
      {
        title: "A tint that counts as dim light reveals the token", conditions: "The lamp's shadows have a blue tint, and its “Shadow tint is dim light” box is on. Token B stands in the wall's shadow.", you: compare("Switch the box off"),
        expect: "Token B shows in the blue shadow, with its name.",
        pass: "B shows with the box on and is hidden with it off. The blue floor looks the same either way.", fail: "B stays hidden with the box on, or the floor changes with the box.",
        setup: [...features(), { do: "setting", key: "penumbra.bounce.dimFrom", value: 0.01 }, tintDim(true), see(10, 8), AT_SEEN], press: flip("Switch the box off", [tintDim(false)], "Switch the box on", [tintDim(true)])
      }
    ]
  };

  const air = { enabled: true, useDefaults: false, brightness: 1, rays: { brightness: 0.6 }, motes: { brightness: 0.3 }, mist: { brightness: 0.8 } };
  const airLamp = (id, name, x, luminosity) => ({
    name, x: sq(x), y: sq(5.5), elevation: 8, walls: true, config: { dim: 20, bright: 10, color: "#ffcf8a", alpha: 0.4, luminosity },
    flags: { penumbra: { volumes: air, bounce: { mode: "off" } }, "guided-test": { id } }
  });
  const AT_AIR = pan(3.9, 5.5, 0.7);
  const airIn = on => ["full", "dimmed"].map(id => update("AmbientLight", id, { "flags.penumbra.volumes.enabled": on }));
  const airDimmed = {
    key: "air-dimmed", title: "Note 11: the air round a dimmed lamp", data: sceneData(16, 11),
    make: async scene => {
      await scene.createEmbeddedDocuments("Drawing", [label("Brightness 0.5", 3.4, 0.6), label("Brightness 0.15", 9.4, 0.6)]);
      await scene.createEmbeddedDocuments("Wall", [wall(8, 0, 8, 9.5)]);
      await scene.createEmbeddedDocuments("Token", [viewer(7.5, 9.8), token("A", 2, 2)]);
      await scene.createEmbeddedDocuments("AmbientLight", [airLamp("full", "Lamp at Brightness 0.5", 5, 0.5), airLamp("dimmed", "Lamp at Brightness 0.15", 11, 0.15)]);
    },
    baseline: [...airIn(true), see(7.5, 9.8)],
    steps: [
      {
        title: "Note 11. A dimmed lamp's air dims with it", conditions: "Two lamps have the same mist and rays, with a wall between them, and the right one is dimmed to Brightness 0.15. You look through the Player POV token, which stands in line with the wall and has no darkvision.",
        expect: "The mist and rays round the right lamp are much fainter than those round the left one.",
        pass: `The right lamp's air is fainter, as the light in its radius is. ${right}`,
        fail: "Both lamps have air of the same strength (what Penumbra did before step 10), or you would have the air ignore the lamp's Brightness.",
        setup: [...features(), AT_AIR], press: flip("Turn the air off", airIn(false), "Turn the air on", airIn(true))
      }
    ]
  };

  // Nine rooms along a corridor, each behind a slit a fifth of a square wide and a square deep: a token passing one can
  // see into its room for 0.4 squares. At six squares a second that is two looks at 30 a second, and at 10 often none.
  const SLITS = Array.from({ length: 9 }, (_, i) => 3 + 2 * i), HALF = 0.1;
  const gaps = (y, from, to) => [from, ...SLITS.flatMap(x => [x - HALF, x + HALF]), to].reduce((out, x, i, all) => (i % 2 ? [...out, wall(all[i - 1], y, x, y)] : out), []);
  const START = [1, 4], END = 20;
  const pace = n => ({ do: "setting", key: "penumbra.general.sightPace", value: n });
  // canvas.fog.reset() only asks: the fog goes when the server answers every client, and the sight follows in the next frames.
  const clearFog = { do: "run", js: 'const cleared = new Promise(resolve => game.socket.once("resetFog", resolve)); await canvas.fog.reset(); await cleared; await new Promise(resolve => setTimeout(resolve, 300));' };
  const freshStart = [see(...START), clearFog, see(...START)];
  const slide = { do: "run", js: `const token = canvas.scene.tokens.find(t => t.flags["guided-test"]?.id === "viewer"); await token.update({ x: ${sq(END)} }); await token.movementAnimationPromise;` };
  const SLIDE = flip("Slide the token along the corridor", [slide], "Put it back and clear the fog", freshStart);
  // The panel covers the left of the window: the whole corridor shows to its right.
  const AT_CORRIDOR = pan(1.9, 3.5, 0.35);
  const sightPace = {
    key: "sight-pace", title: "Note 12: how often a sliding token looks",
    data: { ...sceneData(22, 7), backgroundColor: "#d8d2c4", fog: { mode: CONST.FOG_EXPLORATION_MODES.INDIVIDUAL }, environment: { darknessLevel: 0, globalLight: { enabled: true } } },
    make: async scene => {
      const rooms = [...gaps(3, 2, 20), wall(2, 1, 20, 1), ...Array.from({ length: 10 }, (_, i) => wall(2 + 2 * i, 1, 2 + 2 * i, 3))];
      const slits = SLITS.flatMap(x => [wall(x - HALF, 3, x - HALF, 4), wall(x + HALF, 3, x + HALF, 4)]);
      await scene.createEmbeddedDocuments("Wall", [...rooms, ...slits, ...gaps(4, 1, 21), wall(1, 5, 21, 5), wall(1, 4, 1, 5), wall(21, 4, 21, 5)]);
      await scene.createEmbeddedDocuments("Token", [viewer(...START)]);
    },
    baseline: [pace("30")],
    steps: [
      {
        title: "Note 12. Sight 30 times a second", conditions: "The Player POV token stands at the left end of a corridor with nine rooms above it, each behind a narrow slit. Its sight is worked out 30 times a second as it slides, and the fog is clear.",
        you: "Press the button and wait for the token to stop. Count the rooms with a strip of explored floor in them. Then press it again to put the token back.",
        expect: "Every one of the nine rooms has a strip of explored floor.",
        pass: `All nine rooms have one, on every try. ${right}`,
        fail: "Any room is left black, or the slide stutters.",
        setup: [...features(), pace("30"), ...freshStart, AT_CORRIDOR], press: SLIDE
      },
      {
        title: "Note 12. Sight 10 times a second", conditions: "The same corridor, with the token's sight worked out 10 times a second as it slides. The fog is clear.",
        you: "Press the button and wait for the token to stop. Count the rooms with a strip of explored floor in them, and watch how smoothly the token's view moves. To try it in a scene of your own, change “Debug: sight while a token slides” in Penumbra's settings.",
        expect: "Some rooms stay black, a different set on each try, and the view moves in steps.",
        pass: "Pass if 30 a second should stay, with a note if a detail should change.",
        fail: "You would have 10 a second, and accept the rooms it misses for the speed. Say so in the note.",
        setup: [...features(), pace("10"), ...freshStart, AT_CORRIDOR], press: SLIDE
      }
    ]
  };

  const bulb = size => update("AmbientLight", "lamp", { "flags.penumbra.shadows.bulb": size });
  const wideBulb = {
    key: "wide-bulb", title: "Question 22: a token behind a pillar, with a wide bulb", data: sceneData(14, 11),
    make: async scene => {
      await scene.createEmbeddedDocuments("Wall", box(7, 5, 8, 6));
      await scene.createEmbeddedDocuments("AmbientLight", [{
        name: "Lamp with a wide bulb", x: sq(4.5), y: sq(5.5), walls: true, config: { dim: 40, bright: 20, color: "#ffcf8a", alpha: 0.4 },
        flags: { penumbra: { shadows: { bulb: 2 }, bounce: { mode: "off" } }, "guided-test": { id: "lamp" } }
      }]);
      await scene.createEmbeddedDocuments("Token", [token("A, behind the pillar", 8, 5), viewer(10, 8)]);
    },
    baseline: [bulb(2), see(10, 8)],
    steps: [{
      title: "Question 22. The token in the wide bulb's shadow", conditions: "The lamp's bulb is 2 squares wide, twice the pillar's width. Token A stands directly behind the pillar. You look through the Player POV token, which has no darkvision.",
      you: "Look at token A and the floor under it. Then press the button to see the same place with a small bulb.",
      expect: "Token A's name shows, and its picture is almost as dark as the shadow it stands in. With the small bulb the shadow is wide and solid, and A is hidden, name and all.",
      pass: "Pass if A should show with the wide bulb: light from the bulb's sides reaches the edges of its square, and any light counts as lit.",
      fail: "You would have A hidden, because the shadow it stands in looks solid. Say in the note how much of its square should be lit before it shows.",
      setup: [...features(), pan(7, 5.5)], press: flip("Make the bulb small", [bulb(0.2)], "Make the bulb wide", [bulb(2)])
    }]
  };

  const settings = ["softShadows.enabled", "spot.enabled", "directional.enabled", "bounce.enabled", "volumes.enabled", "general.quality", "general.sightPace"];
  return guided.api.build({
    test, scenes: [goboSpotOff, tintShortWall, tintSeen, airDimmed, sightPace, wideBulb],
    report: { modules: ["penumbra", "wall-profile"], settings: settings.map(key => `penumbra.${key}`), calls: ["penumbra:status"] }
  });
})();
