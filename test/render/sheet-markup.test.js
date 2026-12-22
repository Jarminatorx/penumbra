// The markup and field names of everything Penumbra builds on a sheet, pinned whole: the Ambient Light sheet for each
// type of light, the Token sheet's section, the Scene config's rows, the Gobo window's panel and the scene-control
// tools. A file under __snapshots__/sheet-markup/ holds each; a move of a builder leaves them as they are.
import { beforeAll, describe, expect, test } from "vitest";
import { chromium } from "./browser.mjs";
import { SHEET, openSheetPage } from "./light-sheet-page.mjs";

let r, logs;
beforeAll(async () => {
  const browser = await chromium.launch();
  try {
    const opened = await openSheetPage(browser, { viewport: { width: 1180, height: 1300 } });
    logs = opened.logs;
    r = await opened.page.evaluate(async (SHEET) => {
      const at = path => pageImport(`http://t/scripts/${path}`);
      const settings = await at("host/settings/values.js");
      const general = await at("host/settings/general.js");
      const soft = await at("effects/soft-shadows/index.js");
      const spot = await at("light/types/spot/index.js");
      const dir = await at("light/types/directional/index.js");
      const vol = await at("effects/volumes/index.js");
      const bnc = await at("effects/bounce/index.js");
      const follow = await at("light/animate/follow.js");
      const lc = await at("ui/light-sheet/index.js");
      const { kit } = await at("ui/panel.js");
      const sc = await at("ui/scene-config.js");
      const features = { softShadows: soft, spot, directional: dir, volumes: vol, bounce: bnc };
      const { host } = await at("host/index.js");
      general.feature.registerSettings();
      (await at("ui/canvas/keys.js")).feature.registerSettings();
      for (const f of Object.values(features)) f.feature.registerSettings();
      for (const [name, f] of Object.entries(features)) {
        f.feature.init(host);
        if (name === "softShadows") (await at("effects/exposure.js")).feature.init(host);
      }
      for (const part of [follow, lc, sc, await at("ui/canvas/scene-controls.js")]) part.feature.init(host);

      const tick = () => new Promise(done => setTimeout(done, 0));
      // The kit draws the preview card's stage on a frame of its own, sized by the layout.
      const html = el => {
        const copy = el.cloneNode(true);
        for (const stage of copy.querySelectorAll(".pn-pv-cardstage")) stage.replaceChildren();
        return copy.outerHTML.replace(/></g, ">\n<");
      };
      const names = el => [...el.querySelectorAll("[name]")].map(f => f.getAttribute("name"));
      const lights = new Map();
      const tokens = [{ id: "tok1", name: "Hero" }, { id: "tok2", name: "Ogre <&>" }];
      const scene = {
        id: "scene", flags: {}, grid: { distance: 5, units: "ft" },
        tokens: Object.assign(tokens, { get: id => tokens.find(t => t.id === id) }),
        lights: { get: id => lights.get(id), has: id => lights.has(id), some: f => [...lights.values()].some(f) }
      };
      canvas.scene = scene;
      class AmbientLightDocument { static schema = { getField: () => undefined }; }
      const mkDoc = (id, flags = {}, more = {}) => {
        const doc = Object.assign(new AmbientLightDocument(), { id, uuid: `Scene.s.AmbientLight.${id}`, documentName: "AmbientLight", name: "", x: 1000, y: 1000, elevation: 10, rotation: 0, levels: ["lvA"], flags, parent: scene, ...more });
        doc.update = async () => {};
        lights.set(id, doc);
        return doc;
      };
      const mkApp = (doc, sheet = SHEET) => {
        const el = document.createElement("form");
        el.className = "application sheet ambient-light-config standard-form";
        el.innerHTML = sheet;
        document.body.append(el);
        const app = { document: doc, element: el, window: { title: el.querySelector(".window-title") }, tabGroups: {}, setPosition() {}, changeTab() {} };
        app.render = () => Hooks.callAll("renderAmbientLightConfig", app, app.element);
        return app;
      };
      const sheetOf = async (doc, sheet) => {
        localStorage.clear();
        const app = mkApp(doc, sheet);
        Hooks.callAll("renderAmbientLightConfig", app, app.element);
        await tick(); await tick();
        // The Preset row lists its presets once they have loaded.
        const presetList = app.element.querySelector(".pn-preset-select");
        for (let i = 0; presetList && !presetList.querySelector("optgroup"); i++) {
          if (i === 200) throw new Error("the Preset row never listed its presets");
          await new Promise(done => setTimeout(done, 10));
        }
        const out = { html: html(app.element), names: names(app.element) };
        Hooks.callAll("closeAmbientLightConfig", app);
        app.element.remove();
        return out;
      };

      const SET = {
        shadows: { mode: "off", bulb: 1.5, tint: "#336699" },
        gobo: { image: "custom", path: "worlds/w/a \"b\".webp", projection: "flat", scale: 4, tile: "mirror", spin: 10, drift: 1, blur: 0.4, gain: 2, strength: 0.5, bulbBlur: 2, coreOffset: -5 },
        bounce: { override: true, mode: "on", dim: true, strength: 0.4, spread: 0.6 },
        volumes: { enabled: true, useDefaults: false, brightness: 2, falloff: "linear", distance: 30, sourceBlur: 1, sourceGlow: 2, fan: 5, rays: { brightness: 1.5, tint: "#ff8800" }, mist: { scale: 0.5 } },
        follow: { token: "tok2", dx: 10, dy: -5, dz: 3, was: 0 }
      };
      const SPOT = { spot: { role: "source", targetId: "T1", cone: 40, penumbra: 5, dropoff: 2, falloff: 0.3, range: 60, dim: true }, gobo: { image: "stained", zoom: 2 }, bounce: { mode: "off" } };
      const DIRECTIONAL = { directional: { altitude: 35, orbit: "realtime", speed: 2, dayLength: 0.5, epoch: 1000, worldEpoch: 50 }, shadows: { size: 1 }, gobo: { image: "leaves", scale: 12 }, volumes: { enabled: true } };
      const noTabs = (() => {
        const box = document.createElement("div");
        box.innerHTML = SHEET;
        box.querySelector("nav").remove();
        for (const tab of box.querySelectorAll(".tab")) tab.replaceWith(...tab.children);
        return box.innerHTML;
      })();

      const out = { sheets: {}, token: {}, scene: {}, controls: {} };
      out.sheets.point = await sheetOf(mkDoc("P1"));
      out.sheets["point-set"] = await sheetOf(mkDoc("P2", { penumbra: structuredClone(SET) }, { name: "Lantern", config: { color: "#ffeecc", alpha: 0.5 } }));
      out.sheets.spot = await sheetOf(mkDoc("S1", { penumbra: structuredClone(SPOT) }, { name: "Spotlight (1)" }));
      out.sheets.target = await sheetOf(mkDoc("T1", { penumbra: { spot: { role: "target" }, follow: { token: "gone", dx: 0, dy: 0, dz: 0 } } }, { name: "Target (1)" }));
      out.sheets.directional = await sheetOf(mkDoc("D1", { penumbra: structuredClone(DIRECTIONAL) }, { name: "Directional Light (1)" }));
      out.sheets["point-no-tabs"] = await sheetOf(mkDoc("P3", { penumbra: structuredClone(SET) }), noTabs);
      game.settings.set("penumbra", "lightConfig.compact", false);
      out.sheets["point-core-spacing"] = await sheetOf(mkDoc("P4"));
      game.settings.set("penumbra", "lightConfig.compact", true);
      game.user.isGM = false;
      out.sheets["point-player"] = await sheetOf(mkDoc("P5", { penumbra: structuredClone(SET) }));
      game.user.isGM = true;

      {
        const tokenDoc = flags => ({ documentName: "Token", uuid: "Scene.s.Token.t1", elevation: 0, width: 1, height: 1, flags });
        const tokenSheet = (inner, doc) => {
          const form = document.createElement("form");
          form.innerHTML = inner;
          document.body.append(form);
          Hooks.callAll("renderTokenConfig", { document: doc, setPosition() {} }, form);
          Hooks.callAll("renderTokenConfig", { document: doc, setPosition() {} }, form);
          const result = { html: html(form), names: names(form) };
          Hooks.callAll("closeTokenConfig", { document: doc });
          form.remove();
          return result;
        };
        out.token["light-tab"] = tokenSheet('<section class="tab" data-tab="light"></section><footer></footer>', tokenDoc({ penumbra: { shadows: { mode: "off", size: 0.75, tint: "#112233" } } }));
        out.token.footer = tokenSheet('<div class="form-group"></div><footer class="form-footer"></footer>', tokenDoc({}));
        out.token.bare = tokenSheet('<div class="form-group"></div>', tokenDoc({}));
      }

      {
        const sceneSheet = (inner, doc) => {
          const form = document.createElement("form");
          form.innerHTML = inner;
          document.body.append(form);
          Hooks.callAll("renderSceneConfig", { document: doc }, form);
          Hooks.callAll("renderSceneConfig", { document: doc }, form);
          const result = { html: html(form), names: names(form) };
          form.remove();
          return result;
        };
        const tabbed = '<section class="tab" data-tab="basics"></section><section class="tab" data-tab="environment"><div class="form-group"><input name="environment.darknessLevel" type="range"></div></section><footer class="form-footer"></footer>';
        out.scene.world = sceneSheet(tabbed, { id: "sc1", flags: {} });
        out.scene.own = sceneSheet(tabbed, { id: "sc2", flags: { penumbra: { bounce: { point: "on", directional: false, tokens: true, strength: 0.7, spread: 1.5 }, volumesLook: { brightness: 1.25 } } } });
        out.scene["no-tabs"] = sceneSheet('<div class="form-group"></div><footer class="form-footer"></footer>', { id: "sc3", flags: {} });
      }

      {
        const toolsFor = () => {
          const controls = { lighting: { tools: {} } };
          Hooks.callAll("getSceneControlButtons", controls);
          return JSON.parse(JSON.stringify(controls.lighting.tools, (k, v) => (typeof v === "function" ? "function" : v)));
        };
        out.controls.gm = toolsFor();
        game.user.isGM = false;
        out.controls.player = toolsFor();
        game.user.isGM = true;
      }

      {
        const gobo = await at("ui/sections/gobo.js");
        const rows = (kind, flags) => {
          const parts = gobo.goboRows(kit.ui, kind, flags);
          const box = document.createElement("div");
          box.innerHTML = Object.entries(parts).map(([part, text]) => `<section data-part="${part}">${text}</section>`).join("");
          return { html: html(box), names: names(box) };
        };
        out.goboRows = { point: rows("point", SET.gobo), spot: rows("spot", SPOT.gobo), directional: rows("directional", DIRECTIONAL.gobo), blank: rows("point", null) };
        const panel = (doc) => {
          const box = document.createElement("div");
          box.innerHTML = gobo.panelRows({ doc });
          return { html: html(box), names: names(box) };
        };
        out.goboPanel = { point: panel(lights.get("P2")), spot: panel(lights.get("S1")), target: panel(lights.get("T1")), directional: panel(lights.get("D1")) };
      }

      {
        const gobo = await at("ui/sections/gobo.js");
        const panelNames = doc => { const box = document.createElement("div"); box.innerHTML = gobo.panelRows({ doc }); return names(box); };
        const rerendered = async doc => {
          const app = mkApp(doc);
          app.render(); await tick(); await tick();
          const tab = app.element.querySelector(".pv-tab");
          const field = tab.querySelector('[name="flags.penumbra.volumes.brightness"]');
          field.value = "4.5";
          app.render(); await tick(); await tick();
          const kept = { sameTab: app.element.querySelector(".pv-tab") === tab, value: app.element.querySelector('[name="flags.penumbra.volumes.brightness"]').value };
          Hooks.callAll("closeAmbientLightConfig", app);
          app.element.remove();
          return kept;
        };
        const read = async () => ({ projectionRow: panelNames(lights.get("S1")).includes("flags.penumbra.gobo.projection"), volumetrics: await rerendered(lights.get("S1")) });
        out.spotOn = await read();
        const { defineFeature } = await at("host/lifecycle/feature.js");
        let spotRuns = false;
        defineFeature({ id: "spot", isActive: () => spotRuns });
        try { out.spotOff = await read(); }
        finally { spotRuns = true; }
      }

      // Core's own colour and range elements: the fields that use them where Foundry has them.
      for (const tag of ["color-picker", "range-picker"]) customElements.define(tag, class extends HTMLElement {});
      out.sheets["point-core-elements"] = await sheetOf(mkDoc("P6", { penumbra: structuredClone(SET) }));
      return out;
    }, SHEET);
  } finally {
    await browser.close();
  }
});

