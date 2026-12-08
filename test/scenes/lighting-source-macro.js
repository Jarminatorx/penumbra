// Penumbra – how Foundry v14 combines lights (0.50.42). Run as a Script macro as GM, with the lamp and the
// directional light on. It saves lighting-source.txt: how each light's layers are drawn (blend modes, shaders as
// Penumbra patched them) and Foundry's own code that puts the lighting together, so the arc where a lamp's light
// meets a directional light can be traced. Nothing is changed.
(() => {
  const out = [];
  const add = (title, text) => out.push(`===== ${title} =====\n${text ?? "(none)"}\n`);
  const src = fn => { try { return typeof fn === "function" ? fn.toString() : String(fn); } catch (e) { return `error: ${e.message}`; } };
  const B = Object.fromEntries(Object.entries(PIXI.BLEND_MODES).map(([k, v]) => [v, k]));
  const seen = new Set();
  for (const s of canvas.effects.lightSources) {
    if (!s.active) continue;
    const doc = s.object?.document;
    const info = { id: s.sourceId, cls: s.constructor.name, name: doc?.name, x: Math.round(s.data.x), y: Math.round(s.data.y), bright: Math.round(s.data.bright), dim: Math.round(s.data.dim),
      attenuation: s.data.attenuation, luminosity: s.data.luminosity, color: s.data.color, alpha: s.data.alpha, priority: s.data.priority, coloration: s.data.coloration, layers: {} };
    for (const [k, l] of Object.entries(s.layers ?? {})) {
      const m = l.mesh, sh = l.shader ?? m?.shader;
      info.layers[k] = { active: l.active, suppressed: l.suppressed, blend: B[m?.blendMode] ?? m?.blendMode, shader: sh?.constructor?.name, parent: m?.parent?.name || m?.parent?.constructor?.name,
        uniforms: Object.fromEntries(Object.entries(sh?.uniforms ?? {}).filter(([, v]) => typeof v === "number" || typeof v === "boolean").map(([u, v]) => [u, +Number(v).toFixed(4)])) };
      const frag = sh?.program?.fragmentSrc;
      const key = `${k}:${sh?.constructor?.name}`;
      if (frag && !seen.has(key)) { seen.add(key); add(`fragment ${key}`, frag); }
    }
    add(`light ${info.name ?? info.id}`, JSON.stringify(info, null, 1));
  }
  const tree = (o, depth = 0) => {
    if (!o || depth > 3) return "";
    let s = `${"  ".repeat(depth)}${o.name || o.constructor?.name} blend=${B[o.blendMode] ?? o.blendMode ?? "-"}${o.visible === false ? " (hidden)" : ""}${o.filters?.length ? " filters: " + o.filters.map(f => f.constructor?.name).join(",") : ""}\n`;
    for (const c of (o.children ?? []).slice(0, 30)) s += tree(c, depth + 1);
    return s;
  };
  add("canvas.effects tree", tree(canvas.effects));
  for (let C = canvas.effects?.constructor, i = 0; C && C !== Object && i < 2; C = Object.getPrototypeOf(C), i++) add(`class ${C.name}`, src(C));
  const ill = canvas.effects?.illumination;
  for (let C = ill?.constructor, i = 0; C && C !== Object && i < 2; C = Object.getPrototypeOf(C), i++) add(`class ${C.name} (illumination)`, src(C));
  const filters = canvas.primary?.filters ?? [];
  for (const f of filters) add(`primary filter ${f.constructor.name}`, f.program?.fragmentSrc);
  for (const f of canvas.effects?.visualEffectsMaskingFilters ?? []) { add(`masking filter ${f.constructor.name}`, f.program?.fragmentSrc); break; }
  saveDataToFile(out.join("\n"), "text/plain", "lighting-source.txt");
  ui.notifications.info("Penumbra: lighting-source.txt saved. Attach it in the chat with Claude.");
})();
