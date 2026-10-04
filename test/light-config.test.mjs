// The compact Ambient Light panel (scripts/light-config.js) in headless
// Chromium, with the module's real CSS, against a v14-style AmbientLightConfig
// (ApplicationV2: the app element is the form; tab parts with data-group /
// data-tab; a nav of tab links; a footer part). Checks the layout, collapsing,
// re-renders, the Penumbra sections, spotlight conversion, the dimmed fields
// and the settings-window grouping. It can't prove v14's markup is exactly
// this; the code only relies on the generic parts (nav [data-tab] links,
// .tab[data-tab] parts, .form-group rows, field names).
// Run: node test/light-config.test.mjs [screenshot.png]
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? "playwright");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const page_html = `<!doctype html><html><head>
<link rel="stylesheet" href="http://t/styles/penumbra.css">
<style>
  /* A little of core's look, so the screenshot reads like Foundry. */
  body { font: 13px sans-serif; background: #222; color: #ddd; margin: 0; padding: 12px; }
  .application { width: 520px; background: #2b2a33; border: 1px solid #555; display: flex; flex-direction: column; max-height: 1200px; }
  .window-header { padding: 4px 8px; background: #1b1a20; }
  .window-content { display: flex; flex-direction: column; gap: 1rem; padding: 1rem; }
  .tab[data-tab]:not(.active) { display: none; }
  .tab { display: flex; flex-direction: column; gap: 0.5rem; }
  nav.tabs { display: flex; gap: 1rem; border-bottom: 1px solid #555; }
  .form-group { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
  .form-group > label { flex: 0 0 11em; }
  .form-fields { display: flex; flex: 1; gap: 0.5rem; }
  p.hint { flex: 0 0 100%; font-size: 11px; opacity: 0.7; margin: 0; }
  fieldset { border: 1px solid #555; border-radius: 4px; display: flex; flex-direction: column; gap: 0.4rem; }
  input, select, button { background: #333; color: #ddd; border: 1px solid #666; }
</style></head><body>
<script>
const hooks = {};
window.Hooks = {
  on: (n, f) => (hooks[n] ??= []).push(f), once: (n, f) => (hooks[n] ??= []).push(f),
  callAll: (n, ...a) => (hooks[n] ?? []).forEach(f => f(...a))
};
const settings = {};
window.game = {
  settings: {
    register: (m, k, o) => { settings[k] = o.default; },
    get: (m, k) => settings[k], set: (m, k, v) => { settings[k] = v; }
  },
  keybindings: { register() {} },
  i18n: { localize: k => k.split(".").pop(), format: (k, d) => k.split(".").pop() + " " + Object.values(d ?? {}).join(" ") },
  user: { isGM: true },
  modules: { get: () => ({}) }
};
window.ui = { notifications: { warn() {}, error() {}, info() {} } };
window.CONST = { KEYBINDING_PRECEDENCE: { PRIORITY: 0 } };
class PointLightSource { _createShapes() {} _configureShaders() { return {}; } _updateGeometry() {} _drawMesh() {} _updateCommonUniforms() {} initialize() {} destroy() {} }
class AmbientLight { initializeLightSource() {} _getLightSourceData() { return {}; } _isLightSourceDisabled() { return false; } }
let idn = 0;
window.foundry = {
  canvas: { sources: { PointLightSource }, placeables: { AmbientLight } },
  utils: { hasProperty: () => false, randomID: () => "rid" + (++idn) }
};
window.canvas = {
  ready: false, dimensions: { size: 100, distance: 5 }, level: null,
  perception: { update() {} }, scene: { grid: { units: "ft", distance: 5 } }
};
window.__ready = true;
</script></body></html>`;

