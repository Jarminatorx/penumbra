import { redraw } from "./redraw.js";
import { FLAG, answerOf, checksOf, entriesOf, needsRunTest, shortName, shown, stateRows, tally, testOf, testScenes } from "./steps.js";
import { keptSettings, needsReload, perform, putSettingsBack, setUp, switchForReload } from "./actions.js";
import { viewScene } from "./build.js";
import { tests, viewTest } from "./browse.js";
import { offer, running } from "./copies.js";
import { VERSION } from "./version.js";
import { checkState, report, reports } from "./report.js";

export { report, reports };

const L = key => game.i18n.localize(`GUIDED_TEST.${key}`);

const el = (tag, props = {}, children = []) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

const GLYPH = { pass: "✓", fail: "✗" };
const VERDICT = { pass: "Pass", fail: "Fail" };

const button = (label, onClick, { disabled = false, className = "" } = {}) => {
  const b = el("button", { type: "button", textContent: L(label), disabled, className });
  b.addEventListener("click", onClick);
  return b;
};

function entryRow(app, entry) {
  const answer = answerOf(entry);
  const show = el("button", { type: "button", className: "gt-show", textContent: entry.step.title, title: L("Show") });
  show.addEventListener("click", () => app.show(entry));
  const row = el("li", { className: `gt-item ${answer ?? ""}` }, [
    el("span", { className: "gt-mark", textContent: GLYPH[answer] ?? entry.label, title: L(VERDICT[answer] ?? "Unanswered") }), show,
  ]);
  row.classList.toggle("current", app.isAt(entry));
  return row;
}

function introCard(app) {
  return keyed(`${canvas.scene?.id} start`, el("div", { className: "gt-card" }, [
    el("h3", { textContent: L("IntroTitle") }),
    el("ol", { className: "gt-how" }, ["Intro1", "Intro2", "Intro3"].map(key => el("li", { textContent: L(key) }))),
    button("Start", () => app.show(app.entries.find(e => e.scene === canvas.scene)), { className: "gt-go" }),
  ]));
}

const AsyncFunction = (async () => {}).constructor;

/** Runs a check's command as a macro would and keeps what it returned (or threw) on the scene, under the check. */
async function runCommand({ scene, index }, i, command) {
  let output;
  try { output = shown(await new AsyncFunction(command.js)()); }
  catch (err) {
    console.error(`${FLAG} | "${command.label}" failed`, err);
    output = `Error: ${err.message}`;
  }
  await scene.update({ [`flags.${FLAG}.checks.outputs.${index}.${i}`]: { label: command.label, output } });
}

function commands(entry) {
  const kept = checksOf(entry.scene).outputs?.[entry.index];
  return (entry.step.run ?? []).map((command, i) => {
    const run = el("button", { type: "button", className: "gt-run", textContent: command.label });
    run.addEventListener("click", () => runCommand(entry, i, command));
    return el("div", { className: "gt-command" }, [
      run,
      el("pre", { className: "gt-output", textContent: kept?.[i]?.output ?? "", hidden: !kept?.[i] }),
      el("details", {}, [el("summary", { textContent: L("Code") }), el("code", { className: "gt-code", textContent: command.js })]),
    ]);
  });
}

/** A check's own buttons: each does its actions, and one with a `back` then offers the way back. */
function presses(app, entry) {
  const buttons = (entry.step.press ?? []).map((press, i) => {
    const side = () => (app.pressed.has(i) ? press.back : press);
    const b = el("button", { type: "button", className: "gt-press", textContent: side().label });
    b.addEventListener("click", () => app.press(entry, i, side().actions, Boolean(press.back) && !app.pressed.has(i)));
    return b;
  });
  return buttons.length ? [el("div", { className: "gt-presses" }, buttons)] : [];
}

const said = (label, text, className = "") => (text
  ? [el("div", { className: `gt-label ${className}`, textContent: L(label) }), el("p", { textContent: text })] : []);

function verdict(app, entry, value) {
  const b = button(VERDICT[value], async () => {
    const answered = answerOf(entry) === value;
    await entry.scene.update({ [`flags.${FLAG}.checks.results.${entry.index}`]: answered ? null : value });
    const next = app.entries[app.place + 1];
    if (!answered && next) await app.show(next);
  }, { className: `gt-verdict ${value}` });
  b.classList.toggle("active", answerOf(entry) === value);
  return b;
}

function noteField({ scene, index }) {
  const field = el("textarea", { className: "gt-note", value: checksOf(scene).notes?.[index] ?? "", placeholder: L("Notes"), rows: 2 });
  field.addEventListener("change", () => scene.update({ [`flags.${FLAG}.checks.notes.${index}`]: field.value }));
  return field;
}

