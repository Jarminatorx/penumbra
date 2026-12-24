// Penumbra – Volumetrics guided test: every kind of light with rays, motes and mist on, as a bed for the Volumetrics tab.
// Build it with `npx foundry-test guide test/scenes/volumetrics-check-macro.js` (`--only <key>` builds one scene again), or
// run it as GM in a world with Guided Test on.
(async () => {
  const test = "Penumbra – Volumetrics";
  if (!game.user.isGM) return ui.notifications.warn(`${test}: GM only.`);
  const guided = game.modules.get("guided-test");
  if (!guided?.active) return ui.notifications.error(`${test}: needs the Guided Test module, which foundry-test installs in test worlds. Build it with npx foundry-test guide.`);
  if (!game.modules.get("penumbra")?.active) return ui.notifications.error(`${test}: Penumbra is off in this world.`);
  const api = game.modules.get("penumbra").api;
  // These start only on a reload; foundry-test reloads and runs the macro again when it answers reload.
  if (!api?.softShadows || !api?.spot || !api?.directional || !api?.volumes) {
    for (const key of ["softShadows.enabled", "spot.enabled", "directional.enabled", "volumes.enabled"]) await game.settings.set("penumbra", key, true);
    ui.notifications.warn(`${test}: switched Soft Shadows, Spot, Directional and Volumetrics on. Reload, then run this again.`);
    return { reload: true };
  }
  const wallProfile = game.modules.get("wall-profile")?.api;

  const g = 100, sq = n => n * g;
  const S = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES, M = CONST.WALL_MOVEMENT_TYPES ?? S;
  const bounds = () => (wallProfile ? foundry.utils.expandObject(wallProfile.wallBoundsUpdate(0, 1000)) : {});
  const wall = (x0, y0, x1, y1) => ({ c: [sq(x0), sq(y0), sq(x1), sq(y1)], move: M.NORMAL, sight: S.NORMAL, light: S.NORMAL, sound: S.NORMAL, ...bounds() });
  const box = (x0, y0, x1, y1) => [wall(x0, y0, x1, y0), wall(x1, y0, x1, y1), wall(x1, y1, x0, y1), wall(x0, y1, x0, y0)];
  const pillar = (x, y) => box(x, y, x + 1, y + 1);

  const air = { enabled: true, useDefaults: false, brightness: 1, falloff: "quadratic", distance: null, sourceBlur: 0.5, sourceGlow: 0.5, fan: 2,
    rays: { brightness: 1, density: 0.5, scale: 1, drift: 1, tint: null }, motes: { brightness: 1, density: 0.5, scale: 1, drift: 1, tint: null },
    mist: { brightness: 1, density: 0.8, scale: 1.5, drift: 1, tint: null } };
  const sceneData = (width, height) => ({
    width: sq(width), height: sq(height), padding: 0, grid: { size: g, distance: 5, units: "ft" },
    tokenVision: true, fog: { mode: CONST.FOG_EXPLORATION_MODES.DISABLED }, environment: { darknessLevel: 1, globalLight: { enabled: false } }
  });

  const pan = (x, y, scale = 1) => ({ do: "pan", x: sq(x), y: sq(y), scale });
  const update = (type, id, changes) => ({ do: "update", type, id, changes });
  const features = ["softShadows", "spot", "directional", "volumes"].map(key => ({ do: "setting", key: `penumbra.${key}.enabled`, value: true, reload: true }));
  // Penumbra is made for token vision: every check is seen through the Player POV, a token with no darkvision.
  const TOKEN_TINT = "#ff6a3d";
  const token = (name, x, y) => ({
    name, x: sq(x), y: sq(y), width: 1, height: 1, displayName: CONST.TOKEN_DISPLAY_MODES.ALWAYS, texture: { src: "icons/svg/mystery-man.svg", tint: TOKEN_TINT }, sight: { enabled: false }
  });
  const viewer = (x, y) => ({ ...token("Player POV", x, y), texture: { src: "icons/svg/eye.svg", tint: TOKEN_TINT }, sight: { enabled: true, range: 0 }, flags: { "guided-test": { id: "viewer" } } });
  const see = (x, y) => ({ do: "viewer", id: "viewer", x: sq(x), y: sq(y) });
  const VIEW = "You look through the Player POV token, which has no darkvision: a hard black wedge behind a pillar or wall is what that token cannot see, and it has no air in it.";
  const saved = id => update("AmbientLight", id, { "flags.penumbra.volumes": air });
  const openTab = "On the Lighting controls, double-click the light, then pick the Volumetrics tab.";

  const flip = (label, actions, backLabel, backActions) => [{ label, actions, back: { label: backLabel, actions: backActions } }];
  const compare = label => `Look, then press ${label} to compare.`;
  const airOf = (id, on) => update("AmbientLight", id, { "flags.penumbra.volumes.enabled": on });
  const airOff = id => flip("Turn the air off", [airOf(id, false)], "Turn the air on", [airOf(id, true)]);
  const AT_LAMP = pan(6.5, 6, 0.9), AT_SPOT = pan(19, 6, 0.9);
  const raysTint = tint => update("AmbientLight", "spot", { "flags.penumbra.volumes.rays.tint": tint });
  const lampAndSpot = {
    key: "lamp-and-spot", title: "Air round a lamp and in a spotlight's beam", data: sceneData(26, 12),
    make: async scene => {
      await scene.createEmbeddedDocuments("Wall", [wall(13, 0, 13, 12), ...pillar(8.5, 5), ...pillar(21.5, 6.5)]);
      await scene.createEmbeddedDocuments("Token", [viewer(9, 9.5), token("A", 4, 9), token("B", 15, 8)]);
      await scene.createEmbeddedDocuments("AmbientLight", [{
        name: "Lamp", x: sq(6), y: sq(6), elevation: 5, walls: true, config: { dim: 30, bright: 15, color: "#ffcf8a", alpha: 0.4 },
        flags: { penumbra: { volumes: air }, "guided-test": { id: "lamp" } }
      }]);
      const pair = await api.spot.createSpotlight({ x: sq(16), y: sq(3), targetX: sq(20), targetY: sq(7), color: "#9fd0ff", alpha: 0.4 });
      const source = pair.find(l => l.flags.penumbra.spot.role === "source");
      await source.update({ name: "Spotlight", "flags.guided-test.id": "spot", "flags.penumbra.volumes": air });
    },
    baseline: [saved("lamp"), saved("spot"), see(9, 9.5)],
    steps: [
      {
        title: "Rays, motes and mist round a lamp", conditions: `The warm lamp on the left has rays, motes and mist on. ${VIEW}`, you: compare("Turn the air off"),
        expect: "Round the lamp, pale shafts run out, small bright specks drift and a soft haze lies over the lit floor.",
        pass: "All three show, and they move.",
        fail: "Any of the three is missing, or nothing moves.",
        setup: [...features, AT_LAMP], press: airOff("lamp")
      },
      {
        title: "The air stays out of the pillar's shadow", conditions: "The warm lamp has rays, motes and mist on.", you: compare("Turn the air off"),
        expect: "The pillar's shadow, to the right of the lamp, has no shafts, specks or haze in it.",
        pass: "The shadow is dark and clear.",
        fail: "Shafts, specks or haze show inside the shadow.",
        setup: [...features, AT_LAMP], press: airOff("lamp")
      },
      {
        title: "A slider changes the air while you drag", conditions: "The warm lamp's Ray Brightness is 1.",
        you: `${openTab} Drag Ray Brightness slowly to 0 and back to 1, without letting go until the end.`,
        expect: "The shafts round the lamp fade out and come back as you drag.",
        pass: "They keep in step with the slider.",
        fail: "The shafts change only when you let go, or not at all.",
        setup: [...features, AT_LAMP]
      },
      {
        title: "Preview off shows the saved air", conditions: "The warm lamp's Mist Brightness is 1.",
        you: `${openTab} Drag Mist Brightness to 5, then untick Preview at the foot of the sheet. Tick it again, then close the sheet without saving.`,
        expect: "The haze round the lamp thickens at 5, thins with Preview off and thickens again with Preview on.",
        pass: "The haze follows each step, and is as it was once the sheet is closed.",
        fail: "The haze stays thick with Preview off or after the sheet is closed.",
        setup: [...features, AT_LAMP]
      },
      {
        title: "A spotlight's beam shows in the air", conditions: "The blue spotlight on the right has rays, motes and mist on, and the Player POV token stands on its side of the wall.", you: compare("Turn the air off"),
        expect: "A pale blue shaft runs from the spotlight, at the top left, into its pool.",
        pass: "The shaft is narrow at the light and wider at the pool, with specks and haze in it.",
        fail: "There is no shaft, or the air is a round patch centred on the light.",
        setup: [...features, see(17, 9), AT_SPOT], press: airOff("spot")
      },
      {
        title: "A tint colours one kind of air", conditions: "The blue spotlight's rays have a red tint, and its motes and mist have none.", you: compare("Remove the red tint"),
        expect: "The shaft from the spotlight is red, and the haze round it is blue.",
        pass: "The shaft is red and the haze is still blue.",
        fail: "The shaft is still blue, or the haze has turned red too.",
        setup: [...features, raysTint("#ff3030"), see(17, 9), AT_SPOT], press: flip("Remove the red tint", [raysTint(null)], "Tint the rays red", [raysTint("#ff3030")])
      }
    ]
  };

  const AT_SUN = pan(8, 6, 0.9);
  const fan = degrees => update("AmbientLight", "sun", { "flags.penumbra.volumes.fan": degrees });
  const sun = {
    key: "sun", title: "Air under a directional light", data: sceneData(16, 12),
    make: async scene => {
      await scene.createEmbeddedDocuments("Wall", box(7, 5, 9, 7));
      await scene.createEmbeddedDocuments("Token", [viewer(11, 9), token("A", 4, 3)]);
      const light = await api.directional.create({ scene, x: sq(3), y: sq(2), rotation: 45, altitude: 40, epoch: 0 });
      await light.update({ name: "Directional light", "config.color": "#ffe2b0", "config.alpha": 0.4, "flags.guided-test.id": "sun", "flags.penumbra.volumes": air });
    },
    baseline: [saved("sun"), see(11, 9)],
    steps: [
      {
        title: "Rays, motes and mist under a directional light", conditions: `One directional light shines over a block, with rays, motes and mist on. ${VIEW}`, you: compare("Turn the air off"),
        expect: "Shafts slant across the lit floor in one direction, specks drift and haze lies over it, and the block's shadow has none.",
        pass: "All three show on the lit floor, and the shadow is clear.",
        fail: "Any of the three is missing from the lit floor, or the air shows inside the shadow.",
        setup: [...features, AT_SUN], press: airOff("sun")
      },
      {
        title: "Ray Fan spreads the shafts", conditions: "The light's Ray Fan is 100.", you: compare("Set Ray Fan back to 2"),
        expect: "The shafts across the lit floor spread apart like a fan.",
        pass: "They spread apart, where Ray Fan 2 has them side by side.",
        fail: "They run side by side.",
        setup: [...features, fan(100), AT_SUN], press: flip("Set Ray Fan back to 2", [fan(2)], "Set Ray Fan to 100", [fan(100)])
      }
    ]
  };

  const settings = ["softShadows.enabled", "spot.enabled", "directional.enabled", "volumes.enabled", "general.quality"];
  return guided.api.build({
    test, scenes: [lampAndSpot, sun],
    report: { modules: ["penumbra", "wall-profile"], settings: settings.map(key => `penumbra.${key}`), calls: ["penumbra:status", "penumbra:volumes.diagnose"] }
  });
})();
