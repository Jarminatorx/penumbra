// Penumbra – Lights add up test scene (0.50.31; 0.50.32 overexposure). Paste into a Script macro and run it as GM.
// Six plain white point lights at Brightness 0.5, in a ring, each reaching past the middle, so the middle is lit by
// all six, the rings round it by fewer. No walls, darkness 1. Sets Lighting Multiplier 0.5 and Lights add up 1 (put
// them back in Game Settings → Penumbra afterwards if you want them otherwise).
// What to see: one light alone is half way (0.5); where two overlap about the floor's own grey; three brighter than
// the floor; all six blown out to white (their levels add: 6 × 0.5 = 3 times the floor's colour).
// Run it again for a fresh copy.
(async () => {
  if (!game.user.isGM) return ui.notifications.warn("Lights add up test: GM only.");
  const g = 100, cols = 20, rows = 20, unit = 5;
  await game.settings.set("penumbra", "general.brightnessAt", 0.5);
  await game.settings.set("penumbra", "general.lightBlend", 1);
  const scene = await Scene.create({
    name: "Penumbra – Lights add up test", width: cols * g, height: rows * g, padding: 0.1,
    grid: { size: g, distance: unit, units: "ft" },
    backgroundColor: "#8a8a8a",
    environment: { darknessLevel: 1, globalLight: { enabled: false } },
    tokenVision: false
  });
  await scene.view();
  // Six lights on a circle 2.5 squares from the middle, each 4 squares of bright light (no dim edge): all six
  // reach the middle; between neighbours two or three overlap.
  const cx = cols / 2, cy = rows / 2, ring = 2.5, reach = 4;
  const lights = [];
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3;
    lights.push({
      x: (cx + ring * Math.cos(a)) * g, y: (cy + ring * Math.sin(a)) * g,
      config: { bright: reach * unit, dim: reach * unit, luminosity: 0.5, color: null, alpha: 0.5, attenuation: 0 },
      flags: { penumbra: { bounce: { mode: "off" } } }
    });
  }
  await scene.createEmbeddedDocuments("AmbientLight", lights);
  ui.notifications.info("Lights add up test: Lighting Multiplier 0.5, Lights add up 1. The middle is all six lights.");
})();