function currentCard(app) {
  const entry = app.entries[app.place];
  if (!entry) return introCard(app);
  const { step } = entry;
  return keyed(`${entry.scene.id} ${entry.index}`, el("div", { className: "gt-card" }, [
    el("div", { className: "gt-where", textContent: `${L("Check")} ${entry.label} · ${entry.scene.name}` }),
    el("h3", { textContent: step.title }),
    ...said("Did", step.did),
    ...(needsRunTest(step) ? [button("Again", () => app.show(entry), { className: "gt-again" })] : []),
    ...said("You", step.you),
    ...presses(app, entry),
    ...commands(entry),
    ...said("Look", step.look),
    ...said("PassIf", step.pass, "pass"),
    ...said("FailIf", step.fail, "fail"),
    el("div", { className: "gt-verdicts" }, [verdict(app, entry, "pass"), verdict(app, entry, "fail")]),
    noteField(entry),
  ]));
}

function bar(app) {
  const { entries, place } = app;
  const count = tally(entries);
  const arrow = (label, glyph, by) => {
    const to = () => app.entries[app.place + by];
    const b = el("button", { type: "button", className: "gt-arrow", textContent: glyph, title: L(label), ariaLabel: L(label), disabled: !to() });
    b.addEventListener("click", () => app.show(to()));
    return b;
  };
  const current = entries[place];
  const picker = el("button", { type: "button", className: "gt-picker", ariaExpanded: String(app.listOpen) }, [
    el("span", { className: "gt-picked", textContent: current ? `${current.label} · ${current.step.title}` : L("Choose") }),
    el("span", { className: "gt-count", textContent: game.i18n.format(`GUIDED_TEST.${count.failed ? "CountFailed" : "Count"}`, count) }),
    el("span", { className: "gt-caret", textContent: "▾" }),
  ]);
  picker.addEventListener("click", () => { app.listOpen = !app.listOpen; app.browsing = false; app.render(); });
  return el("header", { className: "gt-bar" }, [arrow("Previous", "‹", -1), picker, arrow("Next", "›", 1)]);
}

function testRow(app, entry) {
  const checks = entriesOf(entry.scenes);
  const count = game.i18n.format("GUIDED_TEST.Checks", { count: checks.length });
  const open = el("button", { type: "button", className: "gt-test" }, [
    el("span", { textContent: shortName(entry) }),
    el("span", { className: "gt-count", textContent: entry.inWorld ? count : `${count} · ${L("Imports")}` }),
  ]);
  open.classList.toggle("current", entry.test === app.test);
  open.addEventListener("click", () => app.openTest(entry));
  return el("li", {}, [open]);
}

/** The tests of every module, for choosing another. */
function testList(app) {
  if (!app.tests) return [el("p", { className: "gt-none", textContent: L("Reading") })];
  if (!app.tests.length) return [el("p", { className: "gt-none", textContent: L("NoTests") })];
  return [...Map.groupBy(app.tests, entry => entry.module)].map(([module, group]) => el("section", {}, [
    el("h4", { textContent: module ?? L("ThisWorld") }),
    el("ul", {}, group.map(entry => testRow(app, entry))),
  ]));
}

function checkList(app) {
  const { entries } = app;
  return app.scenes.map((scene, i) => el("section", {}, [
    el("h4", { textContent: `${i + 1} · ${scene.name}` }),
    el("ul", {}, entries.filter(e => e.scene === scene).map(e => entryRow(app, e))),
  ]));
}

function list(app) {
  const turn = button(app.browsing ? "ThisTest" : "OtherTests", () => app.browse(!app.browsing), { className: "gt-turn" });
  const node = el("div", { className: "gt-list" }, [turn, ...(app.browsing ? testList(app) : checkList(app))]);
  node.classList.toggle("open", app.listOpen);
  return keyed(`${app.browsing} ${app.tests?.length}`, node);
}

const rowsOf = scene => stateRows(checkState(checksOf(scene).report))
  .map(([k, v]) => el("div", { className: "gt-row" }, [el("span", { textContent: k }), el("b", { textContent: v })]));

function foot(app) {
  const [first] = app.scenes;
  const state = el("div", { className: "gt-state" }, rowsOf(first));
  return el("footer", { className: "gt-report" }, [
    el("div", { className: "gt-nav" }, [
      button("Copy", async () => {
        await game.clipboard.copyPlainText(JSON.stringify(report(app.test)));
        ui.notifications.info(L("Copied"));
      }),
      button("Reset", () => app.reset()),
    ]),
    el("details", {}, [el("summary", { textContent: L("State") }), state, button("Refresh", () => state.replaceChildren(...rowsOf(first)))]),
  ]);
}

