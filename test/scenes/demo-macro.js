// Penumbra – Demo scene (0.53.0). Paste into a Script macro and run it as GM. Run it again for a fresh copy.
// Needs Penumbra (Soft Shadows, Directional lights, Spotlights, Volumetrics, Bounce on) and Wall Profile for the
// heights and the token-height sight tricks. 40 × 30 squares (200 × 150 ft), dusk (darkness 0.55).
//
// The places:
//   Manor (north-east): a great hall with four pillars, windows (a 2 ft sill and a header from 9 ft: real openings,
//     light lands in a patch inside each) and a front door; a study (candle) and a gallery (spotlight on a stage with a
//     stained-glass slide and rays in the air) off it. Its walls have no top: a roofed building.
//   Garden (west): a 4 ft stone wall round a campfire (motes and smoke), a 3 ft fountain, gaps for gates.
//   Pergola: two beams 10–12 ft up between the garden and the manor door (light passes under them).
//   Ruins (south-west): broken walls 3–12 ft tall and a 15 ft column stump: short shadows by height.
//   Crypt (south-east): a sealed room (door shut) with a slow-breathing violet glow over a 4 ft sarcophagus.
//     Open the door to let its light and bounce spill out.
//   Outside: a street lamp by the front door. Over it all, a low warm evening light from the north-west.
//   A cool moonlight directional light is placed but hidden: show it (and hide the evening light) for night.
//
// Tokens (Wall Profile): select "Hero" (Token layer) to see as it does; its lantern follows it. Walk round:
//   "Halfling – 3 ft" crouches behind the garden wall's south side; "Goblin – 3 ft" behind the 12 ft ruin;
//   "Giant – 15 ft" stands over the 10 ft ruin (its head shows over it); "Butler" is inside the hall: walk Hero up to a
//   window and look in. Shadow Tint (a blue in the evening light's shade) needs Bounce Method: Simple.
(async () => {
  // Squares; [x, y]. Kinds of opening along a wall: door (shut), open (an open door), window (sill + header), gap.
  const T = { sill: 2, head: 9 };
  const LAYOUT = {
    cols: 40, rows: 30,
    // Lines: [from, to, top (ft, null = as tall as the sky), openings [[t0, t1] in squares along it, kind], bottom]
    lines: [
      // Manor: great hall 18–28 × 3–15.
      [[18, 3], [28, 3], null, [[2, 3.5, "window"], [6, 7.5, "window"]]],
      [[18, 3], [18, 15], null, [[1.5, 3, "window"], [5, 6, "door"], [8, 9.5, "window"]]],
      [[18, 15], [28, 15], null, [[4, 5, "open"]]],
      [[28, 3], [28, 15], null, [[2, 3, "open"], [8, 9, "open"]]],
      // Study 28–36 × 3–8 and gallery 28–36 × 8–15.
      [[28, 3], [36, 3], null, [[3, 4.5, "window"]]],
      [[36, 3], [36, 15], null, []],
      [[28, 8], [36, 8], null, [[4, 5, "door"]]],
      [[28, 15], [36, 15], null, []],
      // Garden wall 3–15 × 4–14, 4 ft, gates east and south.
      [[3, 4], [15, 4], 4, []],
      [[3, 4], [3, 14], 4, []],
      [[15, 4], [15, 14], 4, [[4, 6, "gap"]]],
      [[3, 14], [15, 14], 4, [[5, 7, "gap"]]],
      // Pergola beams, 10–12 ft up.
      [[15, 8], [18, 8], 12, [], 10],
      [[15, 10], [18, 10], 12, [], 10],
      // Ruins.
      [[3, 18], [8, 18], 10, []],
      [[3, 18], [3, 24], 6, []],
      [[3, 24], [6, 24], 3, []],
      [[10, 18], [14, 18], 12, []],
      [[14, 18], [14, 22], 8, []],
      [[11, 23], [14, 27], 5, []],
      // Crypt 20–34 × 19–27, sealed, door north.
      [[20, 19], [34, 19], null, [[6, 7, "door"]]],
      [[20, 19], [20, 27], null, []],
      [[34, 19], [34, 27], null, []],
      [[20, 27], [34, 27], null, []]
    ],
    // Blocks: [centre x, y, width, depth (squares), top (ft)].
    blocks: [[21, 7, 0.6, 0.6, null], [25, 7, 0.6, 0.6, null], [21, 11, 0.6, 0.6, null], [25, 11, 0.6, 0.6, null],
      [6.5, 6.5, 1, 1, 3], [8, 22, 1, 1, 15], [27, 24, 2, 1, 4]]
  };
  if (globalThis.__penumbraDemoDry) return globalThis.__penumbraDemoDry(LAYOUT, T);

  if (!game.user.isGM) return ui.notifications.warn("Demo scene: GM only.");
  const api = game.modules.get("penumbra")?.api;
  if (!api?.directional || !api?.spot) return ui.notifications.error("Demo scene: Penumbra's Directional lights and Spotlights must be on.");
  const wallProfile = game.modules.get("wall-profile")?.api;
  if (!wallProfile) ui.notifications.warn("Demo scene: Wall Profile isn't on: every wall counts as full height.");
  const tokenHeight = h => (wallProfile ? foundry.utils.expandObject(wallProfile.tokenHeightUpdate(h)) : {});
  const wallBounds = (bottom, top) => (wallProfile ? foundry.utils.expandObject(wallProfile.wallBoundsUpdate(bottom, top)) : {});
  const name = "Penumbra – Demo";
  for (const s of game.scenes.filter(s => s.name === name)) await s.delete();
  const g = 100, unit = 5;
  const scene = await Scene.create({
    name, width: LAYOUT.cols * g, height: LAYOUT.rows * g, padding: 0.1,
    grid: { size: g, distance: unit, units: "ft" }, backgroundColor: "#6e6656",
    tokenVision: true, fog: { exploration: false },
    environment: { darknessLevel: 0.55, globalLight: { enabled: false } }
  });
  await scene.view();
  await new Promise(r => setTimeout(r, 500));
  const ox = canvas.dimensions.sceneRect.x, oy = canvas.dimensions.sceneRect.y;
  const P = ([x, y]) => [ox + x * g, oy + y * g];
  const at = (x, y) => ({ x: ox + x * g, y: oy + y * g });

  // Walls.
  const S = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES, M = CONST.WALL_MOVEMENT_TYPES ?? S;
  const walls = [];
  const wall = (a, b, top, bottom = 0, extra = {}) => walls.push({
    c: [...P(a), ...P(b)], move: M.NORMAL, sight: S.NORMAL, light: S.NORMAL, sound: S.NORMAL, ...extra,
    ...(top === null && !bottom ? {} : wallBounds(bottom, top))
  });
  for (const [a, b, top, openings, bottom = 0] of LAYOUT.lines) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const pt = s => [a[0] + (b[0] - a[0]) * s / len, a[1] + (b[1] - a[1]) * s / len];
    let s = 0;
    for (const [t0, t1, kind] of [...openings].sort((p, q) => p[0] - q[0])) {
      if (t0 > s) wall(pt(s), pt(t0), top, bottom);
      if (kind === "window") { wall(pt(t0), pt(t1), T.sill); wall(pt(t0), pt(t1), top, T.head); }
      else if (kind === "door" || kind === "open") wall(pt(t0), pt(t1), top, bottom, { door: CONST.WALL_DOOR_TYPES.DOOR, ds: kind === "open" ? CONST.WALL_DOOR_STATES.OPEN : CONST.WALL_DOOR_STATES.CLOSED });
      s = t1;
    }
    if (s < len) wall(pt(s), b, top, bottom);
  }
  for (const [x, y, w, d, top] of LAYOUT.blocks) {
    const q = [[x - w / 2, y - d / 2], [x + w / 2, y - d / 2], [x + w / 2, y + d / 2], [x - w / 2, y + d / 2]];
    for (let i = 0; i < 4; i++) wall(q[i], q[(i + 1) % 4], top);
  }
  await scene.createEmbeddedDocuments("Wall", walls);

  // Lights.
  const vol = o => ({ enabled: true, useDefaults: false, brightness: 1, falloff: "quadratic", distance: null, sourceBlur: 0.5, sourceGlow: 0.5, fan: 2,
    rays: { brightness: 0, density: 0.5, scale: 1, drift: 1, tint: null }, motes: { brightness: 0, density: 0.5, scale: 1, drift: 1, tint: null },
    mist: { brightness: 0, density: 0.5, scale: 1, drift: 1, tint: null }, ...o });
  const anim = (type, speed, intensity) => ({ type, speed, intensity, reverse: false });
  const R = n => n * unit;   // squares → ft

  const evening = await api.directional.create({ ...at(4, 2), rotation: 315, altitude: 35, color: "#ffcf96", alpha: 0.45, luminosity: 0.6 });
  await evening?.update({ name: "Evening light", "flags.penumbra.shadows": { size: 1.5, tint: "#1e2c44" }, "flags.penumbra.bounce.mode": "on" });
  const moon = await api.directional.create({ ...at(36, 26), rotation: 135, altitude: 60, color: "#9fb8ff", alpha: 0.4, luminosity: 0.35 });
  await moon?.update({ name: "Moonlight (show for night)", hidden: true, "flags.penumbra.shadows.size": 0.5 });

  const spot = await api.spot.createSpotlight({ ...at(35.3, 9), elevation: 20, targetX: at(31.5, 12.5).x, targetY: at(31.5, 12.5).y, cone: 34, penumbra: 6, color: "#ff7ad9", alpha: 0.55, luminosity: 0.6 });
  const spotSrc = (Array.isArray(spot) ? spot : []).find(l => l?.flags?.penumbra?.spot?.role === "source");
  await spotSrc?.update({ name: "Stage spotlight", flags: { penumbra: { gobo: { image: "stained", strength: 1, bulbBlur: 0.5 }, shadows: { bulb: 0.4 },
    volumes: vol({ rays: { brightness: 1.4, density: 0.5, scale: 1, drift: 1, tint: null }, motes: { brightness: 0.6, density: 0.4, scale: 0.8, drift: 1, tint: null } }), bounce: { mode: "on" } } } });

  const lights = await scene.createEmbeddedDocuments("AmbientLight", [
    { name: "Hall lantern (stained glass)", ...at(23, 9), elevation: 12, walls: true,
      config: { bright: R(3), dim: R(8), color: "#ffd9a0", alpha: 0.5, luminosity: 0.6, animation: anim("torch", 2, 2) },
      flags: { penumbra: { gobo: { image: "stained", projection: "omni", copies: 6, gain: 1.6, strength: 0.9, bulbBlur: 1 }, shadows: { bulb: 1 },
        volumes: vol({ mist: { brightness: 0.4, density: 0.5, scale: 1.5, drift: 1, tint: null } }), bounce: { mode: "on" } } } },
    { name: "Study candle", ...at(33, 5), elevation: 3, walls: true,
      config: { bright: R(0.8), dim: R(4), color: "#ffb04a", alpha: 0.4, luminosity: 0.5, attenuation: 0.7, animation: anim("flame", 3, 3) },
      flags: { penumbra: { shadows: { bulb: 0.2 }, bounce: { mode: "on" } } } },
    { name: "Campfire", ...at(9, 9), elevation: 1, walls: true,
      config: { bright: R(3), dim: R(7), color: "#ff8a2a", alpha: 0.5, luminosity: 0.55, animation: anim("flame", 3, 5) },
      flags: { penumbra: { shadows: { bulb: 1.2 }, bounce: { mode: "on" },
        volumes: vol({ sourceGlow: 1, motes: { brightness: 1.2, density: 0.6, scale: 0.7, drift: 3, tint: "#ffb060" }, mist: { brightness: 0.6, density: 0.5, scale: 2, drift: 1.5, tint: null } }) } } },
    { name: "Street lamp", ...at(16.6, 11.6), elevation: 12, walls: true,
      config: { bright: R(2), dim: R(6), color: "#ffe2b0", alpha: 0.4, luminosity: 0.5 },
      flags: { penumbra: { shadows: { bulb: 0.5 }, bounce: { mode: "on" } } } },
    { name: "Crypt glow", ...at(24, 23), elevation: 4, walls: true,
      config: { bright: R(1.5), dim: R(5), color: "#9a6bff", alpha: 0.6, luminosity: 0.6 },
      flags: { penumbra: { motion: { breathe: { period: 3, depth: 0.5 } }, shadows: { bulb: 0.6 }, bounce: { mode: "on" },
        volumes: vol({ falloff: "smooth", mist: { brightness: 1.2, density: 0.7, scale: 1, drift: 1.5, tint: "#b48cff" }, motes: { brightness: 0.8, density: 0.5, scale: 0.6, drift: 2, tint: "#e0d0ff" } }) } } },
    { name: "Hero's lantern", ...at(12.5, 11.5), elevation: 3, walls: true,
      config: { bright: R(1), dim: R(4), color: "#ffc070", alpha: 0.4, luminosity: 0.5, animation: anim("torch", 3, 2) },
      flags: { penumbra: { shadows: { bulb: 0.3 } } } }
  ]);

  // Tokens (no actors): [name, x, y (top-left square), eye height (ft), elevation, picture, sight].
  const DISPLAY = CONST.TOKEN_DISPLAY_MODES?.ALWAYS ?? 50;
  const tokens = [
    ["Hero", 12, 11, 5, 0, "icons/svg/eye.svg", true],
    ["Halfling – 3 ft", 5, 14.1, 3, 0, "icons/svg/mystery-man.svg", false],
    ["Goblin – 3 ft", 12, 18.1, 3, 0, "icons/svg/mystery-man.svg", false],
    ["Giant – 15 ft", 5, 18.1, 15, 0, "icons/svg/mystery-man.svg", false],
    ["Butler", 20, 5, 5, 0, "icons/svg/mystery-man.svg", false],
    ["Crypt keeper", 29, 22, 5, 0, "icons/svg/skull.svg", false]
  ];
  const made = await scene.createEmbeddedDocuments("Token", tokens.map(([n, x, y, h, e, src, sight]) => ({
    name: n, ...at(x, y), elevation: e, width: 1, height: 1, displayName: DISPLAY, texture: { src },
    sight: sight ? { enabled: true, range: 0 } : { enabled: false }, ...tokenHeight(h)
  })));
  const hero = made.find(t => t.name === "Hero"), lantern = lights.find(l => l.name === "Hero's lantern");
  try { if (hero && lantern) await api.follow?.link?.(lantern, hero.id); } catch (err) { console.warn("Demo scene: the lantern couldn't be linked to Hero", err); }

  ui.notifications.info(`${name}: ${walls.length} walls, 9 lights (one hidden), ${made.length} tokens. Select Hero to see as it does.`);
})();
