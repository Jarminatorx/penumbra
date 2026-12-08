// Penumbra – how Foundry v14 draws vision (0.50.38; second version: whole classes). Run as a Script macro on a player client, with the token
// selected and a directional light on. It saves one text file (vision-source.txt) holding the code Foundry uses to
// build the "what can I see" mask and the shader that turns it into fog, so Penumbra's soft vision edge can be built
// to fit them exactly. Nothing is changed.
(() => {
  const out = [];
  const add = (title, text) => out.push(`===== ${title} =====\n${text ?? "(none)"}\n`);
  const src = fn => { try { return typeof fn === "function" ? fn.toString() : String(fn); } catch (e) { return `error: ${e.message}`; } };
  const V = foundry.canvas?.groups?.CanvasVisibility ?? canvas.visibility?.constructor;
  const proto = V?.prototype ?? {};
  for (const k of Object.getOwnPropertyNames(proto)) {
    const d = Object.getOwnPropertyDescriptor(proto, k);
    if (typeof d?.value === "function" && /visib|refresh|draw|light|vision|commit|mask/i.test(k)) add(`CanvasVisibility#${k}`, src(d.value));
  }
  // The whole classes (their private methods too: how lights are drawn and cached into the vision mask).
  for (let C = canvas.visibility?.constructor, i = 0; C && C !== Object && i < 4; C = Object.getPrototypeOf(C), i++) add(`class ${C.name}`, src(C));
  const VM = canvas.masks?.vision?.constructor;
  if (VM) add(`class ${VM.name} (canvas.masks.vision)`, src(VM));
  const vis = canvas.visibility;
  const tree = (o, depth = 0) => {
    if (!o || depth > 4) return "";
    const name = o.name || o.constructor?.name;
    let s = `${"  ".repeat(depth)}${name}${o.visible === false ? " (hidden)" : ""}${o.mask ? " [mask: " + (o.mask.constructor?.name ?? "?") + "]" : ""}${o.filters?.length ? " filters: " + o.filters.map(f => f.constructor?.name).join(",") : ""}\n`;
    for (const c of o.children ?? []) s += tree(c, depth + 1);
    return s;
  };
  add("canvas.visibility tree", tree(vis));
  add("vision keys", Object.keys(vis?.vision ?? {}).join(", "));
  add("vision.light keys", Object.keys(vis?.vision?.light ?? {}).join(", "));
  const filt = vis?.visibilityFilter ?? vis?.filters?.[0];
  add("visibility filter class", filt?.constructor?.name);
  add("visibility filter fragment", filt?.program?.fragmentSrc ?? filt?.constructor?.fragmentShader);
  add("visibility filter uniforms", JSON.stringify(Object.fromEntries(Object.entries(filt?.uniforms ?? {}).map(([k, v]) => [k, v?.constructor?.name ?? v])), null, 1));
  const FM = canvas.fog?.constructor;
  if (FM) for (const k of Object.getOwnPropertyNames(FM.prototype)) {
    const d = Object.getOwnPropertyDescriptor(FM.prototype, k);
    if (typeof d?.value === "function" && /commit|explor|draw/i.test(k)) add(`FogManager#${k}`, src(d.value));
  }
  const text = out.join("\n");
  saveDataToFile(text, "text/plain", "vision-source.txt");
  ui.notifications.info("Penumbra: vision-source.txt saved. Attach it in the chat with Claude.");
})();