/** A v14-style AmbientLightConfig element (the app element is the form). */
const SHEET = `
<header class="window-header"><h1 class="window-title">Ambient Light Configuration</h1></header>
<section class="window-content">
  <nav class="tabs sheet-tabs" data-group="sheet" data-application-part="tabs">
    <a data-action="tab" data-group="sheet" data-tab="basic" class="active"><i class="fa-solid fa-lightbulb"></i><span>Basic Configuration</span></a>
    <a data-action="tab" data-group="sheet" data-tab="animation"><i class="fa-solid fa-play"></i><span>Light Animation</span></a>
    <a data-action="tab" data-group="sheet" data-tab="advanced"><i class="fa-solid fa-cogs"></i><span>Advanced Options</span></a>
  </nav>
  <div class="tab active" data-group="sheet" data-tab="basic" data-application-part="basic">
    <div class="form-group"><label>X</label><div class="form-fields"><input type="number" name="x" value="1000"></div></div>
    <div class="form-group"><label>Y</label><div class="form-fields"><input type="number" name="y" value="1000"></div></div>
    <div class="form-group"><label>Elevation</label><div class="form-fields"><input type="number" name="elevation" value="10"></div></div>
    <div class="form-group"><label>Constrained By Walls</label><div class="form-fields"><input type="checkbox" name="walls" checked></div><p class="hint">Is this light blocked by walls?</p></div>
    <div class="form-group"><label>Dim Radius</label><div class="form-fields"><input type="number" name="config.dim" value="40"></div></div>
    <div class="form-group"><label>Bright Radius</label><div class="form-fields"><input type="number" name="config.bright" value="20"></div></div>
    <div class="form-group"><label>Emission Angle</label><div class="form-fields"><input type="number" name="config.angle" value="360"></div><p class="hint">The angle of emission.</p></div>
    <div class="form-group"><label>Rotation</label><div class="form-fields"><input type="number" name="rotation" value="0"></div></div>
    <div class="form-group"><label>Light Color</label><div class="form-fields"><input type="color" name="config.color" value="#ffeecc"></div></div>
  </div>
  <div class="tab" data-group="sheet" data-tab="animation" data-application-part="animation">
    <fieldset><legend>Animation</legend>
      <div class="form-group"><label>Type</label><div class="form-fields"><select name="config.animation.type"><option value="">None</option></select></div></div>
      <div class="form-group"><label>Speed</label><div class="form-fields"><input type="range" name="config.animation.speed" value="5"></div></div>
    </fieldset>
  </div>
  <div class="tab" data-group="sheet" data-tab="advanced" data-application-part="advanced">
    <div class="form-group"><label>Attenuation</label><div class="form-fields"><input type="number" name="config.attenuation" value="0.5"></div><p class="hint">How quickly the light fades.</p></div>
    <div class="form-group"><label>Luminosity</label><div class="form-fields"><input type="number" name="config.luminosity" value="0.5"></div></div>
  </div>
  <footer class="form-footer" data-application-part="footer"><button type="submit"><i class="fa-solid fa-floppy-disk"></i> Update Light Source</button></footer>
</section>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1180, height: 1300 } });
const logs = [];
page.on("console", m => logs.push(m.text()));
page.on("pageerror", e => logs.push(`PAGEERROR ${e.message}`));
await page.route("http://t/**", route => {
  const url = new URL(route.request().url());
  if (url.pathname === "/") return route.fulfill({ body: page_html, contentType: "text/html" });
  const type = url.pathname.endsWith(".css") ? "text/css" : "text/javascript";
  return route.fulfill({ path: path.join(root, url.pathname), contentType: type });
});
await page.goto("http://t/");
await page.waitForFunction(() => window.__ready);

const result = await page.evaluate(async (SHEET) => {
  const soft = await import("http://t/scripts/soft-shadows.js");
  const spot = await import("http://t/scripts/spot.js");
  const lc = await import("http://t/scripts/light-config.js");
  for (const m of [lc, soft, spot]) m.registerSettings();
  soft.init(); spot.init(); lc.init();
  const out = {};
  const tick = () => new Promise(r => setTimeout(r, 0));

  // A light document, its scene, and a sheet app.
  const lights = new Map();
  const scene = {
    grid: { distance: 5, units: "ft" }, lights: { get: id => lights.get(id), has: id => lights.has(id), some: f => [...lights.values()].some(f) },
    async createEmbeddedDocuments(type, docs) { return docs.map(d => { const doc = { ...d, id: d._id, parent: scene, flags: d.flags ?? {} }; lights.set(doc.id, doc); return doc; }); },
    async deleteEmbeddedDocuments(type, ids) { ids.forEach(id => lights.delete(id)); }
  };
  const mkDoc = (id, flags = {}) => {
    const doc = { id, uuid: "Scene.s.AmbientLight." + id, documentName: "AmbientLight", name: "", x: 1000, y: 1000, elevation: 10, flags, parent: scene };
    doc.update = async u => { for (const [p, v] of Object.entries(u)) { const ks = p.split("."); let o = doc; for (const k of ks.slice(0, -1)) o = (o[k] ??= {}); o[ks.at(-1)] = v; } };
    lights.set(id, doc);
    return doc;
  };
  const mkApp = (doc, x = 0) => {
    const el = document.createElement("form");
    el.className = "application sheet ambient-light-config standard-form";
    el.style.position = "absolute"; el.style.left = x + "px"; el.style.top = "0";
    el.innerHTML = SHEET;
    document.body.append(el);
    return { document: doc, element: el, window: { title: el.querySelector(".window-title") }, positions: 0, setPosition() { this.positions++; } };
  };
  const render = async app => { Hooks.callAll("renderAmbientLightConfig", app, app.element); await tick(); };
  const shown = el => !!el && getComputedStyle(el).display !== "none";
  const order = el => [...el.querySelector(".window-content").children]
    .filter(c => shown(c) || c.classList.contains("tab"))
    .map(c => c.classList.contains("pn-tab-head") ? "H:" + c.textContent.trim()
      : c.classList.contains("pn-section") ? "S:" + c.dataset.pnKey
      : c.dataset.tab ? "T:" + c.dataset.tab : c.tagName.toLowerCase());

  /* 1. An ordinary light, compact layout. */
  localStorage.clear();
  const doc = mkDoc("L1");
  const app = mkApp(doc);
  await render(app);
  const el = app.element;
  out.compact = el.classList.contains("pn-compact");
  out.navHidden = !shown(el.querySelector("nav.tabs"));
  out.order = order(el);
  out.tabsShown = ["basic", "animation", "advanced"].map(t => shown(el.querySelector(`.tab[data-tab="${t}"]`)));
  out.heads = [...el.querySelectorAll(".pn-tab-head")].map(h => [h.textContent.trim(), !!h.querySelector(".fa-lightbulb, .fa-play, .fa-cogs"), !!h.querySelector(".pn-chev")]);
  out.hint = { hidden: !shown(el.querySelector('[name="config.angle"]').closest(".form-group").querySelector("p.hint")),
    tooltip: el.querySelector('[name="config.angle"]').closest(".form-group").querySelector("label").dataset.tooltip };
  out.softFields = [...el.querySelectorAll(".pn-soft-shadows [name]")].map(f => f.name);
  out.spotMake = !!el.querySelector(".pn-spot .pn-spot-make");
  out.fieldsetCollapsible = !!el.querySelector('.tab[data-tab="animation"] fieldset > legend .pn-chev');
  out.refits = app.positions;

  // Collapse Basic by clicking its head; remembered per client.
  el.querySelector('.pn-tab-head[data-pn-for="sheet:basic"]').click();
  out.basicCollapsed = !shown(el.querySelector('.tab[data-tab="basic"]'));
  out.stored = JSON.parse(localStorage.getItem("penumbra.lightConfig.collapsed") ?? "{}");

  // Foundry re-renders the Basic part: a new element replaces the old one.
  const fresh = document.createElement("div");
  fresh.innerHTML = SHEET;
  const newBasic = fresh.querySelector('.tab[data-tab="basic"]');
  const oldBasic = el.querySelector('.tab[data-tab="basic"]');
  newBasic.classList.add("active");
  oldBasic.replaceWith(newBasic);
  // Unsaved edit in the soft section survives re-renders.
  el.querySelector('[name="flags.penumbra.shadows.size"]').value = "1.25";
  await render(app);
  out.afterRerender = {
    heads: el.querySelectorAll(".pn-tab-head").length,
    sections: el.querySelectorAll(".pn-section").length,
    basicStillCollapsed: !shown(el.querySelector('.tab[data-tab="basic"]')),
    order: order(el),
    keptEdit: el.querySelector('[name="flags.penumbra.shadows.size"]').value
  };
  el.querySelector('.pn-tab-head[data-pn-for="sheet:basic"]').click();   // open it again

  // The form saves Penumbra's fields along with core's.
  const fd = new FormData(el);
  out.formData = { mode: fd.get("flags.penumbra.shadows.mode"), size: fd.get("flags.penumbra.shadows.size"), dim: fd.get("config.dim") };

  // Soft shadows don't apply to emission cones or lights walls don't block.
  const angle = el.querySelector('[name="config.angle"]');
  angle.value = "90"; angle.dispatchEvent(new Event("change", { bubbles: true }));
  out.coneDims = el.querySelector(".pn-soft-shadows").classList.contains("pn-na-section") && shown(el.querySelector(".pn-cone-note"));
  angle.value = "360"; angle.dispatchEvent(new Event("change", { bubbles: true }));
  const walls = el.querySelector('[name="walls"]');
  walls.checked = false; walls.dispatchEvent(new Event("change", { bubbles: true }));
  out.wallsOffDims = el.querySelector(".pn-soft-shadows").classList.contains("pn-na-section");
  walls.checked = true; walls.dispatchEvent(new Event("change", { bubbles: true }));
  out.backOn = !el.querySelector(".pn-soft-shadows").classList.contains("pn-na-section") && !shown(el.querySelector(".pn-cone-note"));

  /* 2. Make it a spotlight from the sheet. */
  el.querySelector(".pn-spot-make").click();
  await tick(); await tick();
  out.converted = { role: doc.flags.penumbra?.spot?.role, target: lights.get(doc.flags.penumbra?.spot?.targetId)?.flags?.penumbra?.spot?.role, elevation: doc.elevation };
  await render(app);   // core re-renders the sheet after the update
  out.spotSheet = {
    role: el.querySelector(".pn-spot")?.dataset.pnRole,
    softGone: !el.querySelector(".pn-soft-shadows"),
    beam: [...el.querySelectorAll(".pn-spot [name]")].map(f => f.name),
    dimmed: [...el.querySelectorAll(".form-group.pn-na [name]")].map(f => f.name).sort(),
    note: el.querySelector('[name="config.dim"]').closest(".form-group").querySelector("label").dataset.tooltip ?? "",
    title: el.querySelector(".window-title").textContent,
    button: el.querySelector('button[type="submit"]').textContent.trim(),
    order: order(el)
  };
  // Slider readout follows the slider.
  const cone = el.querySelector('[name="flags.penumbra.spot.cone"]');
  cone.value = "55"; cone.dispatchEvent(new Event("input", { bubbles: true }));
  out.readout = cone.nextElementSibling.textContent;
  const fd2 = new FormData(el);
  out.spotForm = { role: fd2.get("flags.penumbra.spot.role"), targetId: fd2.get("flags.penumbra.spot.targetId") === doc.flags.penumbra.spot.targetId, cone: fd2.get("flags.penumbra.spot.cone") };

  // And back to an ordinary light.
  const targetId = doc.flags.penumbra.spot.targetId;
  el.querySelector(".pn-spot-unmake").click();
  await tick(); await tick();
  await render(app);
  out.unconverted = { flags: doc.flags.penumbra.spot, targetDeleted: !lights.has(targetId), make: !!el.querySelector(".pn-spot-make"),
    soft: !!el.querySelector(".pn-soft-shadows"), dimmed: el.querySelectorAll(".form-group.pn-na").length,
    title: el.querySelector(".window-title").textContent, button: el.querySelector('button[type="submit"]').textContent.trim() };

  /* 3. A spotlight target: a note, its light fields dimmed. */
  const tdoc = mkDoc("T1", { penumbra: { spot: { role: "target" } } });
  const tapp = mkApp(tdoc, 560);
  await render(tapp);
  out.target = {
    note: !!tapp.element.querySelector(".pn-spot .pn-note"), fields: tapp.element.querySelectorAll(".pn-spot [name]").length,
    soft: !!tapp.element.querySelector(".pn-soft-shadows"),
    dimmed: [...tapp.element.querySelectorAll(".form-group.pn-na [name]")].map(f => f.name).sort(),
    title: tapp.element.querySelector(".window-title").textContent
  };

  /* 4. Compact layout off: core's tabs, sections at the end of Basic. */
  game.settings.set("penumbra", "lightConfig.compact", false);
  const papp = mkApp(mkDoc("P1"), 0);
  papp.element.style.top = "1400px";
  await render(papp);
  const pb = papp.element.querySelector('.tab[data-tab="basic"]');
  out.plain = { compact: papp.element.classList.contains("pn-compact"), nav: shown(papp.element.querySelector("nav.tabs")),
    inBasic: [...pb.querySelectorAll(":scope > .pn-section")].map(s => s.dataset.pnKey), animationHidden: !shown(papp.element.querySelector('.tab[data-tab="animation"]')) };
  game.settings.set("penumbra", "lightConfig.compact", true);

  /* 5. Players get the compact layout but no Penumbra sections. */
  game.user.isGM = false;
  const napp = mkApp(mkDoc("N1"), 0);
  napp.element.style.top = "2800px";
  await render(napp);
  out.player = { compact: napp.element.classList.contains("pn-compact"), sections: napp.element.querySelectorAll(".pn-section").length };
  game.user.isGM = true;
  napp.element.remove(); papp.element.remove();

  /* 6. Settings window: a heading per feature, collapsible. */
  const sform = document.createElement("form");
  const row = id => `<div class="form-group" data-setting-id="${id}"><label>${id}</label><input name="${id}"></div>`;
  sform.innerHTML = row("core.x") + ["penumbra.lightConfig.compact", "penumbra.softShadows.enabled", "penumbra.softShadows.lightSize", "penumbra.spot.enabled", "penumbra.sun.enabled", "penumbra.sun.updateStep"].map(row).join("");
  document.body.append(sform);
  Hooks.callAll("renderSettingsConfig", { setPosition() {} }, sform);
  Hooks.callAll("renderSettingsConfig", { setPosition() {} }, sform);   // twice: no duplicate headings
  out.settings = { heads: [...sform.querySelectorAll(".pn-settings-head")].map(h => h.textContent.trim()) };
  sform.querySelector('.pn-settings-head[data-pn-feature="sun"]').click();
  out.settings.sunCollapsed = [...sform.querySelectorAll('[data-setting-id^="penumbra.sun."]')].every(r => !shown(r))
    && shown(sform.querySelector('[data-setting-id="penumbra.spot.enabled"]'));
  sform.remove();
  return out;
}, SHEET);

const shot = process.argv[2];
if (shot) await page.screenshot({ path: shot, clip: { x: 0, y: 0, width: 1180, height: 1300 } });
await browser.close();

let fails = 0;
const expect = (ok, msg) => { console.log(`${ok ? "ok  " : "FAIL"} ${msg}`); if (!ok) fails++; };
const errors = logs.filter(l => /PAGEERROR|error/i.test(l));
if (errors.length) console.log(errors.join("\n"));
const r = result;
expect(!errors.length, "no page errors");
expect(r.compact && r.navHidden, "compact: tab nav hidden");
expect(JSON.stringify(r.order) === JSON.stringify(["H:Basic Configuration", "T:basic", "S:pn:shadows", "S:pn:spot", "H:Light Animation", "T:animation", "H:Advanced Options", "T:advanced", "footer"]),
  `one column: Basic, then Penumbra's sections, then the other tabs (${r.order.join(" | ")})`);