const file = name => `./__snapshots__/sheet-markup/${name}`;

test("no page errors", () => {
  expect(logs.filter(l => /PAGEERROR|error/i.test(l))).toEqual([]);
});

test("with Spot off, a spot-flagged light's gobo panel and Volumetrics tab are a point light's", () => {
  const kept = { sameTab: true, value: "4.5" };
  expect(r.spotOn).toEqual({ projectionRow: false, volumetrics: kept });
  expect(r.spotOff).toEqual({ projectionRow: true, volumetrics: kept });
});

describe("the Ambient Light sheet", () => {
  for (const kind of ["point", "point-set", "spot", "target", "directional", "point-no-tabs", "point-core-spacing", "point-player", "point-core-elements"]) {
    test(`${kind}: markup and field names`, async () => {
      await expect(r.sheets[kind].html).toMatchFileSnapshot(file(`light-${kind}.html`));
      await expect(`${r.sheets[kind].names.join("\n")}\n`).toMatchFileSnapshot(file(`light-${kind}.names.txt`));
    });
  }
});

describe("the Token sheet's Soft Shadows section", () => {
  for (const place of ["light-tab", "footer", "bare"]) {
    test(`${place}: markup and field names`, async () => {
      await expect(r.token[place].html).toMatchFileSnapshot(file(`token-${place}.html`));
      await expect(`${r.token[place].names.join("\n")}\n`).toMatchFileSnapshot(file(`token-${place}.names.txt`));
    });
  }
});

