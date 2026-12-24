// Penumbra – Lights and shadows guided test, one scene for each subject. Build it with
// `npx foundry-test guide test/scenes/lights-and-shadows-check-macro.js` (`--only <key>` builds one scene again), or run it
// as GM in a world with Guided Test on. The door scene needs Slow Doors and Wall Profile.
(async () => {
  const test = "Penumbra – Lights and shadows";
  if (!game.user.isGM) return ui.notifications.warn(`${test}: GM only.`);
  const guided = game.modules.get("guided-test");
  if (!guided?.active) return ui.notifications.error(`${test}: needs the Guided Test module, which foundry-test installs in test worlds. Build it with npx foundry-test guide.`);
  if (!game.modules.get("penumbra")?.active) return ui.notifications.error(`${test}: Penumbra is off in this world.`);
  const api = game.modules.get("penumbra").api;
  // These start only on a reload; foundry-test reloads and runs the macro again when it answers reload.
  if (!api?.softShadows || !api?.spot || !api?.directional) {
    for (const key of ["softShadows.enabled", "spot.enabled", "directional.enabled"]) await game.settings.set("penumbra", key, true);
    ui.notifications.warn(`${test}: switched Soft Shadows, Spot and Directional on. Reload, then run this again.`);
    return { reload: true };
  }
  const wallProfile = game.modules.get("wall-profile")?.api;
  if (!wallProfile) ui.notifications.warn(`${test}: Wall Profile is off, so the door has no panels to stop light.`);
  if (!game.modules.get("slow-doors")?.active) ui.notifications.warn(`${test}: Slow Doors is off, so the door has no moving panels.`);

  const g = 100, sq = n => n * g;
  const S = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES, M = CONST.WALL_MOVEMENT_TYPES ?? S;
  const CLOSED = CONST.WALL_DOOR_STATES.CLOSED, OPEN = CONST.WALL_DOOR_STATES.OPEN;
  // A fresh object for each wall: a door's mark is merged into its flags.
  const bounds = () => (wallProfile ? foundry.utils.expandObject(wallProfile.wallBoundsUpdate(0, 1000)) : {});
  const mark = id => ({ flags: { "guided-test": { id } } });
  const wall = (x0, y0, x1, y1, extra = {}) =>
    foundry.utils.mergeObject({ c: [sq(x0), sq(y0), sq(x1), sq(y1)], move: M.NORMAL, sight: S.NORMAL, light: S.NORMAL, sound: S.NORMAL, ...bounds() }, extra);
  const box = (x0, y0, x1, y1) => [wall(x0, y0, x1, y0), wall(x1, y0, x1, y1), wall(x1, y1, x0, y1), wall(x0, y1, x0, y0)];
  const pillar = (x, y) => box(x, y, x + 1, y + 1);

  const mist = { enabled: true, useDefaults: false, brightness: 1, falloff: "quadratic", distance: null, sourceBlur: 0.5, sourceGlow: 0.5, fan: 2,
    rays: { brightness: 0, density: 0.5, scale: 1, drift: 1, tint: null }, motes: { brightness: 0, density: 0.5, scale: 1, drift: 1, tint: null },
    mist: { brightness: 2, density: 0.8, scale: 1.5, drift: 1, tint: "#5fd0ff" } };
  const lamp = (id, name, x, y, flags = {}, config = {}) => ({
    name, x: sq(x), y: sq(y), elevation: 5, walls: true, config: { dim: 30, bright: 15, color: "#ffcf8a", alpha: 0.4, ...config }, flags: { penumbra: flags, "guided-test": { id } }
  });

  const dark = { enabled: false };
  const sceneData = (width, height) => ({
    width: sq(width), height: sq(height), padding: 0, grid: { size: g, distance: 5, units: "ft" },
    tokenVision: true, fog: { mode: CONST.FOG_EXPLORATION_MODES.DISABLED }, environment: { darknessLevel: 1, globalLight: dark }, flags: { penumbra: { bounce: { strength: 1 } } }
  });
  // Walls and light icons don't show on the token layer, so a scene draws the ones a check names.
  const drawn = (x, y, width, height) => ({ x: sq(x), y: sq(y), shape: { type: "r", width: sq(width), height: sq(height) }, strokeWidth: 4, strokeColor: "#ffffff", fillType: CONST.DRAWING_FILL_TYPES.SOLID, fillColor: "#000000", fillAlpha: 0.6, interface: true });
  const spot = (text, x, y) => ({ x: sq(x) - 60, y: sq(y) - 20, shape: { type: "r", width: 120, height: 40 }, strokeWidth: 0, strokeColor: "#ffffff", fillColor: "#ffffff", fillType: 0, text: `✛ ${text}`, fontSize: 26, textColor: "#ffffff", interface: true });
  // Penumbra is made for token vision: every check is seen through the Player POV, a token with no darkvision.
  const TOKEN_TINT = "#ff6a3d";
  const token = (name, x, y) => ({
    name, x: sq(x), y: sq(y), width: 1, height: 1, displayName: CONST.TOKEN_DISPLAY_MODES.ALWAYS, texture: { src: "icons/svg/mystery-man.svg", tint: TOKEN_TINT }, sight: { enabled: false }
  });
  const viewer = (x, y) => ({ ...token("Player POV", x, y), texture: { src: "icons/svg/eye.svg", tint: TOKEN_TINT }, sight: { enabled: true, range: 0 }, ...mark("viewer") });
  const see = (x, y) => ({ do: "viewer", id: "viewer", x: sq(x), y: sq(y) });
  const VIEW = "You look through the Player POV token, which has no darkvision: a hard black wedge behind a pillar or wall is what that token cannot see.";
  const place = async (scene, { walls = [], lights = [], drawings = [], tokens = [] }) => {
    if (tokens.length) await scene.createEmbeddedDocuments("Token", tokens);
    if (drawings.length) await scene.createEmbeddedDocuments("Drawing", drawings);
    if (walls.length) await scene.createEmbeddedDocuments("Wall", walls);
    if (lights.length) await scene.createEmbeddedDocuments("AmbientLight", lights);
  };
  const spotlight = async (options, changes) => {
    const pair = await api.spot.createSpotlight(options);
    const source = pair.find(l => l.flags.penumbra.spot.role === "source"), target = pair.find(l => l !== source);
    await source.update(changes);
    return { source, target };
  };

  const pan = (x, y, scale = 1) => ({ do: "pan", x: sq(x), y: sq(y), scale });
  const update = (type, id, changes) => ({ do: "update", type, id, changes });
  const feature = (key, on) => ({ do: "setting", key: `penumbra.${key}.enabled`, value: on, reload: true });
  // Soft Shadows stays on in every check: it is what Penumbra is for. Spot or Directional goes off in the checks of its absence.
  const features = (off = null) => ["softShadows", "spot", "directional"].map(key => feature(key, key !== off));

  const flip = (label, actions, backLabel, backActions) => [{ label, actions, back: { label: backLabel, actions: backActions } }];
  const compare = label => `Look, then press ${label} to compare.`;
  const lampShadows = mode => update("AmbientLight", "lamp", { "flags.penumbra.shadows.mode": mode });
  const mistOf = (id, on) => update("AmbientLight", id, { "flags.penumbra.volumes.enabled": on });
  const SOFT_OFF = flip("Turn the lamp's soft shadows off", [lampShadows("off")], "Turn the lamp's soft shadows on", [lampShadows("default")]);
  const SOFT_ON = flip("Turn the lamp's soft shadows on", [lampShadows("default")], "Turn the lamp's soft shadows off", [lampShadows("off")]);
  const mistOff = id => flip("Turn the mist off", [mistOf(id, false)], "Turn the mist on", [mistOf(id, true)]);
  const mistScene = {
    key: "mist", title: "Mist round a lamp", data: sceneData(16, 11),
    make: scene => place(scene, { walls: pillar(8, 5), lights: [lamp("lamp", "Lamp", 7, 4, { volumes: mist, shadows: { bulb: 3 } })], tokens: [viewer(10.5, 8.5), token("A", 11, 3)] }),
    baseline: [update("AmbientLight", "lamp", { "flags.penumbra.shadows.mode": "default", "flags.penumbra.volumes.enabled": true }), see(10.5, 8.5)],
    steps: [
      {
        title: "The shadow has a soft edge", conditions: `One lamp lights one pillar. Its soft shadows are on and its mist is off. ${VIEW}`, you: compare("Turn the lamp's soft shadows off"),
        expect: "The pillar's shadow, running down and to the right, has two blurred sides, and the blur gets wider further from the pillar.",
        pass: "Both sides are blurred, and the blur widens with distance.",
        fail: "Either side is an evenly soft line (the 8-pixel Foundry blur), or the blur is as wide at the pillar as at the far end.",
        setup: [...features(), mistOf("lamp", false), pan(6.8, 5.8, 1.1)], press: SOFT_OFF
      },
      {
        title: "Mist fades out across the soft edge", conditions: "The lamp's soft shadows are on, and so is its mist: a drifting pale-blue haze.", you: compare("Turn the mist off"),
        expect: "The blue haze thins out across the blurred side of the pillar's shadow, and the shadow's dark middle has none.",
        pass: "The haze thins out gradually, and the dark middle is clear.",
        fail: "Blue haze drifts in the dark middle, or it stops at a sharp line inside the blur.",
        setup: [...features(), pan(6.8, 5.8, 1.1)], press: mistOff("lamp")
      },
      {
        title: "Mist stops at the shadow's edge", conditions: "The lamp's mist is on. Its soft shadows are off, so the pillar's shadow has the 8-pixel Foundry blur.", you: compare("Turn the lamp's soft shadows on"),
        expect: "Each side of the pillar's shadow is a soft line of even width, and the blue haze fades out with the light.",
        pass: "Both lines are narrow all along, and the haze fades out with the light.",
        fail: "A thin blue line runs along the dark side of the soft line, haze carries on past it, or a clear strip lies beside it.",
        setup: [...features(), lampShadows("off"), pan(6.8, 5.8, 1.1)], press: SOFT_ON
      }
    ]
  };

  const sunMist = {
    key: "sun-mist", title: "Mist under a directional light", data: sceneData(16, 11),
    make: async scene => {
      await place(scene, { walls: pillar(9, 4), tokens: [viewer(11, 8), token("A", 5, 3)] });
      const sun = await api.directional.create({ scene, x: sq(3), y: sq(2), rotation: 45, altitude: 40, epoch: 0 });
      await sun.update({ name: "Directional light", "flags.guided-test.id": "sun", "flags.penumbra.volumes": mist });
    },
    baseline: [mistOf("sun", true), see(11, 8)],
    steps: [{
      title: "Mist stays out of the shadow", conditions: `One directional light with blue mist shines on one pillar. ${VIEW}`, you: compare("Turn the mist off"),
      expect: "The middle of the pillar's grey shadow, running down and to the left, has no blue haze.",
      pass: "The middle is clear, while haze drifts over the ground on both sides of the shadow.",
      fail: "Blue haze drifts through the middle of the shadow, or there is no haze anywhere.",
      setup: [...features(), pan(6.5, 5.3, 1.1)], press: mistOff("sun")
    }]
  };

  const door = ds => update("Wall", "door", { ds });
  const OPEN_DOOR = flip("Open the door", [door(OPEN)], "Shut the door", [door(CLOSED)]);
  const SHUT_DOOR = flip("Shut the door", [door(CLOSED)], "Open the door", [door(OPEN)]);
  const AT_DOOR = pan(4.5, 5.3);
  const doorScene = {
    key: "door", title: "Light at a moving door", data: sceneData(14, 12),
    make: async scene => {
      await place(scene, {
        walls: [...box(2, 1, 12, 10), wall(2, 5, 6, 5), wall(8, 5, 12, 5),
          wall(6, 5, 8, 5, { door: CONST.WALL_DOOR_TYPES.DOOR, ds: CLOSED, animation: { type: "swing", duration: 4000 }, ...mark("door") })],
        lights: [{ ...lamp("lamp", "Lamp on the floor north of the door", 5.5, 3), elevation: 0 }]
      });
      // Under the top of an 8 ft door panel: a higher light would pass over it.
      await spotlight({ x: sq(8.5), y: sq(2.5), targetX: sq(7.5), targetY: sq(4.5), elevation: 7, cone: 60, color: "#9fd0ff", alpha: 0.5 }, { name: "Spotlight north of the door" });
      await scene.createEmbeddedDocuments("Token", [{ ...token("Torch bearer", 3, 3), light: { dim: 25, bright: 12, color: "#ffb060", alpha: 0.4 } }, viewer(9, 8), token("B", 8, 6.5)]);
    },
    baseline: [door(CLOSED), see(9, 8)],
    steps: [
      {
        title: "Shut door", conditions: "A lamp, a blue spotlight and a torch bearer stand north of the wall, and the door in it is shut. You look through the Player POV token, south of the wall, which has no darkvision.", you: "Look while the door is shut. Open the door lets the light in, and Shut the door stops it again.",
        expect: "The floor south of the wall is black while the door is shut.",
        pass: "The whole south half is black.",
        fail: "Any light shows south of the shut door.",
        setup: [...features(), AT_DOOR], press: OPEN_DOOR
      },
      {
        title: "Opening door", conditions: "The door is shut, and all the lights are north of the wall.", you: "Press Open the door and watch it for four seconds.",
        expect: "As the door opens, light reaches the floor south of the wall only through the gap.",
        pass: "The floor behind the panel stays dark, and its edge turns with the panel.",
        fail: "Light shines through the panel, or the lit floor jumps when the door starts or stops.",
        setup: [...features(), AT_DOOR], press: OPEN_DOOR
      },
      {
        title: "Closing door", conditions: "The door is open, and all the lights are north of the wall.", you: "Wait until the door stands open, four seconds. Press Shut the door and watch it.",
        expect: "The light on the floor south of the doorway narrows with the gap and is gone as the gap closes.",
        pass: "No glow stays in the last half second before the door is shut.",
        fail: "A faint glow stays on the floor while the door is all but shut, then goes out at once when it stops. This is issue #14, open when this check was written.",
        setup: [...features(), door(OPEN), AT_DOOR], press: SHUT_DOOR
      },
      {
        title: "A token behind an opening door stays hidden", conditions: "The door is shut, and token B stands in the dark just south of it. The lamp north of the wall is at 0 ft. Bounce is off for this scene.", you: "Press Open the door and watch where token B stands, under the right half of the door.",
        expect: "Token B is hidden while the door is shut, and shows only once the lamp's light on the floor reaches it.",
        pass: "B is still hidden as the door starts to open, and appears together with the light.",
        fail: "B appears on the dark floor as soon as the door starts to move.",
        setup: [...features(), { do: "scene", changes: { "flags.penumbra.bounce": { directional: "off", point: "off", spot: "off" } } }, AT_DOOR], press: OPEN_DOOR
      }
    ]
  };

  const globalScene = {
    key: "global", title: "Global light", data: { ...sceneData(14, 11), environment: { darknessLevel: 0, globalLight: { enabled: true } } },
    make: scene => place(scene, { walls: [wall(7.5, 1, 7.5, 9), ...pillar(9, 5)], drawings: [drawn(7.45, 1, 0.1, 8), drawn(9, 5, 1, 1)], tokens: [viewer(7, 9.5), token("A", 4, 4)] }),
    baseline: [see(7, 9.5)],
    steps: [
      {
        title: "Global light casts no shadow", conditions: `Foundry's global light is the only light, a wall and a pillar are drawn in outline, and the Player POV token stands in line with the wall. ${VIEW}`,
        expect: "The floor is equally bright on both sides of the wall and round the pillar, everywhere the token sees.",
        pass: "The floor is even, and the one black wedge, behind the pillar, is hard-edged: what the Player POV token cannot see.",
        fail: "One side is darker, or a soft or grey shadow leaves the wall or the pillar.",
        setup: [...features(), pan(5.5, 5)]
      },
      {
        title: "Nothing failed under global light", conditions: "Foundry's global light is the only light.", you: "Press the button.",
        expect: "Penumbra's count reads “0 failures”.",
        pass: "It reads “0 failures”.",
        fail: "It lists one or more failures.",
        setup: [...features(), pan(5.5, 5)],
        run: [{ label: "Read Penumbra's failures", js: 'const failed = game.modules.get("penumbra").api.status().failures;\nreturn [`${failed.length} failures`, ...failed.map(f => f.message)].join("\\n");' }]
      }
    ]
  };

  const AT_SPOT = pan(5.5, 5);
  const spotScene = {
    key: "spot", title: "Spotlight with its feature off", data: sceneData(16, 11),
    make: async scene => {
      await place(scene, { walls: pillar(9.5, 4.5), drawings: [spot("Light", 6.5, 5), spot("Target", 9, 3.4)], tokens: [viewer(7, 8), token("A", 3.5, 4.5)] });
      const { target } = await spotlight({ x: sq(6.5), y: sq(5), targetX: sq(9), targetY: sq(3.4), elevation: 20, cone: 45, color: "#ff9fd0", alpha: 0.5 },
        { name: "Spotlight", "flags.guided-test.id": "spot", "flags.penumbra.volumes": { ...mist, enabled: false } });
      await target.update({ "flags.guided-test.id": "target" });
    },
    baseline: [update("AmbientLight", "spot", { hidden: false, "flags.penumbra.volumes.enabled": false }), see(7, 8)],
    steps: [
      {
        title: "A beam with Spot on", conditions: `One pink spotlight at “Light” aims up and to the right at “Target”, and the Spot feature is on. ${VIEW}`,
        expect: "The floor to the left of “Light” is black.",
        pass: "All the pink light falls on the side of “Target”.",
        fail: "Pink light falls to the left of “Light” too.",
        setup: [...features(), AT_SPOT]
      },
      {
        title: "A round lamp with Spot off", conditions: "The Spot feature is off for the world, so Foundry draws the spotlight as a round lamp.",
        expect: "The floor to the left of “Light” is lit pink.",
        pass: "It is pink: the light is a round pool with “Light” at its centre.",
        fail: "It is still black, or the pool is not centred on “Light”.",
        setup: [...features("spot"), AT_SPOT]
      },
      {
        title: "Its mist is round too", conditions: "The Spot feature is off for the world, and the light's blue mist is on.", you: compare("Turn the mist off"),
        expect: "Blue haze drifts to the left of “Light” as it does to the right.",
        pass: "The haze lies on both sides of “Light”.",
        fail: "The haze lies only on the side of “Target”, in the shape of the old beam.",
        setup: [...features("spot"), mistOf("spot", true), AT_SPOT], press: mistOff("spot")
      },
      {
        title: "Its target gives no light", conditions: "The Spot feature is off for the world, and the spotlight itself is off. Its target stays on the map.", you: compare("Turn the spotlight on"),
        expect: "The floor round “Target” is black.",
        pass: "It is black.",
        fail: "A dim pool of light lies round “Target”.",
        setup: [...features("spot"), update("AmbientLight", "spot", { hidden: true }), AT_SPOT],
        press: flip("Turn the spotlight on", [update("AmbientLight", "spot", { hidden: false })], "Turn the spotlight off", [update("AmbientLight", "spot", { hidden: true })])
      }
    ]
  };

  const AT_SUN = pan(6.5, 5, 0.9);
  const sunScene = {
    key: "directional", title: "Directional light with its feature off", data: sceneData(17, 12),
    make: async scene => {
      await place(scene, { walls: [...pillar(9.5, 1.5), ...pillar(10.5, 6)], drawings: [spot("Light", 7.5, 4.5)], tokens: [viewer(5, 9), token("A", 4, 3)] });
      const sun = await api.directional.create({ scene, x: sq(7.5), y: sq(4.5), rotation: 45, altitude: 40, epoch: 0 });
      // With Directional off it is a lamp; its own 10 ft would stop short of the pillars.
      await sun.update({ name: "Directional light", "config.dim": 30, "config.bright": 15, "flags.guided-test.id": "sun" });
    },
    baseline: [see(5, 9)],
    steps: [
      {
        title: "Parallel shadows with Directional on", conditions: `One directional light shines on two pillars, and the Directional feature is on. ${VIEW}`,
        expect: "The grey shadows of the two pillars run down and to the left, parallel to each other.",
        pass: "They are parallel, and neither gets wider with distance.",
        fail: "They point different ways, or fan out like a lamp's shadows.",
        setup: [...features(), AT_SUN]
      },
      {
        title: "A lamp's shadow with Directional off", conditions: "The Directional feature is off for the world, so the light at “Light” is a lamp.",
        expect: "The lower pillar's shadow points away from “Light”, down and to the right, and gets wider with distance.",
        pass: "It points away from “Light” and widens.",
        fail: "It still runs down and to the left.",
        setup: [...features("directional"), AT_SUN]
      }
    ]
  };

  // Pans for PAN_SECONDS with the page's own frames, so the numbers are what the GM sees.
  const PAN_SECONDS = 2.5;
  const panHall = `const soft = game.modules.get("penumbra").api.softShadows;
const home = { ...canvas.scene._viewPosition }, times = [];
soft.resetPerf();
const start = performance.now();
for (let now = start; now - start < ${PAN_SECONDS * 1000};) {
  canvas.pan({ x: home.x + 300 * Math.sin((now - start) / 500), y: home.y, scale: home.scale });
  const next = await new Promise(requestAnimationFrame);
  times.push(next - now);
  now = next;
}
const drawn = Math.round(soft.perf().masks.drawnPerSec * ${PAN_SECONDS});
canvas.pan(home);
`;
  const hallScene = {
    key: "hall", title: "Forty lamps", data: sceneData(24, 11),
    make: scene => {
      const walls = box(2, 1, 22, 9), lights = [];
      for (let x = 4; x < 22; x += 4) for (let y = 3; y < 9; y += 3) walls.push(...pillar(x - 0.5, y - 0.5));
      for (let x = 3; x < 22; x += 2) for (let y = 2; y < 9; y += 2) lights.push(lamp(`hall${lights.length}`, "Hall lamp", x, y, {}, { dim: 15, bright: 8 }));
      return place(scene, { walls, lights, tokens: [viewer(12, 4.5), token("A", 8, 4.5)] });
    },
    baseline: [see(12, 4.5)],
    steps: [
      {
        title: "Panning keeps up its pace", conditions: "Forty lamps light the hall, and the view stands still.", you: "Press Pan the view and leave the mouse alone for two and a half seconds while the view pans itself.",
        expect: "The pan runs at 55 frames a second or more.",
        pass: "It reads 55 frames a second or more.",
        fail: "It reads fewer than 55.",
        setup: [...features(), pan(10, 5, 0.7)],
        run: [{ label: "Pan the view", js: `${panHall}return \`\${Math.round(times.length / ${PAN_SECONDS})} frames a second\`;` }]
      },
      {
        title: "Panning redraws no shadow", conditions: "Forty lamps light the hall, and the view stands still.", you: "Press Pan and count and leave the mouse alone for two and a half seconds while the view pans itself.",
        expect: "The count reads “0 shadow masks redrawn” after the pan.",
        pass: "It reads “0 shadow masks redrawn”.",
        fail: "It reads any other number.",
        setup: [...features(), pan(10, 5, 0.7)],
        run: [{ label: "Pan and count", js: `${panHall}return \`\${drawn} shadow masks redrawn\`;` }]
      }
    ]
  };

  const settings = ["softShadows.enabled", "spot.enabled", "directional.enabled", "volumes.enabled", "bounce.enabled", "general.quality"];
  return guided.api.build({
    test, scenes: [mistScene, sunMist, doorScene, globalScene, spotScene, sunScene, hallScene],
    report: { modules: ["penumbra", "wall-profile", "slow-doors"], settings: settings.map(key => `penumbra.${key}`), calls: ["penumbra:status", "penumbra:softShadows.diagnose"] }
  });
})();