expect(JSON.stringify(r.tabsShown) === "[true,true,false]", `all tabs shown, Advanced collapsed by default (${r.tabsShown})`);
expect(r.heads.every(([t, icon, chev]) => t && icon && chev), "tab headings carry the tab's label, icon and a chevron");
expect(r.hint.hidden && /angle of emission/.test(r.hint.tooltip ?? ""), "core hints become (?) tooltips");
expect(JSON.stringify(r.softFields) === JSON.stringify(["flags.penumbra.shadows.mode", "flags.penumbra.shadows.size", "flags.penumbra.shadows.darkness"]), `Soft Shadows fields named after flags.penumbra.shadows (${r.softFields})`);
expect(r.spotMake, "an ordinary light offers Make spotlight");
expect(r.fieldsetCollapsible, "core fieldsets collapse by their legend");
expect(r.refits > 0, "window refitted after layout");
expect(r.basicCollapsed && r.stored["tab:basic"] === true, "clicking a heading collapses its section and remembers it");
expect(r.afterRerender.heads === 3 && r.afterRerender.sections === 2 && r.afterRerender.basicStillCollapsed && r.afterRerender.order[1] === "T:basic" && r.afterRerender.keptEdit === "1.25",
  `re-render of a part: headings re-placed not duplicated, state kept, sections not rebuilt (${JSON.stringify(r.afterRerender)})`);
