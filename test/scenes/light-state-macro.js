// Penumbra – how Foundry v14 switches a light off (0.50.45). Run as a Script macro (GM), with one directional light
// and one ordinary light in the scene, both switched OFF. It saves one text file (light-state.txt): the Foundry code
// that decides whether a switched-off light still counts as lit (AmbientLight, the light source classes), and each
// light's state. Penumbra 0.50.43 works round a directional light that stays "lit" when off; this is to find why.
// Nothing is changed.
(() => {
  const out = [];
  const add = (title, text) => out.push(`===== ${title} =====\n${text ?? "(none)"}\n`);
  const src = fn => { try { return typeof fn === "function" ? fn.toString() : String(fn); } catch (e) { return `error: ${e.message}`; } };
  const want = /initiali|LightSourceData|emitsLight|isLightSource|active|Layer|configure|refresh|disabled|_create|shape|add|remove|destroy|suppress/i;
  const dump = (label, C) => {
    for (let K = C, i = 0; K && K !== Object && i < 8; K = Object.getPrototypeOf(K), i++) {
      for (const k of Object.getOwnPropertyNames(K.prototype ?? {})) {
        if (!want.test(k)) continue;
        const d = Object.getOwnPropertyDescriptor(K.prototype, k);
        if (typeof d?.value === "function") add(`${label} › ${K.name}#${k}`, src(d.value));
        else if (d?.get) add(`${label} › ${K.name} get ${k}`, src(d.get));
      }
    }
  };
  dump("AmbientLight", foundry.canvas.placeables.AmbientLight);
  dump("PointLightSource", foundry.canvas.sources.PointLightSource);
  const lights = canvas.lighting?.placeables ?? [];
  const seen = new Set();
  for (const l of lights) {
    const s = l.lightSource;
    if (s && !seen.has(s.constructor)) { seen.add(s.constructor); add(`class of ${l.document.name || l.id}`, s.constructor.name); }
  }
  const state = lights.map(l => {
    const s = l.lightSource;
    return {
      id: l.id, name: l.document.name ?? null, hidden: l.document.hidden, penumbra: Object.keys(l.document.flags?.penumbra ?? {}),
      emitsLight: l.emitsLight ?? null, inList: canvas.effects.lightSources.has(l.sourceId),
      source: s ? {
        class: s.constructor.name, active: s.active, attached: s.attached, disabled: s.data?.disabled, hasActiveLayer: s.hasActiveLayer,
        layers: Object.fromEntries(Object.entries(s.layers ?? {}).map(([k, v]) => [k, { active: v?.active, hasMesh: !!v?.mesh }])),
        shapePoints: (s.shape?.points?.length ?? 0) / 2, radius: s.radius
      } : null
    };
  });
  add("lights", JSON.stringify(state, null, 1));
  saveDataToFile(out.join("\n"), "text/plain", "light-state.txt");
  ui.notifications.info("Penumbra: light-state.txt saved. Attach it in the chat with Claude.");
})();
