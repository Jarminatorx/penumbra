// Penumbra – Step 6 guided test: the checks that step 6 of docs/architecture.md left to make in Foundry, one scene for
// each subject. Build it with `npx foundry-test guide test/scenes/step-6-check-macro.js` (`--only <key>` builds one scene
// again), or run it as GM in a world with Guided Test on. The door scene needs Slow Doors and Wall Profile.
(async () => {
  const test = "Penumbra – Step 6";
  if (!game.user.isGM) return ui.notifications.warn(`${test}: GM only.`);
  const guided = game.modules.get("guided-test");
  if (!guided?.active) return ui.notifications.error(`${test}: needs the Guided Test module, which foundry-test installs in test worlds. Build it with npx foundry-test guide.`);
  if (!game.modules.get("penumbra")?.active) return ui.notifications.error(`${test}: Penumbra is off in this world.`);
  const api = game.modules.get("penumbra").api;
  // Spot and Directional start only on a reload; foundry-test reloads and runs the macro again when it answers reload.
  if (!api?.spot || !api?.directional) {
    for (const key of ["spot.enabled", "directional.enabled"]) await game.settings.set("penumbra", key, true);
    ui.notifications.warn(`${test}: switched Spot and Directional on. Reload, then run this again.`);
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
    tokenVision: false, fog: { exploration: false }, environment: { darknessLevel: 1, globalLight: dark }, flags: { penumbra: { bounce: { strength: 1 } } }
  });
  // Walls and light icons don't show on the token layer, so a scene draws the ones a check names.
  const drawn = (x, y, width, height) => ({ x: sq(x), y: sq(y), shape: { type: "r", width: sq(width), height: sq(height) }, strokeWidth: 4, strokeColor: "#ffffff", fillType: CONST.DRAWING_FILL_TYPES.SOLID, fillColor: "#000000", fillAlpha: 0.6, interface: true });
  const spot = (text, x, y) => ({ x: sq(x) - 60, y: sq(y) - 20, shape: { type: "r", width: 120, height: 40 }, strokeWidth: 0, fillType: 0, text: `✛ ${text}`, fontSize: 26, textColor: "#ffffff", interface: true });
  const place = async (scene, { walls = [], lights = [], drawings = [] }) => {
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
  // With one feature off, the rest stay on: each switch is a reload.
  const features = (off = null) => ["softShadows", "spot", "directional"].map(key => feature(key, key !== off));
  const gm = { do: "gm" };

  const mistScene = {
    key: "mist", title: "Mist round a lamp", data: sceneData(16, 11),
    make: scene => place(scene, { walls: pillar(8, 5), lights: [lamp("lamp", "Lamp", 7, 4, { volumes: mist, shadows: { bulb: 3 } })] }),
    baseline: [update("AmbientLight", "lamp", { "flags.penumbra.shadows.mode": "default", "flags.penumbra.volumes.enabled": true }), gm],
    steps: [
      {
        title: "The shadow has a soft edge", did: "Opened a scene with one lamp and one pillar. The mist is off.",
        look: "The pillar's shadow, running down and to the right.",
        pass: "The shadow's two sides are blurred, and the blur gets wider further from the pillar.",
        fail: "Either side is a crisp line, or the blur is as wide at the pillar as at the far end.",
        setup: [...features(), update("AmbientLight", "lamp", { "flags.penumbra.volumes.enabled": false }), pan(6.8, 5.8, 1.1)]
      },
      {
        title: "Mist fades out across the soft edge", did: "Switched the lamp's mist on: a drifting pale-blue haze.",
        look: "The same shadow, from its blurred side to its dark middle.",
        pass: "The blue haze thins out across the blurred side, and the dark middle has none.",
        fail: "Blue haze drifts in the dark middle, or it stops at a sharp line inside the blur.",
        setup: [...features(), pan(6.8, 5.8, 1.1)]
      },
      {
        title: "Mist stops at a hard edge", did: "Switched soft shadows off for this lamp.",
        look: "The two sides of the shadow, now crisp lines.",
        pass: "The blue haze stops exactly at each line.",
        fail: "Haze crosses a line into the shadow, or stops short and leaves a clear strip beside it.",
        setup: [...features(), update("AmbientLight", "lamp", { "flags.penumbra.shadows.mode": "off" }), pan(6.8, 5.8, 1.1)]
      }
    ]
  };

  const sunMist = {
    key: "sun-mist", title: "Mist under a directional light", data: sceneData(16, 11),
    make: async scene => {
      await place(scene, { walls: pillar(9, 4) });
      const sun = await api.directional.create({ scene, x: sq(3), y: sq(2), rotation: 45, altitude: 40, epoch: 0 });
      await sun.update({ name: "Directional light", "flags.guided-test.id": "sun", "flags.penumbra.volumes": mist });
    },
    baseline: [gm],
    steps: [{
      title: "Mist stays out of the shadow", did: "Opened a scene with one directional light, blue mist and one pillar.",
      look: "The middle of the pillar's shadow, running down and to the left.",
      pass: "The middle of the shadow has no blue haze, while haze drifts over the ground on both sides of it.",
      fail: "Blue haze drifts through the middle of the shadow, or there is no haze anywhere.",
      setup: [...features(), pan(6.5, 5.3, 1.1)]
    }]
  };

  const swing = "Watch the door for its eight seconds. Run again repeats the swing.";
  const still = "Wait until the door stands still, up to eight seconds, then look.";
  const door = ds => update("Wall", "door", { ds });
  const AT_DOOR = pan(4.5, 5.3);
  const doorScene = {
    key: "door", title: "Light at a moving door", data: sceneData(14, 12),
    make: async scene => {
      await place(scene, {
        walls: [...box(2, 1, 12, 10), wall(2, 5, 6, 5), wall(8, 5, 12, 5),
          wall(6, 5, 8, 5, { door: CONST.WALL_DOOR_TYPES.DOOR, ds: CLOSED, animation: { type: "swing", duration: 8000 }, ...mark("door") })],
        lights: [{ ...lamp("lamp", "Lamp on the floor north of the door", 5.5, 3), elevation: 0 }]
      });
      // Under the top of an 8 ft door panel: a higher light would pass over it.
      await spotlight({ x: sq(8.5), y: sq(2.5), targetX: sq(7.5), targetY: sq(4.5), elevation: 7, cone: 60, color: "#9fd0ff", alpha: 0.5 }, { name: "Spotlight north of the door" });
      await scene.createEmbeddedDocuments("Token", [{
        name: "Torch bearer", x: sq(3), y: sq(3), width: 1, height: 1, texture: { src: "icons/svg/mystery-man.svg" },
        sight: { enabled: false }, light: { dim: 25, bright: 12, color: "#ffb060", alpha: 0.4 }
      }]);
    },
    baseline: [door(CLOSED), gm],
    steps: [
      {
        title: "Shut door, soft shadows on", did: "Opened a room cut in two by a wall with a door. A lamp, a blue spotlight and a torch bearer stand north of the wall. The door is shut.", you: still,
        look: "The floor south of the wall.",
        pass: "The whole south half is black.",
        fail: "Any light shows south of the wall.",
        setup: [...features(), AT_DOOR]
      },
      {
        title: "Opening door, soft shadows on", did: "Shut the door, then started to open it.", you: swing,
        look: "The floor on the far side of the moving panel, south of the wall.",
        pass: "Light comes in only through the gap: the floor behind the panel stays dark, and its edge turns with the panel.",
        fail: "Light shines through the panel, or the lit floor jumps when the door starts or stops.",
        setup: [...features(), door(OPEN), AT_DOOR], hold: 11
      },
      {
        title: "Closing door, soft shadows on", did: "Opened the door, waited for it, then started to shut it.", you: "Wait for the door to open, then watch it shut: sixteen seconds in all. Run again repeats it.",
        look: "The floor south of the doorway in the last second before the door is shut.",
        pass: "The light narrows with the gap and is gone as the gap closes.",
        fail: "A faint glow stays on the floor while the door is all but shut, then goes out at once when it stops. This is issue #14, open when this check was written.",
        setup: [...features(), door(OPEN), door(CLOSED), AT_DOOR], hold: 11
      },
      {
        title: "Shut door, soft shadows off", did: "Switched the Soft Shadows feature off for the world and reloaded the page. The door is shut.", you: still,
        look: "The floor south of the wall.",
        pass: "The whole south half is black.",
        fail: "Any light shows south of the wall.",
        setup: [...features("softShadows"), AT_DOOR]
      },
      {
        title: "Opening door, soft shadows off", did: "Started to open the door, with the Soft Shadows feature still off.", you: swing,
        look: "The floor on the far side of the moving panel, south of the wall.",
        pass: "Light comes in only through the gap: the floor behind the panel stays dark, now with a crisp edge that turns with the panel.",
        fail: "Light shines through the panel onto the floor behind it.",
        setup: [...features("softShadows"), door(OPEN), AT_DOOR], hold: 11
      }
    ]
  };

  const globalScene = {
    key: "global", title: "Global light", data: { ...sceneData(14, 11), environment: { darknessLevel: 0, globalLight: { enabled: true } } },
    make: scene => place(scene, { walls: [wall(7.5, 1, 7.5, 9), ...pillar(9, 5)], drawings: [drawn(7.45, 1, 0.1, 8), drawn(9, 5, 1, 1)] }),
    baseline: [gm],
    steps: [
      {
        title: "Global light casts no shadow", did: "Opened a scene lit by Foundry's global light alone, with a wall and a pillar in it, both drawn in outline.",
        look: "The floor on both sides of the wall and round the pillar.",
        pass: "The floor is equally bright everywhere.",
        fail: "One side is darker, or a shadow leaves the wall or the pillar.",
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
      await place(scene, { walls: pillar(9.5, 4.5), drawings: [spot("Light", 6.5, 5), spot("Target", 9, 3.4)] });
      const { target } = await spotlight({ x: sq(6.5), y: sq(5), targetX: sq(9), targetY: sq(3.4), elevation: 20, cone: 45, color: "#ff9fd0", alpha: 0.5 },
        { name: "Spotlight", "flags.guided-test.id": "spot", "flags.penumbra.volumes": { ...mist, enabled: false } });
      await target.update({ "flags.guided-test.id": "target" });
    },
    baseline: [update("AmbientLight", "spot", { hidden: false, "flags.penumbra.volumes.enabled": false }), gm],
    steps: [
      {
        title: "A beam with Spot on", did: "Opened a scene with one pink spotlight, at the mark “Light”, aimed up and to the right at “Target”.",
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
        title: "Its mist is round too", did: "Switched the light's blue mist on, with Spot still off.",
        look: "The air to the left of “Light”.",
        pass: "Blue haze drifts there as it does on the right.",
        fail: "The haze lies only on the side of “Target”, in the shape of the old beam.",
        setup: [...features("spot"), update("AmbientLight", "spot", { "flags.penumbra.volumes.enabled": true }), AT_SPOT]
      },
      {
        title: "Its target gives no light", did: "Switched the spotlight itself off, with Spot still off. Its target stays on the map.",
        look: "The floor round the mark “Target”.",
        pass: "It is black.",
        fail: "A dim pool of light lies round “Target”.",
        setup: [...features("spot"), update("AmbientLight", "spot", { hidden: true }), AT_SPOT]
      }
    ]
  };

  const AT_SUN = pan(6.5, 5, 0.9);
  const sunScene = {
    key: "directional", title: "Directional light with its feature off", data: sceneData(17, 12),
    make: async scene => {
      await place(scene, { walls: [...pillar(9.5, 1.5), ...pillar(10.5, 6)], drawings: [spot("Light", 7.5, 4.5)] });
      const sun = await api.directional.create({ scene, x: sq(7.5), y: sq(4.5), rotation: 45, altitude: 40, epoch: 0 });
      // With Directional off it is a lamp; its own 10 ft would stop short of the pillars.
      await sun.update({ name: "Directional light", "config.dim": 30, "config.bright": 15, "flags.guided-test.id": "sun" });
    },
    baseline: [gm],
    steps: [
      {
        title: "Parallel shadows with Directional on", did: "Opened a scene with one directional light and two pillars.",
        look: "The shadows of the two pillars.",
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

  // Pans for five seconds with the page's own frames, so the numbers are what the GM sees.
  const panHall = `const soft = game.modules.get("penumbra").api.softShadows;
const home = { ...canvas.scene._viewPosition }, times = [];
soft.resetPerf();
const start = performance.now();
for (let now = start; now - start < 5000;) {
  canvas.pan({ x: home.x + 300 * Math.sin((now - start) / 500), y: home.y, scale: home.scale });
  const next = await new Promise(requestAnimationFrame);
  times.push(next - now);
  now = next;
}
const drawn = Math.round(soft.perf().masks.drawnPerSec * 5);
canvas.pan(home);
`;
  const hallScene = {
    key: "hall", title: "Forty lamps", data: sceneData(24, 11),
    make: scene => {
      const walls = box(2, 1, 22, 9), lights = [];
      for (let x = 4; x < 22; x += 4) for (let y = 3; y < 9; y += 3) walls.push(...pillar(x - 0.5, y - 0.5));
      for (let x = 3; x < 22; x += 2) for (let y = 2; y < 9; y += 2) lights.push(lamp(`hall${lights.length}`, "Hall lamp", x, y, {}, { dim: 15, bright: 8 }));
      return place(scene, { walls, lights });
    },
    baseline: [gm],
    steps: [
      {
        title: "Panning keeps up its pace", did: "Opened a hall of forty lamps.", you: "Press the button and leave the mouse alone for five seconds while the view pans itself.",
        look: "The line under the button.",
        pass: "It reads 55 frames a second or more.",
        fail: "It reads fewer than 55.",
        setup: [...features(), pan(10, 5, 0.7)],
        run: [{ label: "Pan for five seconds", js: `${panHall}return \`\${Math.round(times.length / 5)} frames a second\`;` }]
      },
      {
        title: "Panning redraws no shadow", did: "Left the hall as it was.", you: "Press the button and leave the mouse alone for five seconds while the view pans itself.",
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
