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
        title: "The shadow has a soft edge", did: `Opened a scene with one lamp and one pillar. The mist is off. ${VIEW}`, you: compare("Turn the lamp's soft shadows off"),
        look: "The pillar's soft shadow, running down and to the right. The hard wedge running up and to the left is what the Player POV token cannot see.",
        pass: "The shadow's two sides are blurred, and the blur gets wider further from the pillar.",
        fail: "Either side is an evenly soft line (the 8-pixel Foundry blur), or the blur is as wide at the pillar as at the far end.",
        setup: [...features(), mistOf("lamp", false), pan(6.8, 5.8, 1.1)], press: SOFT_OFF
      },
      {
        title: "Mist fades out across the soft edge", did: "Switched the lamp's mist on: a drifting pale-blue haze.", you: compare("Turn the mist off"),
        look: "The same shadow, from its blurred side to its dark middle.",
        pass: "The blue haze thins out across the blurred side, and the dark middle has none.",
        fail: "Blue haze drifts in the dark middle, or it stops at a sharp line inside the blur.",
        setup: [...features(), pan(6.8, 5.8, 1.1)], press: mistOff("lamp")
      },
      {
        title: "Mist stops at the shadow's edge", did: "Switched soft shadows off for this lamp.", you: compare("Turn the lamp's soft shadows on"),
        look: "The two sides of the shadow. Each now shows a soft line (the 8-pixel Foundry blur).",
        pass: "The soft line is equally narrow all along each side, and the blue haze fades out with the light.",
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
      title: "Mist stays out of the shadow", did: `Opened a scene with one directional light, blue mist and one pillar. ${VIEW}`, you: compare("Turn the mist off"),
      look: "The middle of the pillar's grey shadow, running down and to the left.",
      pass: "The middle of the shadow has no blue haze, while haze drifts over the ground on both sides of it.",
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
      await scene.createEmbeddedDocuments("Token", [{ ...token("Torch bearer", 3, 3), light: { dim: 25, bright: 12, color: "#ffb060", alpha: 0.4 } }, viewer(9, 8)]);
    },
    baseline: [door(CLOSED), see(9, 8)],
    steps: [
      {
        title: "Shut door", did: "Opened a room cut in two by a wall with a door. A lamp, a blue spotlight and a torch bearer stand north of the wall. The door is shut. You look through the Player POV token, south of the wall, which has no darkvision.", you: "Look while the door is shut. Open the door lets the light in, and Shut the door stops it again.",
        look: "The floor south of the wall.",
        pass: "With the door shut, the whole south half is black.",
        fail: "Any light shows south of the shut door.",
        setup: [...features(), AT_DOOR], press: OPEN_DOOR
      },
      {
        title: "Opening door", did: "Shut the door.", you: "Press Open the door and watch it for four seconds.",
        look: "The floor on the far side of the moving panel, south of the wall.",
        pass: "Light comes in only through the gap: the floor behind the panel stays dark, and its edge turns with the panel.",
        fail: "Light shines through the panel, or the lit floor jumps when the door starts or stops.",
        setup: [...features(), AT_DOOR], press: OPEN_DOOR
      },
      {
        title: "Closing door", did: "Opened the door.", you: "Wait until the door stands open, four seconds. Press Shut the door and watch it.",
        look: "The floor south of the doorway in the last half second before the door is shut.",
        pass: "The light narrows with the gap and is gone as the gap closes.",
        fail: "A faint glow stays on the floor while the door is all but shut, then goes out at once when it stops. This is issue #14, open when this check was written.",
        setup: [...features(), door(OPEN), AT_DOOR], press: SHUT_DOOR
      }
    ]
  };

  const globalScene = {
    key: "global", title: "Global light", data: { ...sceneData(14, 11), environment: { darknessLevel: 0, globalLight: { enabled: true } } },
    make: scene => place(scene, { walls: [wall(7.5, 1, 7.5, 9), ...pillar(9, 5)], drawings: [drawn(7.45, 1, 0.1, 8), drawn(9, 5, 1, 1)], tokens: [viewer(7, 9.5), token("A", 4, 4)] }),
    baseline: [see(7, 9.5)],
    steps: [
      {
        title: "Global light casts no shadow", did: `Opened a scene lit by Foundry's global light alone, with a wall and a pillar in it, both drawn in outline. The Player POV token stands in line with the wall. ${VIEW}`,
        look: "The floor on both sides of the wall and round the pillar.",
        pass: "The floor is equally bright everywhere that token sees, on both sides of the wall. The one black wedge, behind the pillar, is hard-edged: what the Player POV token cannot see.",
        fail: "One side is darker, or a soft or grey shadow leaves the wall or the pillar.",
        setup: [...features(), pan(5.5, 5)]
      },
      {
        title: "Nothing failed under global light", did: "Left the scene as it was.", you: "Press the button.",
        look: "The line under the button.",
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
        title: "A beam with Spot on", did: `Opened a scene with one pink spotlight, at the mark “Light”, aimed up and to the right at “Target”. ${VIEW}`,
        look: "The floor to the left of “Light”.",
        pass: "It is black: all the pink light falls on the side of “Target”.",
        fail: "Pink light falls to the left of “Light” too.",
        setup: [...features(), AT_SPOT]
      },
      {
        title: "A round lamp with Spot off", did: "Switched the Spot feature off for the world and reloaded the page.",
        look: "The floor to the left of “Light”.",
        pass: "It is lit pink: the light is now a round pool with “Light” at its centre.",
        fail: "It is still black, or the pool is not centred on “Light”.",
        setup: [...features("spot"), AT_SPOT]
      },
      {
        title: "Its mist is round too", did: "Switched the light's blue mist on, with Spot still off.", you: compare("Turn the mist off"),
        look: "The air to the left of “Light”.",
        pass: "Blue haze drifts there as it does on the right.",
        fail: "The haze lies only on the side of “Target”, in the shape of the old beam.",
        setup: [...features("spot"), mistOf("spot", true), AT_SPOT], press: mistOff("spot")
      },
      {
        title: "Its target gives no light", did: "Switched the spotlight itself off, with Spot still off. Its target stays on the map.", you: compare("Turn the spotlight on"),
        look: "The floor round the mark “Target”.",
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
        title: "Parallel shadows with Directional on", did: `Opened a scene with one directional light and two pillars. ${VIEW}`,
        look: "The grey shadows of the two pillars.",
        pass: "Both run down and to the left, parallel, and neither gets wider with distance.",
        fail: "They point different ways, or fan out like a lamp's shadows.",
        setup: [...features(), AT_SUN]
      },
      {
        title: "A lamp's shadow with Directional off", did: "Switched the Directional feature off for the world and reloaded the page.",
        look: "The shadow of the lower pillar.",
        pass: "It points away from “Light”, down and to the right, and gets wider with distance.",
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
        title: "Panning keeps up its pace", did: "Opened a hall of forty lamps.", you: "Press Pan the view and leave the mouse alone for two and a half seconds while the view pans itself.",
        look: "The line under the button.",
        pass: "It reads 55 frames a second or more.",
        fail: "It reads fewer than 55.",
        setup: [...features(), pan(10, 5, 0.7)],
        run: [{ label: "Pan the view", js: `${panHall}return \`\${Math.round(times.length / ${PAN_SECONDS})} frames a second\`;` }]
      },
      {
        title: "Panning redraws no shadow", did: "Left the hall as it was.", you: "Press Pan and count and leave the mouse alone for two and a half seconds while the view pans itself.",
        look: "The line under the button.",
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
