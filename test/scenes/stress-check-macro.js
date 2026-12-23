// Penumbra – Stress guided test: 3000 walls and timed runs, for speed. The walls follow Jar's "EWH Stress 3000" macro
// (../wall-profile/macros/stress-scene.js), drawn from a fixed seed so every copy is the same scene. Build it with
// `npx foundry-test guide test/scenes/stress-check-macro.js`, or run it as GM in a world with Guided Test on.
(async () => {
  const test = "Penumbra – Stress";
  if (!game.user.isGM) return ui.notifications.warn(`${test}: GM only.`);
  const guided = game.modules.get("guided-test");
  if (!guided?.active) return ui.notifications.error(`${test}: needs the Guided Test module, which foundry-test installs in test worlds. Build it with npx foundry-test guide.`);
  if (!game.modules.get("penumbra")?.active) return ui.notifications.error(`${test}: Penumbra is off in this world.`);
  const api = game.modules.get("penumbra").api;
  const FEATURES = ["softShadows", "spot", "directional", "bounce"];
  // These start only on a reload; foundry-test reloads and runs the macro again when it answers reload.
  if (FEATURES.some(key => !api?.[key])) {
    for (const key of FEATURES) await game.settings.set("penumbra", `${key}.enabled`, true);
    ui.notifications.warn(`${test}: switched Soft Shadows, Spot, Directional and Bounce on. Reload, then run this again.`);
    return { reload: true };
  }
  const wallProfile = game.modules.get("wall-profile")?.api;
  if (!wallProfile) return ui.notifications.error(`${test}: needs Wall Profile, which gives the walls their heights.`);

  const g = 100, sq = n => n * g, SIZE = sq(100), WALLS = 3000;
  const S = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES, M = CONST.WALL_MOVEMENT_TYPES ?? S;
  let seed = 3000;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const upTo = n => Math.round(random() * n);
  // 55% full height, 25% low, 10% raised off the floor, 10% tall with a top.
  const heights = () => {
    const kind = random();
    if (kind < 0.55) return [null, null];
    if (kind < 0.8) return [null, 2 + upTo(4)];
    if (kind < 0.9) return [8 + upTo(4), 18 + upTo(7)];
    return [null, 15 + upTo(15)];
  };
  const wall = () => {
    const x = random() * SIZE, y = random() * SIZE, angle = random() * Math.PI, length = 100 + random() * 400;
    const c = [x, y, x + Math.cos(angle) * length, y + Math.sin(angle) * length].map(v => Math.round(Math.clamp(v, 0, SIZE)));
    return { c, move: M.NORMAL, sight: S.NORMAL, light: S.NORMAL, sound: S.NORMAL, ...foundry.utils.expandObject(wallProfile.wallBoundsUpdate(...heights())) };
  };
  const token = (name, x, y, elevation) => ({
    name, x: sq(x), y: sq(y), elevation, width: 1, height: 1, displayName: CONST.TOKEN_DISPLAY_MODES.ALWAYS, texture: { src: "icons/svg/mystery-man.svg", tint: "#ff6a3d" }, sight: { enabled: true, range: 120 }
  });
  const lamp = (id, x, y, color) => ({
    name: id, x: sq(x), y: sq(y), elevation: 5, walls: true, config: { dim: 60, bright: 30, color, alpha: 0.4 }, flags: { "guided-test": { id } }
  });
  const START = [25, 50];

  const run = (label, ...names) => [{ label, js: `const { run } = await import("/modules/penumbra/checks/stress.js");\nreturn run(${names.map(name => `"${name}"`).join(", ")});` }];
  const WAIT = "Press the button, then leave Foundry's window in front and touch nothing until the figures show.";
  const features = FEATURES.map(key => ({ do: "setting", key: `penumbra.${key}.enabled`, value: true, reload: true }));
  const setup = [...features, { do: "pan", x: sq(35), y: sq(50), scale: 0.5 }];
  const CONDITIONS = "The scene has 3000 walls at mixed heights, a directional light, three lamps, a spotlight and 13 tokens. The Player POV token is selected.";

  const stress = {
    key: "walls", title: "3000 walls",
    data: {
      width: SIZE, height: SIZE, padding: 0, grid: { size: g, distance: 5, units: "ft" }, tokenVision: true,
      fog: { mode: CONST.FOG_EXPLORATION_MODES.INDIVIDUAL }, environment: { darknessLevel: 1, globalLight: { enabled: false } }
    },
    make: async scene => {
      const walls = Array.from({ length: WALLS }, wall);
      for (let i = 0; i < WALLS; i += 1000) await scene.createEmbeddedDocuments("Wall", walls.slice(i, i + 1000));
      await scene.createEmbeddedDocuments("Token", [
        // Unlimited sight, the most a token can ask of Foundry.
        { ...token("Player POV", ...START, 0), texture: { src: "icons/svg/eye.svg", tint: "#ff6a3d" }, sight: { enabled: true, range: null }, flags: { "guided-test": { id: "viewer" } } },
        ...[0, 0, 5, 5, 10, 10, 15, 15, 25, 25, 50, 50].map((elevation, i) => token(`T${i} ${elevation} ft`, upTo(98), upTo(98), elevation))
      ]);
      await scene.createEmbeddedDocuments("AmbientLight", [lamp("lamp1", 30, 45, "#ffcf8a"), lamp("lamp2", 42, 56, "#ff9a5a"), lamp("lamp3", 60, 40, "#9fd0ff")]);
      const sun = await api.directional.create({ scene, x: sq(20), y: sq(40), rotation: 45, altitude: 40, epoch: 0 });
      await sun.update({ name: "sun", "flags.guided-test.id": "sun" });
      const pair = await api.spot.createSpotlight({ x: sq(35), y: sq(58), targetX: sq(40), targetY: sq(62), color: "#c9b0ff", alpha: 0.4 });
      await pair.find(light => light.flags.penumbra.spot.role === "source").update({ name: "spot", "flags.guided-test.id": "spot" });
    },
    baseline: [{ do: "viewer", id: "viewer", x: sq(START[0]), y: sq(START[1]) }],
    steps: [
      {
        title: "Every timed test", conditions: CONDITIONS, you: `${WAIT} It takes about half a minute.`, expect: "Every line at the top of the figures says Passed.",
        pass: "Every line says Passed.", fail: "Any line says FAILED, or an error shows. The checks after this one run each test alone.",
        setup, run: run("Run every test")
      },
      {
        title: "Time to draw a frame", conditions: CONDITIONS, you: WAIT, expect: "A frame at rest takes under 16.7 ms, which 60 frames a second needs, with the graphics card's time counted.",
        pass: "The lines at the top of the figures say Passed.", fail: "A line says FAILED.",
        setup, run: run("Time the frames", "frames")
      },
      {
        title: "Time to rebuild lights", conditions: CONDITIONS, you: WAIT, expect: "No figure is well above the one under Before, the last run on this computer.",
        pass: "The figures are close to Before, and the line at the top says Passed.", fail: "The line says FAILED, or a figure has grown by more than a quarter on a computer doing nothing else.",
        setup, run: run("Time the lights", "rebuilds")
      },
      {
        title: "A token sliding 30 squares", conditions: CONDITIONS, you: WAIT, expect: "The Player POV token slides 30 squares without a stutter.",
        pass: "The slide has no stutter, and the lines at the top of the figures say Passed.", fail: "The slide stutters, or a line says FAILED.",
        setup, run: run("Slide the token", "slide")
      },
      {
        title: "Selecting and raising a token", conditions: CONDITIONS, you: WAIT, expect: "The lines at the top of the figures say Passed: no light is rebuilt that keeps its shape.",
        pass: "Every line says Passed.", fail: "A line says FAILED: lights were rebuilt for nothing.",
        setup, run: run("Select and raise the token", "select")
      }
    ]
  };

  return guided.api.build({
    test, scenes: [stress],
    report: { modules: ["penumbra", "wall-profile"], settings: [...FEATURES.map(key => `penumbra.${key}.enabled`), "penumbra.general.quality", "wall-profile.advancedLighting"], calls: ["penumbra:status"] }
  });
})();
