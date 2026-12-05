// Penumbra – gobo check (0.50.35). Select ONE light with a gobo on the Lighting layer, run this as a Script macro,
// and copy the line it prints in the console (F12) to Claude. It shows what the light's bulb gives its gobo.
(() => {
  const light = canvas.lighting.controlled[0];
  if (!light) return ui.notifications.warn("Gobo check: select a light first.");
  const src = light.lightSource, api = game.modules.get("penumbra")?.api;
  const layers = {};
  for (const [id, l] of Object.entries(src?.layers ?? {})) {
    const u = (l?.shader ?? l?.mesh?.shader)?.uniforms;
    if (!u || !("pnGoboOn" in u)) { layers[id] = "no gobo slot"; continue; }
    layers[id] = { on: u.pnGoboOn, farOn: u.pnGoboFarOn, farK: "pnGoboFarK" in u ? u.pnGoboFarK : "missing", mode: u.pnGoboMode,
      near: u.pnGobo?.width ?? null, far: u.pnGoboFar?.width ?? null, sameImage: u.pnGoboFar === u.pnGobo, cls: (l?.shader ?? l?.mesh?.shader)?.constructor?.name };
  }
  const out = { penumbra: game.modules.get("penumbra")?.version, kind: src?.constructor?.name, radius: src?.radius, elevation: light.document.elevation,
    shadows: light.document.flags?.penumbra?.shadows ?? null, gobo: light.document.flags?.penumbra?.gobo ?? null,
    bulb: api?.softShadows?.bulb ? api.softShadows.bulb(src) : "no api", layers };
  console.log(JSON.stringify(out));
  ui.notifications.info("Gobo check: one line printed in the console (F12). Copy it to Claude.");
})();
