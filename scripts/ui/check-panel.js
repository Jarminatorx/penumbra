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
  // Foundry shows door icons on the token layer only.
  gm: () => { canvas.tokens.activate(); canvas.tokens.releaseAll(); },
  viewer: async (scene, { id, x, y }) => {
    const token = marked(scene, "Token", id);
    await token.move([{ x, y, action: "displace" }]);
    canvas.tokens.activate();
    token.object.control({ releaseOthers: true });
  },
  pan: (scene, { x, y, scale }) => canvas.animatePan({ x, y, scale, duration: 300 }),
};

const movesDoor = action => action.do === "update" && action.type === "Wall" && action.changes.ds !== undefined;

/** How long to wait after a door's move: its whole swing when a later action moves the same door again, so both moves show. */
function doorSwing(scene, action, later) {
  if (!movesDoor(action) || !later.some(next => movesDoor(next) && next.id === action.id)) return 0;
  const door = marked(scene, "Wall", action.id);
  return door.ds === action.changes.ds ? 0 : (door.animation?.duration ?? 0) + 250;
}

const changesOnReload = action => action.do === "setting" && action.reload === true && game.settings.get(MODULE_ID, action.key) !== action.value;

/**
 * A step's view (null: none): the scene's baseline first, so every step starts from the same state whatever was shown
 * before. Answers whether the step changed a setting that takes effect on reload.
 */
export async function showStep(scene, index) {
  const checks = readFlag(scene, FLAGS.checks);
  const setup = index === null ? [] : checks.steps[index].setup;
  const actions = [...checks.baseline, ...setup];
  const reload = actions.some(changesOnReload);
  for (const [i, action] of actions.entries()) {
    const run = ACTIONS[action.do];
    if (!run) throw new Error(`unknown check action "${action.do}"`);
    const swing = doorSwing(scene, action, actions.slice(i + 1));
    await run(scene, action);
    if (swing) await new Promise(resolve => setTimeout(resolve, swing));
  }
  return reload;
}

function stateRows(state) {
  const flat = { ...state, features: undefined, settings: undefined, diagnose: undefined, ...state.features, ...state.settings };
  return Object.entries(flat).filter(([, v]) => v !== undefined)
    .map(([k, v]) => el("div", { className: "pn-check-row" }, [el("span", { textContent: k }), el("b", { textContent: String(v) })]));
}

const GLYPH = { pass: "✓", fail: "✗" };

/** "2b": the step's group by number and its place in the group by letter. */
function stepLabel(checks, index) {
  const groups = [...new Set(checks.steps.map(s => s.group))];
  const group = checks.steps[index].group;
  const place = checks.steps.slice(0, index).filter(s => s.group === group).length;
  return `${groups.indexOf(group) + 1}${String.fromCharCode(97 + place)}`;
}

function stepRow(app, checks, index) {
  const step = checks.steps[index];
  const result = checks.results?.[index];
  const show = el("button", { type: "button", className: "pn-check-show", textContent: step.title, title: L("Show") });
  show.addEventListener("click", () => app.show(index));
  const row = el("li", { className: `pn-check-item ${result ?? ""}` }, [
    el("span", { className: "pn-check-mark", textContent: GLYPH[result] ?? stepLabel(checks, index), title: L(result ? (result === "pass" ? "Pass" : "Fail") : "Unanswered") }), show,
  ]);
  row.classList.toggle("current", app.at === index);
  return row;
}

const button = (label, onClick, { disabled = false, className = "" } = {}) => {
  const b = el("button", { type: "button", textContent: L(label), disabled, className });
  b.addEventListener("click", onClick);
  return b;
};

function introCard(app) {
  return el("div", { className: "pn-check-card" }, [
    el("h3", { textContent: L("IntroTitle") }),
    el("ol", { className: "pn-check-how" }, ["Intro1", "Intro2", "Intro3"].map(key => el("li", { textContent: L(key) }))),
    button("Start", () => app.show(0), { className: "pn-check-go" }),
  ]);
}

function currentCard(app, checks) {
  const { scene, at } = app;
  if (at === null) return introCard(app);
  const step = checks.steps[at];
  const result = checks.results?.[at];
  const last = checks.steps.length - 1;
  const verdict = (value, label) => {
    const b = button(label, async () => {
      const cleared = result === value;
      await scene.update({ [flagField(FLAGS.checks, `results.${at}`)]: cleared ? null : value });
      if (!cleared && at < last) await app.show(at + 1);
    }, { className: `pn-check-verdict ${value}` });
    b.classList.toggle("active", result === value);
    return b;
  };
  return el("div", { className: "pn-check-card" }, [
    el("div", { className: "pn-check-where", textContent: `${L("Check")} ${stepLabel(checks, at)} · ${step.group}` }),
    el("h3", { textContent: step.title }),
    ...(step.did ? [el("div", { className: "pn-check-label", textContent: L("Did") }), el("p", { textContent: step.did })] : []),
    el("div", { className: "pn-check-label", textContent: L("Expect") }),
    el("p", { textContent: step.text }),
    ...(step.you ? [el("div", { className: "pn-check-label", textContent: L("You") }), el("p", { textContent: step.you })] : []),
    el("div", { className: "pn-check-verdicts" }, [verdict("pass", "Pass"), verdict("fail", "Fail")]),
    button("Again", () => app.show(at), { className: "pn-check-again" }),
  ]);
}