describe("the Scene config's rows", () => {
  for (const which of ["world", "own", "no-tabs"]) {
    test(`${which}: markup and field names`, async () => {
      await expect(r.scene[which].html).toMatchFileSnapshot(file(`scene-${which}.html`));
      await expect(`${r.scene[which].names.join("\n")}\n`).toMatchFileSnapshot(file(`scene-${which}.names.txt`));
    });
  }
});

describe("the Gobo rows the sheet and the preview window share", () => {
  for (const kind of ["point", "spot", "directional", "blank"]) {
    test(`${kind}: markup and field names`, async () => {
      await expect(r.goboRows[kind].html).toMatchFileSnapshot(file(`gobo-rows-${kind}.html`));
      await expect(`${r.goboRows[kind].names.join("\n")}\n`).toMatchFileSnapshot(file(`gobo-rows-${kind}.names.txt`));
    });
  }
});

describe("the Gobo window's side panel", () => {
  for (const kind of ["point", "spot", "target", "directional"]) {
    test(`${kind}: markup and field names`, async () => {
      await expect(r.goboPanel[kind].html).toMatchFileSnapshot(file(`gobo-panel-${kind}.html`));
      await expect(`${r.goboPanel[kind].names.join("\n")}\n`).toMatchFileSnapshot(file(`gobo-panel-${kind}.names.txt`));
    });
  }
});

test("the Lighting controls gain the two Add tools for a GM and none for a player", async () => {
  await expect(`${JSON.stringify(r.controls, null, 2)}\n`).toMatchFileSnapshot(file("scene-controls.json"));
});