function browserBody(app) {
  return el("div", { className: "gt-panel" }, [el("div", { className: "gt-main gt-browser" }, [
    el("p", { textContent: L("BrowseIntro") }), ...testList(app),
  ])]);
}

/** Name what an element was made for: a redraw replaces it, listeners and all, once that changes. */
function keyed(key, node) {
  node.dataset.key = key;
  return node;
}

function panelBody(app) {
  if (!app.test) return browserBody(app);
  return keyed(app.scenes.map(s => s.id).join(" "), el("div", { className: "gt-panel" }, [
    bar(app),
    list(app),
    el("div", { className: "gt-main" }, [currentCard(app), foot(app)]),
  ]));
}

const RESUME = `${FLAG}.resume`;

function reload(message) {
  ui.notifications.info(L(message));
  foundry.utils.debouncedReload();
}

/** Put back the settings the last test changed; they take effect on a reload. */
export async function restoreSettings() {
  const changed = await putSettingsBack();
  if (changed) reload("Restoring");
  return changed;
}

let panel = null;
let GuidedTestPanel = null;

function panelClass() {
  GuidedTestPanel ??= class extends foundry.applications.api.ApplicationV2 {
    static DEFAULT_OPTIONS = {
      id: FLAG,
      classes: [FLAG],
      window: { title: "GUIDED_TEST.Title", resizable: true },
      position: { width: 460, height: 620, top: 80, left: 120 },
    };

    // The check on show, by its scene's key: a scene built again keeps its key and changes its id.
    at = null;

    busy = false;

    listOpen = false;

    // Whether the list shows every test instead of this one's checks, and the tests once they are read.
    browsing = false;

    tests = null;

    leaving = false;

    // The check's buttons that now offer their way back, by place.
    pressed = new Set();

    constructor(test) {
      super();
      this.test = test;
    }

    get title() {
      return this.test ?? L("Browser");
    }

    get scenes() {
      return testScenes(game.scenes, this.test);
    }

    get entries() {
      return entriesOf(this.scenes);
    }

    isAt({ key, index }) {
      return this.at?.key === key && this.at.index === index;
    }

    /** The place of the check on show in the test, or -1. */
    get place() {
      return this.entries.findIndex(e => this.isAt(e));
    }

    /** Hold the panel while `work` changes the scene, and say so when it fails. */
    async working(work) {
      this.busy = true;
      this.listOpen = false;
      await this.render();
      try {
        await work();
      } catch (err) {
        console.error(`${FLAG} | the scene could not be set up`, err);
        ui.notifications.error(`${L("ShowFailed")} ${err.message}`);
      }
      this.busy = false;
      await this.render();
    }

    async show({ scene, key, index }) {
      this.at = { key, index };
      this.pressed = new Set();
      await this.working(async () => {
        if (needsReload(scene, index)) {
          await switchForReload(scene, index);
          sessionStorage.setItem(RESUME, JSON.stringify({ test: this.test, key, index }));
          reload("Reloading");
          return;
        }
        await viewScene(scene);
        await setUp(scene, index);
      });
    }

    async press({ scene }, i, actions, flips) {
      if (this.busy) return;
      await this.working(async () => {
        await perform(scene, actions);
        if (flips) this.pressed.add(i);
        else this.pressed.delete(i);
      });
    }

    /** Show the tests of every module, or go back to this test's checks. */
    async browse(browsing = true) {
      Object.assign(this, { browsing, listOpen: true, tests: null });
      await this.render();
      if (!browsing) return;
      this.tests = await tests();
      await this.render();
    }

    async openTest(entry) {
      if (entry.test === this.test) return this.browse(false);
      return this.working(() => viewTest(entry));
    }

    async reset() {
      this.at = null;
      await this.working(async () => {
        await setUp(canvas.scene, null);
        await restoreSettings();
      });
    }

    /** The GM opened another of the test's scenes by hand: the check on show no longer describes the canvas. */
    async arrived() {
      if (this.busy) return;
      if (this.at?.key !== checksOf(canvas.scene).key) this.at = null;
      await this.render();
    }

    async _renderHTML() {
      const body = panelBody(this);
      // No style shows this: it tells the recorder and e2e specs when the scene is set up.
      body.classList.toggle("gt-busy", this.busy);
      return body;
    }

    async _renderFrame(options) {
      const frame = await super._renderFrame(options);
      if (this.test) frame.querySelector('[data-action="close"]').remove();
      return frame;
    }

    // Escape closes the active window: the panel folds to its title bar instead, so the checks can't be lost.
    async close(options = {}) {
      if (this.leaving || !this.test) {
        if (panel === this) panel = null;
        return super.close(options);
      }
      await this.minimize();
      return this;
    }

    _replaceHTML(result, content) {
      const [shown] = content.children;
      if (!shown) {
        content.replaceChildren(result);
        return;
      }
      const card = () => content.querySelector(".gt-card")?.dataset.key;
      const before = card();
      redraw(shown, result);
      if (card() !== before) content.querySelector(".gt-main").scrollTop = 0;
    }
  };
  return GuidedTestPanel;
}