function tally(checks) {
  const results = checks.steps.map((s, i) => checks.results?.[i]);
  return { total: results.length, done: results.filter(Boolean).length, failed: results.filter(r => r === "fail").length };
}

function bar(app, checks) {
  const { at } = app;
  const count = tally(checks);
  const arrow = (label, glyph, to, disabled) => {
    const b = el("button", { type: "button", className: "pn-check-arrow", textContent: glyph, title: L(label), ariaLabel: L(label), disabled });
    b.addEventListener("click", () => app.show(to));
    return b;
  };
  const picker = el("button", { type: "button", className: "pn-check-picker", ariaExpanded: String(app.listOpen) }, [
    el("span", { className: "pn-check-picked", textContent: at === null ? L("Choose") : `${stepLabel(checks, at)} · ${checks.steps[at].title}` }),
    el("span", { className: "pn-check-count", textContent: game.i18n.format(`PENUMBRA.Checks.${count.failed ? "CountFailed" : "Count"}`, count) }),
    el("span", { className: "pn-check-caret", textContent: "▾" }),
  ]);
  picker.addEventListener("click", () => { app.listOpen = !app.listOpen; app.render(); });
  return el("header", { className: "pn-check-bar" }, [
    arrow("Previous", "‹", at - 1, !(at > 0)),
    picker,
    arrow("Next", "›", at === null ? 0 : at + 1, at === count.total - 1),
  ]);
}

function list(app, checks) {
  const groups = [...new Set(checks.steps.map(s => s.group))];
  const node = el("div", { className: "pn-check-list" }, groups.map(group => el("section", {}, [
    el("h4", { textContent: group }),
    el("ul", {}, checks.steps.map((s, i) => (s.group === group ? stepRow(app, checks, i) : null)).filter(Boolean)),
  ])));
  node.classList.toggle("open", app.listOpen);
  return node;
}

function report(app, checks) {
  const { scene } = app;
  const notes = el("textarea", { value: checks.notes ?? "", placeholder: L("Notes"), rows: 3 });
  notes.addEventListener("change", () => scene.update({ [flagField(FLAGS.checks, "notes")]: notes.value }));
  const state = el("div", { className: "pn-check-state" }, stateRows(checkState(checks)));
  return el("footer", { className: "pn-check-report" }, [
    notes,
    el("div", { className: "pn-check-nav" }, [
      button("Copy", async () => {
        await game.clipboard.copyPlainText(JSON.stringify(checkReport(scene)));
        ui.notifications.info(L("Copied"));
      }),
      button("Reset", () => app.show(null)),
    ]),
    el("details", {}, [el("summary", { textContent: L("State") }), state, button("Refresh", () => state.replaceChildren(...stateRows(checkState(checks))))]),
  ]);
}

function panelBody(app) {
  const checks = readFlag(app.scene, FLAGS.checks);
  return el("div", { className: "pn-checks" }, [
    bar(app, checks),
    list(app, checks),
    el("div", { className: "pn-check-main" }, [
      ...(app.busy ? [el("div", { className: "pn-check-busy", textContent: L("Busy") })] : []),
      currentCard(app, checks), report(app, checks),
    ]),
  ]);
}

const RESUME = `${MODULE_ID}.checks.resume`;

let panel = null;
let CheckPanel = null;

function panelClass() {
  CheckPanel ??= class extends foundry.applications.api.ApplicationV2 {
    static DEFAULT_OPTIONS = {
      id: `${MODULE_ID}-checks`,
      classes: [`${MODULE_ID}-checks`],
      window: { title: "PENUMBRA.Checks.Title", resizable: true },
      position: { width: 460, height: 560, top: 80, left: 120 },
    };

    at = null;

    busy = false;

    listOpen = false;

    constructor(scene) {
      super();
      this.scene = scene;
    }

    get title() {
      return readFlag(this.scene, FLAGS.checks).title;
    }

    async show(index) {
      this.busy = true;
      this.listOpen = false;
      this.at = index;
      await this.render();
      try {
        const reload = await showStep(this.scene, index);
        if (reload) {
          sessionStorage.setItem(RESUME, JSON.stringify({ scene: this.scene.id, index }));
          ui.notifications.info(L("Reloading"));
          foundry.utils.debouncedReload();
        }
      } catch (err) {
        console.error(`${MODULE_ID} | checks | step ${index} could not be shown`, err);
        ui.notifications.error(`${L("ShowFailed")} ${err.message}`);
      }
      this.busy = false;
      await this.render();
    }

    async _renderHTML() {
      return panelBody(this);
    }

    _replaceHTML(result, content) {
      const open = content.querySelector("details")?.open;
      const PANES = [".pn-check-list", ".pn-check-main"];
      const scroll = PANES.map(pane => content.querySelector(pane)?.scrollTop ?? 0);
      content.replaceChildren(result);
      if (open) result.querySelector("details").open = true;
      PANES.forEach((pane, i) => { result.querySelector(pane).scrollTop = scroll[i]; });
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
  const resume = JSON.parse(sessionStorage.getItem(RESUME));
  sessionStorage.removeItem(RESUME);
  if (resume && resume.scene === scene.id) await panel.show(resume.index);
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
