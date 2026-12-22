// Penumbra – Light mix test scene. Paste into a Script macro and run it as GM.
// For trying Lights add up (Game Settings → Penumbra): six lights in different colours and brightnesses, two of each
// kind, placed so their light overlaps, and fifteen walls of all sorts: full height, low (3–20 ft), a 1-square pillar,
// slanted ones, and two hanging off the ground (light passes under them). 24 × 18 squares, dark (0.85).
// Every light bounces. Needs Penumbra with Directional lights and Spotlights on, and Wall Profile
// for the heights. Run it again for a fresh copy.
// Tip: hide one directional light (or both) to see the lamps and spotlights add up on their own.
(async () => {
  const api = game.modules.get("penumbra")?.api;
  if (!game.user.isGM) return ui.notifications.warn("Light mix test: GM only.");
  if (!api?.directional || !api?.spot) return ui.notifications.error("Light mix test: Penumbra's Directional lights and Spotlights must be on.");
  const g = 100, cols = 24, rows = 18, unit = 5;
  const scene = await Scene.create({
    name: "Penumbra – Light mix test", width: cols * g, height: rows * g, padding: 0.1,
    grid: { size: g, distance: unit, units: "ft" },
    backgroundColor: "#5a5a5a",
    environment: { darknessLevel: 0.85, globalLight: { enabled: false } },
    tokenVision: false
  });
  await scene.view();

  // Walls: [from, to (squares), bottom, top (ft); null top = full height (as tall as the sky)].
  const S = CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES, M = CONST.WALL_MOVEMENT_TYPES ?? S;
  const list = [
    [[3, 10], [8, 10], 0, null],        // an L, full height
    [[8, 10], [8, 14], 0, null],
    [[12, 3], [14, 5], 0, 10],          // short slanted, 10 ft
    [[17, 6], [22, 6], 0, 5],           // long and low, 5 ft
    [[5, 3], [5, 5], 0, null],          // short, full height
    [[10, 12], [16, 15], 0, 15],        // long slanted, 15 ft
    [[18, 9], [18, 12], 0, null],
    [[2, 14], [5, 16], 0, 20],          // slanted, 20 ft
    [[13, 11], [14, 11], 0, null],      // a stub
    [[9, 2], [11, 2], 6, 15],           // hanging: 6 ft off the ground, up to 15 ft
    [[19, 14], [22, 16], 8, 25],        // hanging: 8 ft off the ground, up to 25 ft
    [[20, 2], [23, 4], 0, null],
    [[4, 7], [6, 7.5], 0, 3],           // a kerb, 3 ft
    [[14, 16], [18, 16], 0, 10]
  ];
  // A pillar a square across between the two lamps, full height.
  const P = [10, 5.5], h = 0.45;
  const pillar = [[P[0] - h, P[1] - h], [P[0] + h, P[1] - h], [P[0] + h, P[1] + h], [P[0] - h, P[1] + h]];
  for (let i = 0; i < 4; i++) list.push([pillar[i], pillar[(i + 1) % 4], 0, null]);
  const wallProfile = game.modules.get("wall-profile")?.api;
  const wallBounds = (bottom, top) => (wallProfile ? foundry.utils.expandObject(wallProfile.wallBoundsUpdate(bottom, top)) : {});
  const walls = list.map(([a, b, bottom, top]) => ({
    c: [a[0] * g, a[1] * g, b[0] * g, b[1] * g], move: M.NORMAL, sight: S.NORMAL, light: S.NORMAL, sound: S.NORMAL,
    ...(top === null && !bottom ? {} : wallBounds(bottom, top))
  }));
  await scene.createEmbeddedDocuments("Wall", walls);

  const bounce = { penumbra: { bounce: { mode: "on" } } };
  const at = ([x, y]) => ({ x: x * g, y: y * g });

  // Two directional lights: a warm one high from the north-west, a cool one low from the south-east.
  const d1 = await api.directional.create({ ...at([3, 2]), rotation: 315, altitude: 40, color: "#ffd8a0", alpha: 0.35, luminosity: 0.45 });
  const d2 = await api.directional.create({ ...at([21, 16]), rotation: 135, altitude: 22, color: "#7fa8ff", alpha: 0.5, luminosity: 0.3 });

  // Two spotlights: a bright magenta and a dimmer lime, their pools overlapping each other and the lamps' light.
  const s1 = await api.spot.createSpotlight({ ...at([16, 3]), elevation: 25, targetX: 13 * g, targetY: 7 * g, color: "#ff4fd8", alpha: 0.6, luminosity: 0.6 });
  const s2 = await api.spot.createSpotlight({ ...at([20, 13]), elevation: 30, targetX: 15 * g, targetY: 10 * g, color: "#b6ff4a", alpha: 0.5, luminosity: 0.4 });

  // Two point lights: a bright orange lamp on the floor, a dimmer teal one 10 ft up, overlapping round the pillar.
  const points = await scene.createEmbeddedDocuments("AmbientLight", [
    { name: "Lamp orange (bright)", ...at([7, 6]), elevation: 0, config: { bright: 2 * unit, dim: 6 * unit, color: "#ff9a3c", alpha: 0.5, luminosity: 0.5, attenuation: 0.5 } },
    { name: "Lamp teal (dim, 10 ft up)", ...at([12, 8]), elevation: 10, config: { bright: 1.5 * unit, dim: 5 * unit, color: "#3cd6c8", alpha: 0.5, luminosity: 0.35, attenuation: 0.6 } }
  ]);

  // Every light bounces (point lights don't by default).
  const ids = [d1?.id, d2?.id, ...[s1, s2].map(c => (Array.isArray(c) ? c : []).find(l => l?.flags?.penumbra?.spot?.role === "source")?.id), ...points.map(p => p.id)].filter(Boolean);
  await scene.updateEmbeddedDocuments("AmbientLight", ids.map(_id => ({ _id, flags: bounce })));
  ui.notifications.info(`Light mix test: ${walls.length} walls, 6 lights (2 directional, 2 spotlights, 2 lamps). Try Lights add up in Game Settings → Penumbra.`);
})();