async function closePanel() {
  const old = panel;
  panel = null;
  old.leaving = true;
  await old.close();
}

async function openPanel(test) {
  if (panel?.test === test) return;
  if (panel) await closePanel();
  panel = new (panelClass())(test);
  await panel.render({ force: true });
}

/** Carry on where the page reloaded: with a check, or with a scene (index null). Answers whether there was one. */
async function resume() {
  const saved = JSON.parse(sessionStorage.getItem(RESUME));
  if (!saved) return false;
  sessionStorage.removeItem(RESUME);
  const entry = entriesOf(testScenes(game.scenes, saved.test)).find(e => e.key === saved.key && e.index === (saved.index ?? 0));
  if (!entry) {
    console.error(`${FLAG} | the check that reloaded the page is gone`, saved);
    return false;
  }
  await openPanel(saved.test);
  if (saved.index === null) await viewScene(entry.scene);
  else await panel.show(entry);
  return true;
}

async function sync() {
  if (!game.user.isGM || await resume()) return;
  const test = testOf(canvas.scene);
  const kept = keptSettings();
  // The reload would land on the active scene: this keeps the test that was chosen.
  if (kept && kept.test !== test && await restoreSettings() && test) sessionStorage.setItem(RESUME, JSON.stringify({ test, key: checksOf(canvas.scene).key, index: null }));
  if (!test) {
    if (panel?.test) await closePanel();
    return;
  }
  if (panel?.test === test) await panel.arrived();
  else await openPanel(test);
}

async function onSceneChange(scene) {
  if (!panel?.test || panel.test !== testOf(scene)) return;
  if (panel.scenes.length) await panel.render();
  else await closePanel();
}

const entryAt = position => entriesOf(testScenes(game.scenes, testOf(canvas.scene)))[position];

/** Whether showing the check at a place in the test on the canvas reloads the page. */
export function willReload(position) {
  const { scene, index } = entryAt(position);
  return needsReload(scene, index);
}

/** The checks of the test on the canvas, in order. */
export const outline = () => entriesOf(testScenes(game.scenes, testOf(canvas.scene)))
  .map(({ label, scene, step }) => ({ label, scene: scene.name, title: step.title, hold: step.hold }));

async function toFront() {
  if (panel.minimized) await panel.maximize();
  panel.bringToFront();
}

/** Open the list of every module's tests. */
async function browse() {
  if (!panel) await openPanel(null);
  await toFront();
  await panel.browse();
}

/** Open a test by an entry of `tests()`. A scene of it already in view stays. */
async function openTest(entry) {
  if (testOf(canvas.scene) !== entry.test) await viewTest(entry);
  if (panel) await toFront();
}

function start() {
  Hooks.once("ready", () => {
    Hooks.on("canvasReady", sync);
    Hooks.on("updateScene", (scene, changes) => {
      if (foundry.utils.getProperty(changes, `flags.${FLAG}.checks`) === undefined) return;
      if (panel && panel.test === testOf(scene)) panel.render();
      else if (scene === canvas.scene) sync();
    });
    Hooks.on("deleteScene", onSceneChange);
    // While a first scene is still loading, canvasReady does this.
    if (canvas.ready || !game.scenes.viewed) sync();
  });
  return { browse, tests, openTest };
}

/** The settings window opens a menu by rendering its class. */
const menuClass = () => class extends foundry.applications.api.ApplicationV2 {
  async render() {
    await running().browse();
    return this;
  }
};

/**
 * Open the panel whenever a GM views a guided test's scene, and give `module`'s settings a button that lists every test.
 * Call it as the module loads. With several copies in a world, the newest runs for all of them.
 */
export function install(module) {
  offer(VERSION, start);
  Hooks.once("init", () => game.settings.registerMenu(module, FLAG, {
    name: "GUIDED_TEST.Browser", label: "GUIDED_TEST.OpenBrowser", hint: "GUIDED_TEST.BrowserHint", icon: "fa-solid fa-list-check",
    type: menuClass(), restricted: true,
  }));
}
