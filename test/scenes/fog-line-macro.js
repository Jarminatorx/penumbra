// Penumbra fog line check (0.52.5). Paste into a Script macro and run it (GM, your token selected).
// You get 3 seconds to rest the mouse ON one of the black lines in the fog; it then reads, along a short line across
// that spot (24 px each way, in the direction you choose below), two things Foundry keeps:
//   explored: how much of each spot the fog remembers as explored (0 = never seen, 1 = explored);
//   seen:     how much of each spot is seen right now (Foundry's vision).
// It prints one line to the console (F12) to copy. Run it again after panning so the line moves (or vanishes) there.
// ACROSS: "x" reads left to right (for a line running up and down), "y" top to bottom (for a line running across).
const ACROSS = "x";
(async () => {
  ui.notifications.info("Fog line check: put the mouse on the black line (3 seconds)…");
  await new Promise(r => setTimeout(r, 3000));
  const p = canvas.mousePosition ?? canvas.app.renderer.events?.pointer?.getLocalPosition?.(canvas.stage);
  const out = { at: [Math.round(p.x), Math.round(p.y)], zoom: +canvas.stage.scale.x.toFixed(3), pan: [Math.round(canvas.stage.pivot.x), Math.round(canvas.stage.pivot.y)], explored: null, seen: null, notes: [] };
  const R = canvas.app.renderer;
  const pts = [];
  for (let d = -24; d <= 24; d += 2) pts.push(ACROSS === "x" ? { x: p.x + d, y: p.y } : { x: p.x, y: p.y + d });
  const readTex = (tex, toPx) => {
    try {
      const px = R.extract.pixels(tex);
      const w = tex.width * (tex.resolution ?? tex.baseTexture?.resolution ?? 1), h = tex.height * (tex.resolution ?? tex.baseTexture?.resolution ?? 1);
      return pts.map(q => {
        const t = toPx(q, w, h);
        const i = Math.floor(t.x), j = Math.floor(t.y);
        if (i < 0 || j < 0 || i >= w || j >= h) return null;
        return +(px[(j * w + i) * 4] / 255).toFixed(2);
      });
    } catch (err) { out.notes.push(String(err)); return null; }
  };
  // Explored fog: a sprite over the scene (world coordinates).
  const fs = canvas.fog?.sprite;
  if (fs?.texture) {
    const b = fs.getBounds?.(false), wt = fs.worldTransform;
    const inv = wt.clone().invert();
    out.notes.push(`fog sprite ${Math.round(fs.width)}×${Math.round(fs.height)} at ${Math.round(fs.x)},${Math.round(fs.y)}, texture ${fs.texture.width}×${fs.texture.height}`);
    out.explored = readTex(fs.texture, (q, w, h) => {
      const s = canvas.stage.worldTransform.apply(q);
      const l = inv.apply(s);   // in the sprite's own units
      return { x: (l.x / fs.texture.width + (fs.anchor?.x ?? 0)) * w, y: (l.y / fs.texture.height + (fs.anchor?.y ?? 0)) * h };
    });
  } else out.notes.push("no fog sprite");
  // Seen now: the vision mask (screen coordinates).
  const vm = canvas.masks?.vision;
  const vt = vm?.renderTexture;
  if (vt) {
    out.notes.push(`vision texture ${vt.width}×${vt.height} res ${vt.resolution ?? vt.baseTexture?.resolution}`);
    out.seen = readTex(vt, (q, w, h) => {
      const s = canvas.stage.worldTransform.apply(q);
      return { x: s.x / R.screen.width * w, y: s.y / R.screen.height * h };
    });
  } else out.notes.push("no vision texture");
  console.log(`penumbra | fog line check ${JSON.stringify(out)}`);
  ui.notifications.info("Fog line check: done (console, F12).");
})();