expect(r.formData.mode === "default" && r.formData.size === "1.25" && r.formData.dim === "40", `the form submits Penumbra's fields with core's (${JSON.stringify(r.formData)})`);
expect(r.coneDims && r.wallsOffDims && r.backOn, "Soft Shadows dimmed with a note for emission cones and lights walls don't block, live");
expect(r.converted.role === "source" && r.converted.target === "target" && r.converted.elevation >= 30, `Make spotlight: light becomes a source, target created, raised (${JSON.stringify(r.converted)})`);
expect(r.spotSheet.role === "source" && r.spotSheet.softGone, "spotlight sheet: Spotlight section for a source; Soft Shadows hidden (spotlights aren't softened)");
expect(["role", "targetId", "cone", "penumbra", "dropoff", "falloff", "range", "pool"].every(k => r.spotSheet.beam.includes(`flags.penumbra.spot.${k}`)), `beam fields (${r.spotSheet.beam})`);
expect(JSON.stringify(r.spotSheet.dimmed) === JSON.stringify(["config.angle", "config.attenuation", "config.bright", "config.dim", "rotation"]) && /IgnoredBySpot/.test(r.spotSheet.note),
  `fields a spotlight ignores are dimmed with a note (${r.spotSheet.dimmed})`);
expect(r.spotSheet.title === "SourceName" && /UpdateButton/.test(r.spotSheet.button), "sheet title and button renamed for spotlights");
expect(r.readout === "55°", `slider readout follows the slider (${r.readout})`);
expect(r.spotForm.role === "source" && r.spotForm.targetId && r.spotForm.cone === "55", "the form keeps role and target with the beam (safe for lights on the standalone module's flags)");
expect(r.unconverted.flags === null && r.unconverted.targetDeleted && r.unconverted.make && r.unconverted.soft && r.unconverted.dimmed === 0
  && r.unconverted.title === "Ambient Light Configuration" && r.unconverted.button === "Update Light Source",
  `Make ordinary light: flags null, target deleted, sheet back to normal (${JSON.stringify(r.unconverted)})`);
expect(r.target.note && r.target.fields === 0 && !r.target.soft && r.target.dimmed.length === 8 && r.target.dimmed.every(n => n.startsWith("config.")) && r.target.title === "TargetName",
  `spotlight target: note only, its light fields dimmed (${r.target.dimmed.length})`);
expect(!r.plain.compact && r.plain.nav && JSON.stringify(r.plain.inBasic) === '["pn:shadows","pn:spot"]' && r.plain.animationHidden,
  `compact off: core's tabs, Penumbra's sections at the end of Basic (${JSON.stringify(r.plain)})`);
expect(r.player.compact && r.player.sections === 0, "players: compact layout, no Penumbra sections");
expect(JSON.stringify(r.settings.heads) === JSON.stringify(["General", "SoftShadows", "Spot", "Sun"]) && r.settings.sunCollapsed,
  `settings window: one collapsible heading per feature (${r.settings.heads})`);
console.log(fails ? `${fails} FAILED` : "light config checks passed");
process.exit(fails ? 1 : 0);
