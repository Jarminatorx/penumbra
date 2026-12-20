import { MODULE_ID } from "../core/ids.js";
import { FLAGS } from "../core/flag-schema.js";
import { flagField, readFlag } from "../host/flags.js";
import { wallProfileVersion } from "../host/heights.js";

const L = key => game.i18n.localize(`PENUMBRA.Checks.${key}`);

const el = (tag, props = {}, children = []) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

const featureState = f => (f.active ? "on" : f.error ? `failed: ${f.error}` : f.on ? "not started" : "off");

export function checkState(checks) {
  const api = game.modules.get(MODULE_ID).api;
  const status = api.status();
  const state = {
    penumbra: status.version,
    foundry: game.version,
    system: `${game.system.id} ${game.system.version}`,
    wallProfile: wallProfileVersion(),
    features: Object.fromEntries(Object.entries(status.features).map(([name, f]) => [name, featureState(f)])),
    settings: Object.fromEntries((checks.settings ?? []).map(key => [key, game.settings.get(MODULE_ID, key)])),
  };
  const diagnose = checks.diagnose && api[checks.diagnose]?.diagnose;
  if (diagnose) {
    try { state.diagnose = diagnose(); }
    catch (err) { console.error(`${MODULE_ID} | checks | ${checks.diagnose}.diagnose() failed`, err); state.diagnose = `failed: ${err.message}`; }
  }
  return state;
}

export function checkReport(scene) {
  const checks = readFlag(scene, FLAGS.checks);
  const results = checks.results ?? {};
  return {
    scene: scene.name,
    state: checkState(checks),
    checks: checks.steps.map((step, i) => ({ group: step.group, title: step.title, result: results[i] ?? "unchecked" })),
    notes: checks.notes ?? "",
  };
}

function marked(scene, type, id) {
  const doc = scene.getEmbeddedCollection(type).find(d => readFlag(d, FLAGS.checkId) === id);
  if (!doc) throw new Error(`the scene has no ${type} marked "${id}"`);
  return doc;
}

const OPENERS = {
  settings: () => game.settings.sheet.render({ force: true }),
  sceneConfig: scene => scene.sheet.render({ force: true }),
};

const ACTIONS = {
  setting: (scene, { key, value }) => (game.settings.get(MODULE_ID, key) === value ? null : game.settings.set(MODULE_ID, key, value)),
  scene: (scene, { changes }) => scene.update(changes),
  update: (scene, { type, id, changes }) => marked(scene, type, id).update(changes),
  sheet: (scene, { type, id }) => marked(scene, type, id).sheet.render({ force: true }),
  open: (scene, { what }) => OPENERS[what](scene),
  gm: () => canvas.tokens.releaseAll(),
  viewer: async (scene, { id, x, y }) => {
    const token = marked(scene, "Token", id);
    await token.move([{ x, y, action: "displace" }]);
    canvas.tokens.activate();
    token.object.control({ releaseOthers: true });
  },
  pan: (scene, { x, y, scale }) => canvas.animatePan({ x, y, scale, duration: 300 }),
};

/** A step's view (null: none): the scene's baseline first, so every step starts from the same state whatever was shown before. */
export async function showStep(scene, index) {
  const checks = readFlag(scene, FLAGS.checks);
  const setup = index === null ? [] : checks.steps[index].setup;
  for (const action of [...checks.baseline, ...setup]) {
    const run = ACTIONS[action.do];
    if (!run) throw new Error(`unknown check action "${action.do}"`);
    await run(scene, action);
  }
}

function stateRows(state) {
  const flat = { ...state, features: undefined, settings: undefined, diagnose: undefined, ...state.features, ...state.settings };
  return Object.entries(flat).filter(([, v]) => v !== undefined)
    .map(([k, v]) => el("div", { className: "pn-check-row" }, [el("span", { textContent: k }), el("b", { textContent: String(v) })]));
}

