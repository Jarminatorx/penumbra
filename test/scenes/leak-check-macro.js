// Penumbra leak check (0.51.5). Paste into a Script macro and run it (GM). A small panel appears, top left:
// each button hides one suspect while it's pressed (press again to bring it back). With your token selected,
// press them one at a time and note which one makes the light coming through the wall go away. "Close" puts
// everything back.
(() => {
  const old = document.getElementById("pn-leak-check");
  if (old) old.remove();
  const MOD = "penumbra";
  const sources = () => [...(canvas.effects?.lightSources?.values?.() ?? [])];
  const layerMeshes = id => sources().map(s => s.layers?.[id]?.mesh).filter(Boolean);
  const allLayerMeshes = () => new Set(["background", "coloration", "illumination", "darkness"].flatMap(layerMeshes));
  const named = n => {
    const out = [];
    const walk = o => { if (!o) return; if (o.name === n) out.push(o); for (const c of o.children ?? []) walk(c); };
    walk(canvas.stage);
    return out;
  };
  const suspects = [
    ["Lights' background layer", () => layerMeshes("background")],
    ["Lights' colour layer", () => layerMeshes("coloration")],
    ["Lights' brightness layer", () => layerMeshes("illumination")],
    ["Overexposure (Penumbra)", () => { const p = layerMeshes("background")[0]?.parent; const mine = allLayerMeshes(); return (p?.children ?? []).filter(c => !mine.has(c)); }],
    ["Lights add up (Penumbra)", () => (canvas.effects?.illumination?.lights?.children ?? []).filter(c => c._pnCompanion)],
    ["Bounce, drawn (Penumbra)", () => named(`${MOD}-bounce-simple`)],
    ["Bounce, seen (Penumbra)", () => named(`${MOD}-bounce-simple-see`)],
    ["Soft vision edge (Penumbra)", () => named(`${MOD}-soft-vision`)],
    ["Volumetrics (Penumbra)", () => named(`${MOD}-volumes`)],
    ["Foundry's fog memory", () => [canvas.fog?.sprite].filter(Boolean)]
  ];
  const hidden = new Set();
  const enforce = () => {
    for (const [i, [, get]] of suspects.entries()) {
      const on = hidden.has(i);
      for (const o of get()) {
        if (on) { if (o.visible) { o._pnLeakWas ??= true; o.visible = false; } }
        else if (o._pnLeakWas) { o.visible = true; delete o._pnLeakWas; }
      }
    }
    if (canvas.masks?.vision) canvas.masks.vision.renderDirty = true;
  };
  canvas.app.ticker.add(enforce);
  const box = document.createElement("div");
  box.id = "pn-leak-check";
  box.style.cssText = "position:fixed;top:80px;left:120px;z-index:10000;background:#222;color:#eee;padding:8px;border:1px solid #888;border-radius:6px;font:13px sans-serif;display:flex;flex-direction:column;gap:4px;width:240px";
  box.innerHTML = "<b>Penumbra leak check</b><span style='font-size:11px'>Red = hidden. Press one at a time.</span>";
  for (const [i, [label, get]] of suspects.entries()) {
    const b = document.createElement("button");
    b.textContent = label;
    b.style.cssText = "text-align:left";
    b.onclick = () => {
      if (hidden.has(i)) hidden.delete(i); else hidden.add(i);
      b.style.background = hidden.has(i) ? "#a33" : "";
      b.textContent = `${label}${hidden.has(i) ? " (hidden)" : ""} [${get().length}]`;
    };
    b.textContent = `${label} [${get().length}]`;
    box.appendChild(b);
  }
  const close = document.createElement("button");
  close.textContent = "Close (put everything back)";
  close.onclick = () => { hidden.clear(); enforce(); canvas.app.ticker.remove(enforce); box.remove(); canvas.perception?.update?.({ refreshLighting: true, refreshVision: true }); };
  box.appendChild(close);
  document.body.appendChild(box);
})();
