// Volumetrics (scripts/effects/volumes/index.js, merged from penumbra-volumes 0.5.0) in headless Chromium with PIXI 7 and a small
// Foundry stand-in (game, canvas, Hooks):
// - settings (volumes.*) + keybinding registered, API built
// - one mesh per light with volumes on (point, spot, directional), none for lights with volumes off or spotlight
//   targets; Spotlights / Directional not running → drawn as point lights; the standalone module's flags still read
// - each mesh is masked and draws light inside its mask, nothing outside
// - the light sheet gets a Volumetrics tab; edits draw live; the sheet's Preview switch (off) shows the saved values;
//   closing reverts
// - drags (clones, proxies), quality levels, invisible elements skipped, this-client toggle, tear down
import { beforeAll, describe, expect, test } from "vitest";
import { chromium, newPage, serve, shotPath, writeDataUrl } from "./browser.mjs";

const run = page => page.evaluate(async () => {
  const r = {};

  // ---- Foundry stand-in ----
  const hooks = {};
  globalThis.Hooks = {
    on: (k, f) => (hooks[k] ??= []).push(f),
    once: (k, f) => (hooks[k] ??= []).push(f),
    callAll: (k, ...a) => (hooks[k] ?? []).forEach(f => f(...a))
  };
  // Foundry's own Performance Mode, Medium: Quality "auto" reads it (Quality 3).
  const settings = new Map([["performanceMode", 1]]), registered = {};
  const keybindings = {};
  globalThis.foundry = {
    utils: {
      hasProperty: (o, p) => p.split(".").reduce((x, k) => (x && k in x ? x[k] : undefined), o) !== undefined,
      // Foundry's Color.from for hex strings and numbers: rgb in 0–1.
      Color: { from: c => { const n = typeof c === "string" ? parseInt(c.replace("#", ""), 16) : Number(c); return { valid: Number.isFinite(n), rgb: [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255] }; } }
    }
  };
  // Like Foundry: the module's flat dotted keys resolve by name.
  const lang = await (await fetch("http://test/lang/en.json")).json();
  const { wallProfileStub } = await pageImport("http://test/test/unit/wall-profile-stub.js");
  globalThis.game = {
    i18n: { localize: k => (typeof lang[k] === "string" ? lang[k] : k) },
    settings: {
      register: (m, k, d) => { registered[k] = d; settings.set(k, d.default); },
      get: (m, k) => settings.get(k),
      set: async (m, k, v) => { settings.set(k, v); registered[k]?.onChange?.(v); },
      settings: { get: key => registered[key.replace(/^penumbra\./, "")] }
    },
    keybindings: { register: (m, k, d) => { keybindings[k] = d; } },
    modules: new Map([["penumbra", { active: true, version: "test", api: {} }], ["wall-profile", wallProfileStub()]]),
    user: { isGM: true }
  };
  const toasts = [];
  globalThis.ui = { notifications: { info: m => toasts.push(m), error: m => toasts.push(m), warn: m => toasts.push(m) } };

  const app = new PIXI.Application({ width: 1200, height: 600, backgroundColor: 0x15171c, antialias: false, preserveDrawingBuffer: true });
  document.body.appendChild(app.view);
  const stage = app.stage;
  const iface = new PIXI.Container();
  const floor = new PIXI.Graphics();
  floor.beginFill(0x15171c).drawRect(0, 0, 1200, 600).endFill();
  stage.addChild(floor, iface);

  const { setTypeState, typeState, recordLightType } = await pageImport("http://test/scripts/light/descriptor.js");
  // The two types as far as the descriptor reads them.
  recordLightType({ id: "spot", sizeUnit: "px", beam: ({ target, lamp, geom, cfg }) => ({ target, lamp, frameHeight: geom?.frame.h, inner: geom?.inner, outer: geom?.outer, dropoff: cfg?.dropoff }) });
  recordLightType({ id: "directional", sizeUnit: "deg", direction: state => ({ ...state }) });
  const circle = (cx, cy, r, k = 48) => Array.from({ length: k }, (_, i) => [cx + r * Math.cos(i / k * 2 * Math.PI), cy + r * Math.sin(i / k * 2 * Math.PI)]).flat();
  const mkLight = (id, x, y, flags, shape, extra = {}) => {
    const doc = { id, name: id, x, y, rotation: 0, hidden: false, config: { color: "#ffaa55", alpha: 0.6 }, flags, ...extra.doc };
    const light = { id, document: doc, lightSource: { active: true, x, y, radius: extra.radius ?? 150, shape: { points: shape }, _flags: { renderSoftEdges: false } }, ...extra.light };
    doc.object = light;
    for (const [lightType, state] of Object.entries(extra.state ?? {})) setTypeState(light, lightType, state);
    return light;
  };
  const vol = (extra = {}) => ({ enabled: true, falloff: "linear", rays: { brightness: 1.6 }, motes: { brightness: 1.2 }, mist: { brightness: 1.2 }, ...extra });
  const on = (more = {}) => ({ penumbra: { volumes: vol(), ...more } });
  const lights = [
    mkLight("point", 200, 300, on(), circle(200, 300, 150), { radius: 150 }),
    mkLight("off", 200, 300, { penumbra: { volumes: { enabled: false } } }, circle(200, 300, 150)),
    mkLight("plain", 200, 300, {}, circle(200, 300, 150)),
    mkLight("spot", 450, 80, on({ spot: { role: "source", targetId: "target" } }), circle(700, 400, 90), { state: { spot: { target: { x: 700, y: 400 }, geom: { frame: { h: 300 }, inner: 0.25, outer: 0.35 } } } }),
    mkLight("target", 700, 400, on({ spot: { role: "target" } }), circle(700, 400, 50)),
    mkLight("dir", 1000, 300, on({ directional: { altitude: 45 } }), [900, 0, 1200, 0, 1200, 600, 900, 600], { doc: { rotation: -45 }, state: { directional: { rotation: -45 } } }),
    // A light still on the standalone module's flags: read until migrated.
    mkLight("legacy", 400, 520, { "penumbra-volumes": { volume: vol() } }, circle(400, 520, 60), { radius: 60 })
  ];
  const sceneLights = new Map(lights.map(l => [l.id, l.document]));
  globalThis.canvas = {
    ready: true, app, stage, interface: iface,
    dimensions: { size: 100, distance: 5, distancePixels: 20, sceneRect: { x: 0, y: 0, width: 1200, height: 600 } },
    lighting: { placeables: lights, preview: new PIXI.Container() },
    scene: { lights: sceneLights },
    environment: { darknessLevel: 1 },
    visibility: { tokenVision: false }
  };

  // A pessimistic <range-picker>: its inner slider's events don't leave it, and
  // its own value only commits on release. The tab must still follow the slider.
  customElements.define("range-picker", class extends HTMLElement {
    connectedCallback() {
      if (this._r) return;
      const r = this._r = document.createElement("input");
      r.type = "range";
      for (const a of ["min", "max", "step", "value"]) if (this.hasAttribute(a)) r.setAttribute(a, this.getAttribute(a));
      r.addEventListener("input", e => e.stopPropagation());
      r.addEventListener("change", e => { e.stopPropagation(); this._v = r.value; });
      this.append(r);
    }
    get value() { return this._v ?? this.getAttribute("value"); }
    set value(v) { this._v = String(v); if (this._r) this._r.value = String(v); }
  });

  const shared = { ...await pageImport("http://test/scripts/host/settings/values.js"), ...await pageImport("http://test/scripts/host/settings/quality.js"), ...await pageImport("http://test/scripts/host/scene/canvas.js") };
  const V = await pageImport("http://test/scripts/effects/volumes/index.js");
  const { airColor } = await pageImport("http://test/scripts/core/light-color.js");
  const { host } = await pageImport("http://test/scripts/host/index.js");
  (await pageImport("http://test/scripts/host/settings/general.js")).feature.registerSettings();
  V.feature.registerSettings();
  V.feature.init(host);
  const tab = await pageImport("http://test/scripts/ui/sections/volumes.js");
  tab.installVolumesTab();
  const running = new Set(["spot", "directional"]);
  for (const id of ["spot", "directional"]) (await pageImport("http://test/scripts/host/lifecycle/feature.js")).defineFeature({ id, isActive: () => running.has(id) });
  const api = V.feature.ready();
  r.settingKeys = Object.keys(registered);
  r.enabledSetting = { scope: registered["volumes.enabled"].scope, requiresReload: registered["volumes.enabled"].requiresReload };
  r.keybinding = !!keybindings.volumesToggle;
  r.api = { refresh: typeof api.refresh, getVolume: typeof api.getVolume, active: V.feature.isActive() };
  // 0.50.12: the air's colour as Foundry treats a light's colour: black or none untinted; Color Intensity tints, never dims.
  {
    const blue = [0, 0.48, 1];
    r.air = { none: airColor(null, 0.5), black: airColor([0, 0, 0], 0.5), blackFull: airColor([0, 0, 0], 1),
      blue05: airColor(blue, 0.5), blue1: airColor(blue, 1), blue025: airColor(blue, 0.25), blue0: airColor(blue, 0) };
  }

  Hooks.callAll("canvasReady");
  const rootC = iface.children[0];
  r.rootName = rootC.name;
  for (let i = 0; i < 3; i++) app.ticker.update(performance.now() + i * 500);
  app.render();
  const ids = api.diagnose().lights.filter(l => l.drawn).map(l => l.id).sort();
  r.ids = ids;
  r.masked = rootC.children.map(h => h.children[1].mask === h.children[0]);
  r.defaultQuality = { setting: registered["general.quality"].default, level: shared.qualityLevel(),
    layers: rootC.children.map(h => { const c = h.children[1].children; return c.length === 2 ? { n: 2, texture: !!c[0].texture, motes: c[1].shader.program.fragmentSrc.includes("#define PART_MOTES 1") } : { n: c.length }; }) };

  // The air's noise drifts with performance.now: comparisons hold the clock so their looks compare like with like.
  const holdClock = () => {
    const real = performance.now.bind(performance), held = real();
    performance.now = () => held;
    return () => { performance.now = real; };
  };
  // Pixels: inside each light vs a dark spot outside every mask.
  const gl = app.renderer.gl;
  const px = (x, y, r = 30) => {
    const buf = new Uint8Array(4 * (2 * r) * (2 * r));
    gl.readPixels(x - r, 600 - y - r, 2 * r, 2 * r, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    let s = 0; for (let i = 0; i < buf.length; i += 4) s += (buf[i] + buf[i + 1] + buf[i + 2]) / 3;
    return s / (buf.length / 4);
  };
  const bg = px(600, 560);
  const pointV = px(230, 300), spotV = px(640, 330), dirV = px(1050, 300);
  Object.assign(r, { bg, pointV, spotV, dirV });

  // 0.50.14: walls stop a spotlight's beam in the air (Foundry's edges; heights unknown here: full height).
  {
    globalThis.CONST ??= { EDGE_SENSE_TYPES: { NONE: 0, LIMITED: 10, NORMAL: 20, PROXIMITY: 30, DISTANCE: 40 } };
    const nearLamp = () => px(495, 150, 12);
    const releaseClock = holdClock();
    api.refresh(); app.ticker.update(Math.max(performance.now(), app.ticker.lastTime) + 16); app.render();
    const before = { far: px(640, 330), near: nearLamp() };
    canvas.edges = new Map([["wall.w1", { id: "wall.w1", type: "wall", light: 20, a: { x: 395, y: 319 }, b: { x: 695, y: 91 } }]]);
    api.refresh(); app.ticker.update(Math.max(performance.now(), app.ticker.lastTime) + 16); app.render();
    const walled = { far: px(640, 330), near: nearLamp(), walls: api.diagnose().lights.find(l => l.id === "spot").beamWalls };
    canvas.edges = new Map([["wall.w1", { id: "wall.w1", type: "wall", light: 0, a: { x: 395, y: 319 }, b: { x: 695, y: 91 } }]]);
    api.refresh(); app.ticker.update(Math.max(performance.now(), app.ticker.lastTime) + 16); app.render();
    const open = px(640, 330);
    releaseClock();
    delete canvas.edges;
    api.refresh(); app.ticker.update(Math.max(performance.now(), app.ticker.lastTime) + 16); app.render();
    r.wall = { before, walled, open };
  }

  // 0.50.16: with token vision, volumes show within the tokens' lines of sight (not only where the floor is lit).
  {
    canvas.visibility.tokenVision = true;
    canvas.effects = { visionSources: new Map([["t", { active: true, los: { points: [0, 0, 400, 0, 400, 600, 0, 600] }, shape: { points: [0, 0, 50, 0, 50, 50, 0, 50] } }]]) };
    Hooks.callAll("sightRefresh"); app.ticker.update(Math.max(performance.now(), app.ticker.lastTime) + 16); app.render();
    const seen = { point: px(230, 300), spot: px(640, 330) };
    canvas.effects.visionSources = new Map();
    Hooks.callAll("sightRefresh"); app.render();
    const gmNone = px(230, 300);
    game.user.isGM = false;
    Hooks.callAll("sightRefresh"); app.render();
    const blind = px(230, 300);
    game.user.isGM = true;
    canvas.visibility.tokenVision = false; delete canvas.effects;
    Hooks.callAll("sightRefresh"); app.ticker.update(Math.max(performance.now(), app.ticker.lastTime) + 16); app.render();
    const back = px(640, 330);
    r.vision = { seen, blind, gmNone, back };
  }

  // 0.50.18: a token's art drawn after the Volumetrics layer (in its parent): the layer moves after it, so the air
  // is over the token; a token layer before it leaves it where it is.
  {
    const tokensLayer = new PIXI.Container(); tokensLayer.name = "TokenLayer";
    const tok = new PIXI.Graphics(); tok.beginFill(0x00ff00).drawRect(200, 280, 40, 40).endFill();
    tokensLayer.addChild(tok);
    iface.addChild(tokensLayer);
    canvas.tokens = { placeables: [{ mesh: tok }] };
    Hooks.callAll("createToken");
    app.ticker.update(Math.max(performance.now(), app.ticker.lastTime) + 16); app.render();
    const order = api.diagnose().order;
    const rootAt = iface.children.findIndex(c => c.name === "penumbra-volumes");
    const over = px(220, 300), green = app.renderer.extract.pixels(undefined, new PIXI.Rectangle(220, 300, 1, 1));
    r.tokenMesh = { moved: order.moved, after: order.after, rootAt, layerAt: iface.children.indexOf(tokensLayer), green: green[0] };
    tokensLayer.destroy({ children: true }); delete canvas.tokens;
    void over;
  }
  // 0.50.20: Foundry's token layer in the interface group (it draws token parts over the art): the air goes after it.
  {
    const layer = new PIXI.Container(); layer.name = "TokenLayer";
    const part = new PIXI.Graphics(); part.beginFill(0x00ff00).drawRect(200, 280, 40, 40).endFill();
    layer.addChild(part); layer.placeables = [{ mesh: null }];
    iface.addChild(layer);
    canvas.tokens = layer;
    Hooks.callAll("drawToken");
    app.ticker.update(Math.max(performance.now(), app.ticker.lastTime) + 16); app.render();
    const order = api.diagnose().order;
    const rootAt = iface.children.findIndex(c => c.name === "penumbra-volumes");
    const sightAt = iface.children.findIndex(c => c.name === "penumbra-volumes-sight");
    const p = app.renderer.extract.pixels(undefined, new PIXI.Rectangle(220, 300, 1, 1));
    r.tokenLayer = { after: order.after, rootAt, layerAt: iface.children.indexOf(layer), sightAt, red: p[0] };
    iface.removeChild(layer); layer.destroy({ children: true }); delete canvas.tokens;
  }
  // 0.50.21: over a token the air is lessened by its silhouette: 15% of a token in the air shows through; a token
  // above a spotlight's beam has none of it. (Black tokens: the pixel is the air alone.)
  {
    const white = new PIXI.Graphics(); white.beginFill(0xffffff).drawRect(0, 0, 4, 4).endFill();
    const tex = app.renderer.generateTexture(white);
    const mk = (x, y, elevation) => {
      const m = new PIXI.Sprite(tex); m.tint = 0x000000; m.width = m.height = 40; m.position.set(x - 20, y - 20);
      stage.addChildAt(m, 1);
      return { mesh: m, center: { x, y }, document: { elevation, height: 1 }, visible: true };
    };
    const releaseClock = holdClock();
    const air = (x, y) => { for (let i = 0; i < 3; i++) app.ticker.update(Math.max(performance.now(), app.ticker.lastTime) + 16); app.render(); return px(x, y, 6); };
    const tp = mk(230, 300, 0), ts = mk(640, 330, 0);
    const full = { point: air(230, 300), spot: air(640, 330) };
    canvas.tokens = { placeables: [tp, ts] };
    const inAir = { point: air(230, 300), spot: air(640, 330) };
    ts.document.elevation = 200;
    const over = air(640, 330);
    delete canvas.tokens;
    const back = air(640, 330);
    for (const t of [tp, ts]) stage.removeChild(t.mesh);
    releaseClock();
    r.tokenAir = { full, inAir, over, back };
    // 0.50.27: a white token in the air is lit by it (brighter than the air over a black one).
    const tw = mk(230, 300, 0); tw.mesh.tint = 0xffffff;
    canvas.tokens = { placeables: [tw] };
    const litW = air(230, 300);
    delete canvas.tokens; stage.removeChild(tw.mesh);
    r.tokenLit = { litW, black: inAir.point };
    // Under a beam (it passes over the token's head): the air over it; in it: the same; above it: none.
    const e = { beam: { inner: 0.2, outer: 0.3, axis: [0, 0, -1], h: 400 }, floorZ: 0, origin: [0, 0] };
    const ppu = shared.pxPerUnit();
    const geo = await pageImport("http://test/scripts/core/volume-geometry.js");
    const lampFt = 400 / ppu;
    const under = geo.beamOver(e, 60, 0, lampFt * 0.3, ppu), aside = geo.beamOver(e, 400, 0, lampFt * 0.3, ppu), inside = geo.beamCoverage(e, 0, 0, 0, lampFt * 0.3, ppu);
    r.beamOver = { under, aside, inside };
    tex.destroy(true);
  }
  // The token art drawn into a texture (a group not rendered in place) that a sprite later in the interface shows:
  // the layer goes after that sprite.
  {
    const group = new PIXI.Container(); group.name = "PrimaryLike"; group.renderable = false;
    const tok = new PIXI.Graphics(); tok.beginFill(0x00ff00).drawRect(200, 280, 40, 40).endFill();
    group.addChild(tok);
    group.renderTexture = PIXI.RenderTexture.create({ width: 1200, height: 600 });
    stage.addChildAt(group, 0);
    const show = new PIXI.Sprite(group.renderTexture); show.name = "ShowsPrimary";
    iface.addChild(show);
    canvas.tokens = { placeables: [{ mesh: tok }] };
    Hooks.callAll("createToken");
    app.ticker.update(Math.max(performance.now(), app.ticker.lastTime) + 16);
    const order = api.diagnose().order;
    const rootAt = iface.children.findIndex(c => c.name === "penumbra-volumes");
    r.renderTexture = { moved: order.moved, after: order.after, rootAt, showAt: iface.children.indexOf(show), stage: api.diagnose().stage };
    iface.removeChild(show); show.destroy(); stage.removeChild(group); group.renderTexture.destroy(true); group.destroy({ children: true }); delete canvas.tokens;
  }

  // 0.50.22: Foundry's vision parts (canvas.visibility.vision): the air shows within the sight lines whether lit or not,
  // and not where another module cut the vision (a strip behind a low wall drawn black into `light`).
  {
    const host = new PIXI.Container(), vision = new PIXI.Container(), light = new PIXI.Container();
    const losMask = new PIXI.Graphics(); losMask.beginFill(0xffffff).drawRect(0, 0, 10, 10).endFill();   // Foundry's own (screen-space here): replaced while drawn
    light.mask = losMask;
    const strip = new PIXI.Graphics(); strip.beginFill(0x000000).drawRect(150, 250, 100, 100).endFill();
    light.addChild(strip);
    vision.light = light; vision.addChild(light); host.addChild(vision);
    canvas.dimensions.rect = { x: 0, y: 0, width: 1200, height: 600 };
    canvas.visibility = { tokenVision: true, vision };
    canvas.effects = { visionSources: new Map([["t", { active: true, los: { points: [0, 0, 400, 0, 400, 600, 0, 600] } }]]) };
    Hooks.callAll("sightRefresh"); app.ticker.update(Math.max(performance.now(), app.ticker.lastTime) + 16); app.ticker.update(Math.max(performance.now(), app.ticker.lastTime) + 16); app.render();
    const seen = { open: px(100, 300, 8), strip: px(200, 300, 8), outside: px(640, 330, 8), tex: api.diagnose().sightTexture };
    const restored = light.mask === losMask && light.children.length === 1;
    canvas.visibility = { tokenVision: false }; delete canvas.effects; delete canvas.dimensions.rect;
    Hooks.callAll("sightRefresh"); app.ticker.update(Math.max(performance.now(), app.ticker.lastTime) + 16); app.ticker.update(Math.max(performance.now(), app.ticker.lastTime) + 16); app.render();
    const back = px(200, 300, 8);
    r.sight = { seen, restored, back };
  }

  // Spotlights and Directional not running: those lights are drawn as point lights.
  running.clear();
  api.refresh();
  const lightTypes = api.diagnose().lights.filter(l => l.drawn).map(l => l.lightType);
  r.lightTypes = lightTypes;
  running.add("spot").add("directional");
  api.refresh();

  const uniformsOf = h => h.children[1].children.find(c => c.shader).shader.uniforms;
  // Each tick one frame (16 ms) on from the ticker's latest time: performance.now() + 16 could land behind a time
  // an earlier tick had already set, and that tick then ran as no frame at all (timing-dependent failures).
  const tick = (n = 1) => { for (let i = 0; i < n; i++) app.ticker.update(Math.max(performance.now(), app.ticker.lastTime) + 16); };
  const diag = id => api.diagnose().lights.find(l => l.id === id && l.drawn);

  // ---- Light sheet: a stand-in for core's AppV2 AmbientLightConfig (tabs, changeTab) ----
  const navHTML = `<a data-action="tab" data-group="sheet" data-tab="basic" class="active"><i class="fa-solid fa-lightbulb"></i> <span>Basic</span></a>
    <a data-action="tab" data-group="sheet" data-tab="animation"><i class="fa-solid fa-play"></i> <span>Light Animation</span></a>
    <a data-action="tab" data-group="sheet" data-tab="advanced"><i class="fa-solid fa-cogs"></i> <span>Advanced</span></a>`;
  const el = document.createElement("form");
  el.innerHTML = `<div class="window-content"><nav class="sheet-tabs tabs">${navHTML}</nav>
    <section class="tab active" data-group="sheet" data-tab="basic"><div class="form-group"><input name="config.color" value="#ffaa55"><input name="config.alpha" type="number" value="0.6"></div></section>
    <section class="tab" data-group="sheet" data-tab="animation"><div class="form-group">core anim</div></section>
    <section class="tab" data-group="sheet" data-tab="advanced"></section>
    <footer class="form-footer"><button>Update</button></footer></div>`;
  document.body.appendChild(el);
  const sheet = {
    document: lights[2].document, element: el, tabGroups: { sheet: "basic" }, setPosition() {},
    changeTab(tab, group) {
      for (const t of el.querySelectorAll(`.tabs > [data-group="${group}"]`)) t.classList.toggle("active", t.dataset.tab === tab);
      for (const t of el.querySelectorAll(`.tab[data-group="${group}"]`)) t.classList.toggle("active", t.dataset.tab === tab);
      this.tabGroups[group] = tab;
    }
  };
  el.addEventListener("click", ev => { const a = ev.target.closest("[data-action=tab]"); if (a) sheet.changeTab(a.dataset.tab, a.dataset.group); });
  Hooks.callAll("renderAmbientLightConfig", sheet, el);
  const navs = [...el.querySelectorAll("nav > [data-tab]")].map(a => a.dataset.tab);
  r.navs = navs;
  const sec = el.querySelector(".pv-tab");
  r.section = { previousTab: sec.previousElementSibling.dataset.tab, group: sec.dataset.group, inForm: el.contains(sec) };
  const F = n => sec.querySelector(`[name="flags.penumbra.volumes.${n}"]`);
  r.fields = Object.fromEntries(["enabled", "brightness", "falloff", "distance", "sourceBlur", "sourceGlow",
    ...["rays", "motes", "mist"].flatMap(k => ["brightness", "density", "scale", "drift"].map(f => `${k}.${f}`))].map(n => [n, !!F(n)]));
  r.falloffOptions = F("falloff").options.length;
  const text = el.querySelector(".pv-tab").textContent + el.querySelector('nav [data-tab="volumes"]').textContent
    + [...el.querySelectorAll(".pv-tab [data-tooltip], .pv-tab option, .pv-tab [placeholder]")].map(n => (n.dataset.tooltip ?? "") + n.textContent + (n.placeholder ?? "")).join(" ");
  r.labelText = text;
  r.tabTitle = el.querySelector('nav [data-tab="volumes"]').textContent.trim();
  el.querySelector('nav [data-tab="volumes"]').click();
  r.tabClick = { active: sec.classList.contains("active"), group: sheet.tabGroups.sheet };

  // ---- Real time: edits draw on the next frame, no Update, no hooks ----
  r.plainEnabled = F("enabled").checked;
  F("enabled").checked = true; F("enabled").dispatchEvent(new Event("change", { bubbles: true }));
  tick();
  r.enableDraws = !!diag("plain");
  // A light with no look of its own uses the defaults: the look's fields show them, locked.
  r.useDefaults = { checked: F("useDefaults").checked, brightnessDisabled: F("brightness").disabled, raysDisabled: F("rays.brightness").disabled,
    locked: sec.classList.contains("pv-defaults"), enabledDisabled: F("enabled").disabled };
  F("useDefaults").checked = false; F("useDefaults").dispatchEvent(new Event("change", { bubbles: true }));
  r.ownLook = { brightnessDisabled: F("brightness").disabled, raysDisabled: F("rays.brightness").disabled, locked: sec.classList.contains("pv-defaults"),
    field: String(F("rays.brightness").value), drawn: String(diag("plain").volume.rays.brightness) };
  F("falloff").value = "inverseSquare"; F("falloff").dispatchEvent(new Event("change", { bubbles: true }));
  F("distance").value = "10"; F("distance").dispatchEvent(new Event("input", { bubbles: true }));
  tick();
  r.liveFalloff = diag("plain");
  for (const k of ["rays", "motes", "mist"]) { F(`${k}.brightness`).value = "0"; F(`${k}.brightness`).dispatchEvent(new Event("input", { bubbles: true })); }
  tick();
  r.zeroDrawn = !!diag("plain");
  F("rays.brightness").value = "2"; F("rays.brightness").dispatchEvent(new Event("input", { bubbles: true }));
  tick();
  r.perElement = diag("plain");

  // A slider moved with no events at all reaching us (the range-picker keeps them): read every frame.
  const rp = F("mist.brightness");
  r.rangePicker = { tag: rp.tagName, slider: !!rp.querySelector("input[type=range]") };
  rp.querySelector("input[type=range]").value = "1.5";
  tick();
  r.dragged = diag("plain");

  // An element too faint to see is sent as 0 (its noise is skipped).
  rp.querySelector("input[type=range]").value = "0.005";
  tick();
  const fu = rootC.children.map(uniformsOf).find(u => u.uLightType === 0 && Math.abs(u.uRays[0] - 2) < 1e-6);
  r.invisible = fu ? { mist0: fu.uMist[0] } : null;
  rp.querySelector("input[type=range]").value = "1.5";

  F("sourceBlur").value = "1.5"; F("rays.density").value = "2.5"; F("motes.scale").value = "6";
  tick();
  const pu = rootC.children.map(uniformsOf).find(u => u.uLightType === 0 && Math.abs(u.uRays[0] - 2) < 1e-6);
  r.shaderLook = pu ? { blur: pu.uBlur, raysDensity: pu.uRays[1], motesScale: pu.uMotes[2] } : null;
  r.tintFields = { rays: !!F("rays.tint"), motes: !!F("motes.tint"), mist: !!F("mist.tint"), fanDimmed: F("fan").closest(".form-group").classList.contains("pv-na") };
  F("mist.tint").value = "#0000ff"; tick();
  const tu = rootC.children.map(uniformsOf).find(u => u.uLightType === 0 && Math.abs(u.uRays[0] - 2) < 1e-6);
  r.mistTint = tu ? { mist: [...tu.uTintF].join(), raysAlpha: tu.uTintR[3] } : null;
  F("mist.tint").value = ""; tick();
  el.querySelector('[name="config.color"]').value = "#00ff00";
  tick();
  r.unsavedColor = diag("plain");

  // The sheet's Preview switch off (light-config.js): the light shows its saved values (here: volumes off).
  Hooks.callAll("penumbraSheetPreview", lights[2].document, false);
  tick();
  r.previewOffDrawn = !!diag("plain");
  Hooks.callAll("penumbraSheetPreview", lights[2].document, true);
  tick();
  r.previewOn = diag("plain");
  el.querySelector('[name="config.color"]').value = "#ffaa55";

  // A partial re-render (core replaces the nav part): tab comes back, section and unsaved values kept.
  el.querySelector("nav").innerHTML = navHTML.replace('class="active"', "");
  Hooks.callAll("renderAmbientLightConfig", sheet, el);
  r.rerender = { tabs: el.querySelectorAll('nav [data-tab="volumes"]').length, active: el.querySelector('nav [data-tab="volumes"]').classList.contains("active"),
    sections: el.querySelectorAll(".pv-tab").length, rays: String(F("rays.brightness").value) };

  sheet.changeTab("basic", "sheet");
  r.switchedBackActive = sec.classList.contains("active");
  Hooks.callAll("closeAmbientLightConfig", sheet);
  tick();
  r.closed = { drawn: !!diag("plain"), openSheets: api.diagnose().openSheets.length };
  el.remove();

  // ---- Defaults: world look → scene look → light (Use defaults / own look) ----
  const T = V._test;
  const mkDoc = (flags, parent = canvas.scene) => ({ id: "d" + Math.random(), flags, parent });
  const usesDef = mkDoc({ penumbra: { volumes: { enabled: true } } });
  const own = mkDoc({ penumbra: { volumes: { enabled: true, brightness: 3, rays: { brightness: 0.5 } } } });
  const forced = mkDoc({ penumbra: { volumes: { enabled: true, useDefaults: true, brightness: 3 } } });
  await game.settings.set("penumbra", "volumes.look", { brightness: 2, mist: { brightness: 4 } });
  r.worldLook = { brightness: T.volumeOf(usesDef).brightness, mist: T.volumeOf(usesDef).mist.brightness, enabled: T.volumeOf(usesDef).enabled };
  r.ownLookKept = { brightness: T.volumeOf(own).brightness, mist: T.volumeOf(own).mist.brightness };
  r.forcedBrightness = T.volumeOf(forced).brightness;
  canvas.scene.flags = { penumbra: { volumesLook: { brightness: 1.25 } } };
  r.sceneLook = { brightness: T.volumeOf(usesDef).brightness, mist: T.volumeOf(usesDef).mist.brightness };
  canvas.scene.flags = {};
  const offDef = mkDoc({ penumbra: { volumes: { enabled: false } } });
  r.offEnabled = T.volumeOf(offDef).enabled;

  // Save as world / scene default from a tab.
  const el2 = document.createElement("form");
  el2.innerHTML = el.innerHTML.replace(/<section class="tab pv-tab[\s\S]*?<\/section>/, "");
  el2.querySelectorAll(".pv-tab, .pv-nav").forEach(n => n.remove());
  document.body.appendChild(el2);
  const ownLight = mkLight("ownsheet", 300, 300, { penumbra: { volumes: { enabled: true, brightness: 3.5, motes: { brightness: 0.7 } } } }, circle(300, 300, 50));
  const sceneFlags = {};
  ownLight.document.parent = { flags: sceneFlags,
    setFlag: async (m, k, v) => { (sceneFlags[m] ??= {})[k] = structuredClone(v); },
    unsetFlag: async (m, k) => { delete sceneFlags[m]?.[k]; } };
  Hooks.callAll("renderAmbientLightConfig", { document: ownLight.document, tabGroups: {} }, el2);
  const sec2 = el2.querySelector(".pv-tab");
  r.ownSheet = { useDefaults: sec2.querySelector('[name="flags.penumbra.volumes.useDefaults"]').checked, brightnessDisabled: sec2.querySelector('[name="flags.penumbra.volumes.brightness"]').disabled };
  sec2.querySelector(".pv-save-world").click();
  await new Promise(r => setTimeout(r, 0));
  const wl = settings.get("volumes.look");
  r.savedWorld = { look: wl, toasts: toasts.length };
  sec2.querySelector(".pv-save-scene").click();
  await new Promise(r => setTimeout(r, 0));
  r.savedScene = structuredClone(sceneFlags);
  const ub = sec2.querySelector('[name="flags.penumbra.volumes.useDefaults"]');
  sec2.querySelector('[name="flags.penumbra.volumes.brightness"]').value = "0.4";
  ub.checked = true; ub.dispatchEvent(new Event("change", { bubbles: true }));
  r.ticked = { disabled: sec2.querySelector('[name="flags.penumbra.volumes.brightness"]').disabled, value: Number(sec2.querySelector('[name="flags.penumbra.volumes.brightness"]').value) };
  ub.checked = false; ub.dispatchEvent(new Event("change", { bubbles: true }));
  r.unticked = Number(sec2.querySelector('[name="flags.penumbra.volumes.brightness"]').value);

  // Scene config part: shows whether the scene has its own look; Clear drops it.
  const sceneBox = tab.buildSceneSection(ownLight.document.parent, { row: (l, h, c) => `<div class="pn-row">${l}${c}</div>`, button: (cls, i, l) => `<button type="button" class="${cls}">${l}</button>` });
  r.sceneClearButton = !!sceneBox.querySelector(".pn-scene-clear");
  sceneBox.querySelector(".pn-scene-clear").click();
  await new Promise(r => setTimeout(r, 0));
  r.cleared = { look: sceneFlags.penumbra.volumesLook, button: !!sceneBox.querySelector(".pn-scene-clear") };
  Hooks.callAll("closeAmbientLightConfig", { document: ownLight.document });
  el2.remove();
  await game.settings.set("penumbra", "volumes.look", {});

  const tel = document.createElement("form");
  tel.innerHTML = `<nav class="tabs">${navHTML}</nav><section class="tab" data-group="sheet" data-tab="animation"></section>`;
  Hooks.callAll("renderAmbientLightConfig", { document: lights[4].document, tabGroups: {} }, tel);
  r.targetTab = !!tel.querySelector(".pv-tab, nav [data-tab=volumes]");

  // ---- Dragging: core's drag clone (with _original) is drawn while the original's light is off ----
  const spot = lights[3];
  const before = diag("spot").origin;
  const clone = mkLight(null, 520, 140, spot.document.flags, circle(760, 440, 90), { light: { isPreview: true, _original: spot }, state: { spot: { target: { x: 760, y: 440 } } } });
  clone.document.id = null;
  spot.lightSource.active = false;
  const placedClone = Object.assign(new PIXI.Container(), clone);
  setTypeState(placedClone, "spot", typeState(clone, "spot"));
  canvas.lighting.preview.addChild(placedClone);
  Hooks.callAll("refreshAmbientLight", clone);   // as Foundry does for a drag clone
  tick();
  r.drag = diag("spot");
  canvas.lighting.preview.removeChildren();
  spot.lightSource.active = true;
  Hooks.callAll("destroyAmbientLight", clone); Hooks.callAll("lightingRefresh");
  tick();
  r.drop = { before, now: diag("spot") };

  // A drag clone with no light of its own: drawn as a proxy, the saved light's shape moved to the clone.
  const point = lights[0];
  const ghost = Object.assign(new PIXI.Container(), { document: { ...point.document, x: 260, y: 330 }, isPreview: true, _original: point, lightSource: null });
  canvas.lighting.preview.addChild(ghost);
  Hooks.callAll("refreshAmbientLight", ghost);
  tick();
  const pd = diag("point");
  r.proxy = pd;
  canvas.lighting.preview.removeChildren(); Hooks.callAll("destroyAmbientLight", ghost); tick();
  r.proxyGone = diag("point");

  // Saved update turning a light off (flags changed in place, as updateSource does).
  lights[0].document.flags.penumbra.volumes.enabled = false;
  Hooks.callAll("updateAmbientLight", lights[0].document, { flags: { penumbra: { volumes: { enabled: false } } } });
  tick();
  r.savedChangeDrawn = !!diag("point");
  lights[0].document.flags.penumbra.volumes.enabled = true;
  Hooks.callAll("updateAmbientLight", lights[0].document, { flags: { penumbra: { volumes: { enabled: true } } } });
  tick(2); app.render();

  // Daylight: dimmer.
  canvas.environment.darknessLevel = 0;
  // Two frames: the soft part is redrawn every other frame (Quality's `every`), so one frame may show the last one.
  app.ticker.update(Math.max(performance.now(), app.ticker.lastTime) + 3000); tick(); app.render();
  const dayV = px(230, 300);
  r.dayV = dayV;
  canvas.environment.darknessLevel = 1;
  app.ticker.update(performance.now() + 3500); app.render();

  // This-client toggle (setting and Shift+Alt+V).
  await game.settings.set("penumbra", "volumes.thisClient", false);
  app.ticker.update(performance.now() + 4000);
  r.toggleVisible = rootC.visible;
  keybindings.volumesToggle.onDown();
  app.ticker.update(performance.now() + 4500); app.render();
  r.keyToggle = { visible: rootC.visible, setting: settings.get("volumes.thisClient"), toast: toasts.at(-1) };

  // ---- Quality levels: a light cut by a straight wall stays sharp at every level ----
  const half = []; for (let i = 0; i <= 32; i++) { const a = Math.PI / 2 + Math.PI * i / 32; half.push(480 + 90 * Math.cos(a), 300 + 90 * Math.sin(a)); }
  lights.splice(0, lights.length, ...lights.filter(l => l.id !== "legacy"));
  const wallLight = mkLight("wall", 440, 300, { penumbra: { volumes: { enabled: true, falloff: "constant", sourceGlow: 0,
    rays: { brightness: 0 }, motes: { brightness: 0 }, mist: { brightness: 3, density: 3, scale: 3 } } } }, half, { radius: 90 });
  // Alone, so nothing else overlaps the wall line.
  const saved = [...lights];
  lights.splice(0, lights.length, wallLight);
  const edge = () => { app.render(); return { inside: px(477, 300, 1), outside: px(483, 300, 1), bg: px(360, 420, 1) }; };
  const LEVEL = { high: "5", medium: "3", low: "1" };

  // ---- Foundry's soft edge: the air fades over the same width as the light ----
  {
    // Foundry's mesher for a rectangle [x0, y0, x1, y0, x1, y1, x0, y1]: depth 0 on its outline, 1 at `offset` inside.
    foundry.canvas = { geometry: { PolygonMesher: class {
      constructor(points, { offset }) { Object.assign(this, { points, o: -offset }); }
      triangulate(g) {
        const [x0, y0, x1, , , y1] = this.points, o = this.o;
        g.getBuffer("aVertexPosition").update(new Float32Array([...this.points, x0 + o, y0 + o, x1 - o, y0 + o, x1 - o, y1 - o, x0 + o, y1 - o]));
        g.getBuffer("aDepthValue").update(new Float32Array([0, 0, 0, 0, 1, 1, 1, 1]));
        g.getIndex().update(new Uint16Array([0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7, 4, 5, 6, 4, 6, 7]));
        return g;
      }
    } } };
    class SoftSource { static EDGE_OFFSET = -8; }
    const flags = { penumbra: { volumes: { enabled: true, falloff: "constant", sourceGlow: 0, rays: { brightness: 0 }, motes: { brightness: 0 }, mist: { brightness: 3, density: 3, scale: 3 } } } };
    const boxed = mkLight("boxed", 100, 300, flags, [-60, 220, 180, 220, 180, 380, -60, 380], { radius: 400 });
    boxed.lightSource = Object.assign(new SoftSource(), boxed.lightSource);
    canvas.dimensions.sceneRect = { x: 40, y: 0, width: 1160, height: 600 };
    lights.splice(0, lights.length, boxed);
    const releaseClock = holdClock();
    r.softEdge = {};
    for (const q of ["high", "medium"]) {
      await game.settings.set("penumbra", "general.quality", LEVEL[q]);
      const look = soft => {
        boxed.lightSource._flags.renderSoftEdges = soft;
        api.refresh(); app.ticker.update(Math.max(performance.now(), app.ticker.lastTime) + 16); app.render();
        const back = px(300, 500, 1);
        return { rim: px(178, 300, 1) - back, middle: px(175, 300, 1) - back, within: px(160, 300, 1) - back, past: px(184, 300, 1) - back, offScene: px(20, 300, 1) - back };
      };
      r.softEdge[q] = { hard: look(false), soft: look(true), hardAgain: look(false) };
    }
    releaseClock();
    canvas.dimensions.sceneRect = { x: 0, y: 0, width: 1200, height: 600 };
    lights.splice(0, lights.length, wallLight);
  }
  r.levels = {};
  for (const q of ["high", "medium", "low"]) {
    await game.settings.set("penumbra", "general.quality", LEVEL[q]);
    tick(2);
    const e = edge(), dl = api.diagnose().lights;
    const w = dl.find(l => l.id === "wall" && l.drawn);
    r.levels[q] = { edge: e, texture: w.texture };
  }
  lights.splice(0, lights.length, ...saved);
  await game.settings.set("penumbra", "general.quality", "auto");
  tick(2);

  // The view rect follows a pan at once (stage position / scale / pivot), not a frame late (worldTransform).
  {
    const keep = { px: stage.pivot.x, py: stage.pivot.y, sx: stage.scale.x, sy: stage.scale.y, x: stage.position.x, y: stage.position.y };
    stage.pivot.set(keep.px + 300, keep.py + 100); stage.scale.set(2, 2);   // panned and zoomed, not rendered yet
    const vr = V._test.viewRect(), scr = app.renderer.screen;
    const want = [keep.px + 300 - keep.x / 2, keep.py + 100 - keep.y / 2, scr.width / 2, scr.height / 2];
    r.viewRect = { vr, want };
    stage.pivot.set(keep.px, keep.py); stage.scale.set(keep.sx, keep.sy);
  }
  const dataUrl = app.view.toDataURL("image/png");
  const held = [...V._test.state.entries.values()].map(e => e.rt).filter(Boolean);
  const scenewide = V._test.sceneTargets().filter(Boolean);
  r.targets = { entries: held.length, scenewide: scenewide.length, steps: held.every(t => t.width % 16 === 0 && t.height % 16 === 0), res: held.every(t => t.resolution === 1) };
  Hooks.callAll("canvasTearDown");
  r.targets.destroyed = [...held, ...scenewide].every(t => t.destroyed === true);
  r.tearDown = iface.children.length;
  return { r, dataUrl };});

let r;
beforeAll(async () => {
  const browser = await chromium.launch();
  try {
    const page = await newPage(browser, { viewport: { width: 1200, height: 600 } });
    await serve(page, "http://test", "<!doctype html><body></body>");
    await page.goto("http://test/");
    await page.addScriptTag({ url: "http://test/pixi.js" });
    const result = await run(page);
    r = result.r;
    const out = shotPath("penumbra-volume-pixi.png");
    if (out) writeDataUrl(out, result.dataUrl);
  } finally {
    await browser.close();
  }
});

const near = (a, b, eps = 1e-6) => a.forEach((v, i) => expect(Math.abs(v - b[i])).toBeLessThan(eps));
const ratio = (v, f) => v / Math.max(f, 1e-3);

test("settings (volumes.*)", () => {
  for (const k of ["enabled", "thisClient", "daylight", "defaultOn", "look"]) expect(r.settingKeys, k).toContain(`volumes.${k}`);
  expect(r.settingKeys).not.toContain("volumes.quality");
  expect(r.settingKeys).toContain("general.quality");
  expect(r.enabledSetting.scope).toBe("world");
  expect(r.enabledSetting.requiresReload).toBe(false);
});
test("keybinding (Shift+Alt+V)", () => {
  expect(r.keybinding).toBe(true);
});
test("api", () => {
  expect(r.api).toEqual({ refresh: "function", getVolume: "function", active: true });
});
test("air colour: none or black is white light", () => {
  near(r.air.none, [1, 1, 1]);
  near(r.air.black, [1, 1, 1]);
  near(r.air.blackFull, [1, 1, 1]);
});
test("air colour: full colour at Intensity 0.5 and above, paler below", () => {
  const blue = [0, 0.48, 1];
  near(r.air.blue05, blue);
  near(r.air.blue1, blue);
  near(r.air.blue025, [0.5, 0.74, 1]);
  near(r.air.blue0, [1, 1, 1]);
});
test("root at the bottom of the interface", () => {
  expect(r.rootName).toBe("penumbra-volumes");
});
test("one mesh per light with volumes (the standalone module's flags still read)", () => {
  expect(r.ids).toEqual(["dir", "legacy", "point", "spot"]);
});
test("each light's layer masked by its full-resolution shape", () => {
  expect(r.masked).not.toContain(false);
});
test("default quality: medium (soft part in a reduced-resolution texture + full-resolution motes)", () => {
  expect(r.defaultQuality.setting).toBe("auto");
  expect(r.defaultQuality.level).toBe(3);
  for (const l of r.defaultQuality.layers) expect(l).toEqual({ n: 2, texture: true, motes: true });
});
test("dark outside masks", () => {
  expect(r.bg).toBeLessThan(26);
});
test("point light draws", () => {
  expect(r.pointV).toBeGreaterThan(r.bg + 4);
});
test("spot beam draws", () => {
  expect(r.spotV).toBeGreaterThan(r.bg + 4);
});
test("directional draws", () => {
  expect(r.dirV).toBeGreaterThan(r.bg + 4);
});
test("a wall across a spotlight's beam: the air past it dark, before it kept", () => {
  const { before, walled } = r.wall;
  expect(walled.far).toBeLessThan(r.bg + 3);
  expect(before.far).toBeGreaterThan(r.bg + 4);
  expect(Math.abs(walled.near - before.near)).toBeLessThan(3);
  expect(walled.walls).toHaveLength(1);
});
test("a wall that lets light through doesn't stop the beam", () => {
  expect(Math.abs(r.wall.open - r.wall.before.far)).toBeLessThan(3);
});
test("token vision: volumes show within the line of sight (wider than the vision range), not outside it", () => {
  expect(r.vision.seen.point).toBeGreaterThan(r.bg + 4);
  expect(r.vision.seen.spot).toBeLessThan(r.bg + 3);
});
test("token vision with no vision source: a player sees nothing, the GM (no token selected) everything; no token vision: everything again", () => {
  expect(r.vision.blind).toBeLessThan(r.bg + 3);
  expect(r.vision.gmNone).toBeGreaterThan(r.bg + 4);
  expect(r.vision.back).toBeGreaterThan(r.bg + 4);
});
test("a token mesh drawn after the air: the Volumetrics layer moves after it (air over the token)", () => {
  const t = r.tokenMesh;
  expect(t.moved).toBeTruthy();
  expect(t.after).toBe("TokenLayer");
  expect(t.rootAt).toBe(t.layerAt + 1);
  expect(t.green).toBeGreaterThan(10);
});
test("the token layer in the interface: the air goes after it (over token parts)", () => {
  const t = r.tokenLayer;
  expect(t.after).toBe("TokenLayer");
  expect(t.rootAt).toBe(t.layerAt + 1);
  expect(t.sightAt === -1 || t.sightAt === t.rootAt + 1, `sight layer at ${t.sightAt}, root at ${t.rootAt}`).toBe(true);
  expect(t.red).toBeGreaterThan(10);
});
test("a token in the air: 15% of it shows through (the air over it at ~85%)", () => {
  const { full, inAir } = r.tokenAir;
  expect(ratio(inAir.point, full.point)).toBeGreaterThan(0.78);
  expect(ratio(inAir.point, full.point)).toBeLessThan(0.92);
  expect(ratio(inAir.spot, full.spot)).toBeGreaterThan(0.78);
  expect(ratio(inAir.spot, full.spot)).toBeLessThan(0.92);
});
test("a token flying above a spotlight's beam: no air over it; without tokens: the air back", () => {
  const { full, over, back } = r.tokenAir;
  expect(ratio(over, full.spot)).toBeLessThan(0.08);
  expect(Math.abs(back - full.spot)).toBeLessThan(2);
});
test("a token in the air is lit by it: a white one brighter than the air over a black one", () => {
  expect(r.tokenLit.litW).toBeGreaterThan(r.tokenLit.black + 8);
});
test("a beam over a token's head counts (beamOver), not one off to the side; straight under the lamp it's in it", () => {
  expect(r.beamOver.under).toBeGreaterThan(0.5);
  expect(r.beamOver.aside).toBe(0);
  expect(r.beamOver.inside).toBeGreaterThan(0.9);
});
test("token art shown through a render texture: the layer goes after what shows it", () => {
  const t = r.renderTexture;
  expect(t.moved).toBeTruthy();
  expect(t.after).toBe("ShowsPrimary");
  expect(t.rootAt).toBe(t.showAt + 1);
  expect(Array.isArray(t.stage)).toBe(true);
});
test("sight as Foundry draws it (sight lines all lit): air over unlit floor in sight, none in a cut strip or outside sight; Foundry's parts left as they were", () => {
  const { seen } = r.sight;
  expect(seen.open).toBeGreaterThan(r.bg + 4);
  expect(seen.strip).toBeLessThan(r.bg + 3);
  expect(seen.outside).toBeLessThan(r.bg + 3);
  expect(seen.tex).toBeTruthy();
  expect(r.sight.restored).toBe(true);
  expect(r.sight.back).toBeGreaterThan(r.bg + 4);
});
test("spot / directional off: still drawn, as points", () => {
  expect(r.lightTypes).toEqual(["point", "point", "point", "point"]);
});
test("Volumetrics tab next to Light Animation", () => {
  expect(r.navs).toEqual(["basic", "animation", "volumes", "advanced"]);
});
test("tab section after the animation section, in the form", () => {
  expect(r.section).toEqual({ previousTab: "animation", group: "sheet", inForm: true });
});
test("fields named after flags.penumbra.volumes: overall, falloff, distance, source blur / glow, 3 x 4 per element", () => {
  for (const [name, found] of Object.entries(r.fields)) expect(found, name).toBe(true);
  expect(r.falloffOptions).toBe(6);
});
test("all labels translated (no raw keys)", () => {
  expect(r.labelText).not.toMatch(/PENUMBRA|Volumes\./);
});
test("tab titled Volumetrics", () => {
  expect(r.tabTitle).toBe("Volumetrics");
});
test("clicking the tab shows it (core's changeTab)", () => {
  expect(r.tabClick).toEqual({ active: true, group: "volumes" });
});
test("plain light: off by default", () => {
  expect(r.plainEnabled).toBe(false);
});
test("live: enabling draws at once", () => {
  expect(r.enableDraws).toBe(true);
});
test("Use defaults: ticked for a light without its own look, look locked", () => {
  expect(r.useDefaults).toEqual({ checked: true, brightnessDisabled: true, raysDisabled: true, locked: true, enabledDisabled: false });
});
test("Use defaults off: the look's fields are its own (editable), starting from the defaults", () => {
  expect(r.ownLook.brightnessDisabled).toBe(false);
  expect(r.ownLook.raysDisabled).toBe(false);
  expect(r.ownLook.locked).toBe(false);
  expect(r.ownLook.field).toBe(r.ownLook.drawn);
});
test("live: falloff and distance (10 units = 200 px)", () => {
  expect(r.liveFalloff.falloff).toBe(5);
  expect(r.liveFalloff.distance).toBe(200);
});
test("live: all three elements at 0 hides it", () => {
  expect(r.zeroDrawn).toBe(false);
});
test("live: per-element value reaches the light", () => {
  expect(r.perElement.volume.rays.brightness).toBe(2);
  expect(r.perElement.volume.mist.brightness).toBe(0);
});
test("sliders are core range-pickers here", () => {
  expect(r.rangePicker).toEqual({ tag: "RANGE-PICKER", slider: true });
});
test("live: a slider still being dragged (no events, value not committed) is drawn", () => {
  expect(r.dragged.volume.mist.brightness).toBe(1.5);
});
test("an invisible element (brightness 0.005) is skipped in the shader", () => {
  expect(r.invisible.mist0).toBe(0);
});
test("live: source blur (px), density 2.5 and scale 6 reach the shader", () => {
  expect(Math.round(r.shaderLook.blur)).toBe(150);
  expect(Math.abs(r.shaderLook.raysDensity - 2.5)).toBeLessThan(1e-6);
  expect(Math.abs(r.shaderLook.motesScale - 6)).toBeLessThan(1e-6);
});
test("tint fields per element, fan row dimmed off directional", () => {
  expect(r.tintFields).toEqual({ rays: true, motes: true, mist: true, fanDimmed: true });
});
test("live: mist tint reaches the shader, rays keep the light's colour", () => {
  expect(r.mistTint.mist).toBe("0,0,1,1");
  expect(r.mistTint.raysAlpha).toBe(0);
});
test("live: the sheet's unsaved colour is drawn", () => {
  expect(r.unsavedColor.color).toEqual([0, 255, 0]);
});
test("Preview off: drawn from the saved values (this light: no volumes saved)", () => {
  expect(r.previewOffDrawn).toBe(false);
});
test("Preview on: the sheet's values again", () => {
  expect(r.previewOn).toBeTruthy();
  expect(r.previewOn.color).toEqual([0, 255, 0]);
});
test("re-render keeps one tab, still active, unsaved values kept", () => {
  expect(r.rerender).toEqual({ tabs: 1, active: true, sections: 1, rays: "2" });
});
test("switching back hides the tab", () => {
  expect(r.switchedBackActive).toBe(false);
});
test("closing without saving reverts", () => {
  expect(r.closed.drawn).toBe(false);
  expect(r.closed.openSheets).toBe(0);
});
test("world look: a light without its own look takes it (Enabled stays its own)", () => {
  expect(r.worldLook).toEqual({ brightness: 2, mist: 4, enabled: true });
});
test("a light with its own look keeps it", () => {
  expect(r.ownLookKept.brightness).toBe(3);
  expect(r.ownLookKept.mist).not.toBe(4);
});
test("Use defaults ticked on a light with its own look: the defaults win", () => {
  expect(r.forcedBrightness).toBe(2);
});
test("scene look over the world's (per key)", () => {
  expect(r.sceneLook).toEqual({ brightness: 1.25, mist: 4 });
});
test("a light using defaults that's off stays off", () => {
  expect(r.offEnabled).toBe(false);
});
test("a light with its own look: Use defaults unticked, look editable", () => {
  expect(r.ownSheet).toEqual({ useDefaults: false, brightnessDisabled: false });
});
test("Save as world default: the tab's look (not Enabled / Use defaults)", () => {
  const { look } = r.savedWorld;
  expect(look.brightness).toBe(3.5);
  expect(look.motes.brightness).toBe(0.7);
  expect(look).not.toHaveProperty("enabled");
  expect(look).not.toHaveProperty("useDefaults");
  expect(r.savedWorld.toasts).toBeGreaterThan(0);
});
test("Save as scene default: on the light's scene", () => {
  expect(r.savedScene.penumbra.volumesLook.brightness).toBe(3.5);
});
test("ticking Use defaults shows the defaults, locked", () => {
  expect(r.ticked).toEqual({ disabled: true, value: 3.5 });
});
test("unticking brings back what the light had in the tab", () => {
  expect(r.unticked).toBe(0.4);
});
test("scene part: this scene's own look, with a button to drop it", () => {
  expect(r.sceneClearButton).toBe(true);
});
test("Clear drops the scene's look", () => {
  expect(r.cleared.look).toBeFalsy();
  expect(r.cleared.button).toBe(false);
});
test("no tab on spotlight targets", () => {
  expect(r.targetTab).toBe(false);
});
test("drag: the volume follows the clone", () => {
  expect(r.drag.origin).toEqual([520, 140]);
});
test("drop: back to the saved light", () => {
  expect(r.drop.now.origin).toEqual(r.drop.before);
});
test("drag without a preview light: proxy at the clone's place", () => {
  expect(r.proxy.from).toBe("proxy");
  expect(r.proxy.origin).toEqual([260, 330]);
});
test("proxy gone after the drop", () => {
  expect(r.proxyGone.from).toBe("saved");
  expect(r.proxyGone.origin).toEqual([200, 300]);
});
test("saved change applies", () => {
  expect(r.savedChangeDrawn).toBe(false);
});
test("daylight dims volumes", () => {
  expect(r.dayV).toBeLessThan(r.pointV);
});
test("client toggle hides", () => {
  expect(r.toggleVisible).toBe(false);
});
test("Shift+Alt+V shows it again, with a notice", () => {
  expect(r.keyToggle.visible).toBe(true);
  expect(r.keyToggle.setting).toBe(true);
  expect(r.keyToggle.toast).toMatch(/Volumetrics on/);
});

describe("quality levels: a light cut by a straight wall stays sharp at every level", () => {
  // 0.17.0: the top level renders at half resolution, medium and low at a quarter.
  for (const [q, [lo, hi]] of Object.entries({ high: [80, 112], medium: [48, 64], low: [48, 64] })) {
    test(`${q}: wall cut sharp at full resolution`, () => {
      const { inside, outside, bg } = r.levels[q].edge;
      expect(inside).toBeGreaterThan(bg + 8);
      expect(Math.abs(outside - bg)).toBeLessThan(2);
    });
    test(`${q}: soft part in a ${q === "high" ? "half" : "quarter"}-resolution texture`, () => {
      const { texture } = r.levels[q];
      expect(texture).toBeTruthy();
      expect(texture[0]).toBeGreaterThanOrEqual(lo);
      expect(texture[0]).toBeLessThanOrEqual(hi);
    });
  }
});

test("view rect: the view now, not the last rendered frame", () => {
  const { vr, want } = r.viewRect;
  expect(vr).toBeTruthy();
  vr.forEach((v, i) => expect(Math.abs(v - want[i])).toBeLessThan(1e-6));
});
test("tear down", () => {
  expect(r.tearDown).toBe(0);
});
test("each light's small texture is sized in steps of 16 px, and every texture goes with the canvas", () => {
  expect(r.targets.entries).toBeGreaterThan(0);
  expect(r.targets).toMatchObject({ steps: true, res: true, destroyed: true });
});
  test.each(["high", "medium"])("the air fades over Foundry's soft edge and stays cut where the edge is hard (%s)", q => {
    const { hard, soft, hardAgain } = r.softEdge[q];
    expect(hard.rim).toBeGreaterThan(0.8 * hard.within);
    expect(soft.rim).toBeLessThan(0.3 * hard.rim);
    expect(soft.middle).toBeGreaterThan(soft.rim);
    expect(soft.middle).toBeLessThan(0.9 * hard.middle);
    expect(Math.abs(soft.within - hard.within)).toBeLessThan(2);
    for (const look of [hard, soft]) { expect(Math.abs(look.past)).toBeLessThan(1); expect(Math.abs(look.offScene)).toBeLessThan(1); }
    expect(hardAgain).toEqual(hard);
  });