function stepRow(app, checks, index) {
  const { scene } = app;
  const step = checks.steps[index];
  const result = checks.results?.[index];
  const mark = (value, label) => {
    const button = el("button", { type: "button", textContent: label, title: L(value === "pass" ? "Pass" : "Fail") });
    button.classList.toggle("active", result === value);
    button.addEventListener("click", () => scene.update({ [flagField(FLAGS.checks, `results.${index}`)]: result === value ? null : value }));
    return button;
  };
  const show = el("button", { type: "button", className: "pn-check-show", textContent: step.title, title: L("Show") });
  show.addEventListener("click", () => app.show(index));
  const row = el("li", { className: `pn-check-item ${result ?? ""}` }, [
    show, mark("pass", "✓"), mark("fail", "✗"), el("p", { textContent: step.text }),
  ]);
  row.classList.toggle("current", app.at === index);
  return row;
}

function panelBody(app) {
  const { scene } = app;
  const checks = readFlag(scene, FLAGS.checks);
  const notes = el("textarea", { value: checks.notes ?? "", placeholder: L("Notes"), rows: 3 });
  notes.addEventListener("change", () => scene.update({ [flagField(FLAGS.checks, "notes")]: notes.value }));
  const button = (label, onClick, disabled = false) => {
    const b = el("button", { type: "button", textContent: L(label), disabled });
    b.addEventListener("click", onClick);
    return b;
  };
  const state = el("div", { className: "pn-check-state" }, stateRows(checkState(checks)));
  const last = checks.steps.length - 1;
  const groups = [...new Set(checks.steps.map(s => s.group))];
  return el("div", { className: "pn-checks" }, [
    el("div", { className: "pn-check-nav" }, [
      button("Previous", () => app.show(app.at - 1), !(app.at > 0)),
      button("Next", () => app.show(app.at === null ? 0 : app.at + 1), app.at === last),
      button("Reset", () => app.show(null)),
    ]),
    ...groups.map(group => el("section", {}, [
      el("h4", { textContent: group }),
      el("ul", {}, checks.steps.map((s, i) => (s.group === group ? stepRow(app, checks, i) : null)).filter(Boolean)),
    ])),
    notes,
    button("Copy", async () => {
      await game.clipboard.copyPlainText(JSON.stringify(checkReport(scene)));
      ui.notifications.info(L("Copied"));
    }),
    el("details", {}, [el("summary", { textContent: L("State") }), state, button("Refresh", () => state.replaceChildren(...stateRows(checkState(checks))))]),
  ]);
}

let panel = null;
let CheckPanel = null;

function panelClass() {
  CheckPanel ??= class extends foundry.applications.api.ApplicationV2 {
    static DEFAULT_OPTIONS = {
      id: `${MODULE_ID}-checks`,
      classes: [`${MODULE_ID}-checks`],
      window: { title: "PENUMBRA.Checks.Title", resizable: true },
      position: { width: 380, height: 640, top: 80, left: 120 },
    };

    at = null;

    constructor(scene) {
      super();
      this.scene = scene;
    }

    get title() {
      return readFlag(this.scene, FLAGS.checks).title;
    }

    async show(index) {
      try {
        await showStep(this.scene, index);
        this.at = index;
      } catch (err) {
        console.error(`${MODULE_ID} | checks | step ${index} could not be shown`, err);
        ui.notifications.error(`${L("ShowFailed")} ${err.message}`);
      }
      await this.render();
    }

    async _renderHTML() {
      return panelBody(this);
    }

    _replaceHTML(result, content) {
      const open = content.querySelector("details")?.open;
      const scroll = content.scrollTop;
      content.replaceChildren(result);
      if (open) result.querySelector("details").open = true;
      content.scrollTop = scroll;
    }
  };
  return CheckPanel;
}

async function sync() {
  if (!game.user.isGM) return;
  const scene = canvas.scene;
  const bound = !!scene && !!readFlag(scene, FLAGS.checks);
  if (panel && (!bound || panel.scene !== scene)) {
    const old = panel;
    panel = null;
    await old.close();
  }
  if (!bound || panel) return;
  panel = new (panelClass())(scene);
  await panel.render({ force: true });
}

export function registerCheckPanel() {
  Hooks.on("canvasReady", sync);
  Hooks.on("updateScene", (scene, changes) => {
    if (scene !== canvas.scene || readFlag(changes, FLAGS.checks) === undefined) return;
    if (panel?.scene === scene) panel.render();
    else sync();
  });
  if (canvas.ready) sync();
}
