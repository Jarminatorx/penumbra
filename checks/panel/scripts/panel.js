import { FLAG, answerOf, checksOf, entriesOf, shown, stateRows, tally, testOf, testScenes } from "./steps.js";
import { keptSettings, needsReload, perform, putSettingsBack, setUp, switchForReload } from "./actions.js";
import { viewScene } from "./build.js";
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
  return el("div", { className: "gt-card" }, [
    el("h3", { textContent: L("IntroTitle") }),
    el("ol", { className: "gt-how" }, ["Intro1", "Intro2", "Intro3"].map(key => el("li", { textContent: L(key) }))),
    button("Start", () => app.show(app.entries.find(e => e.scene === canvas.scene)), { className: "gt-go" }),
  ]);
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
      ...(kept?.[i] ? [el("pre", { className: "gt-output", textContent: kept[i].output })] : []),
      el("details", {}, [el("summary", { textContent: L("Code") }), el("code", { className: "gt-code", textContent: command.js })]),
    ]);
  });
}

/** A check's own buttons: each does its actions, and one with a `back` then offers the way back. */
function presses(app, entry) {
  const buttons = (entry.step.press ?? []).map((press, i) => {
    const flipped = app.pressed.has(i);
    const side = flipped ? press.back : press;
    const b = el("button", { type: "button", className: "gt-press", textContent: side.label });
    b.addEventListener("click", () => app.press(entry, i, side.actions, Boolean(press.back) && !flipped));
    return b;
  });
  return buttons.length ? [el("div", { className: "gt-presses" }, buttons)] : [];
}

const said = (label, text, className = "") => (text
  ? [el("div", { className: `gt-label ${className}`, textContent: L(label) }), el("p", { textContent: text })] : []);

function verdict(app, entry, value) {
  const answered = answerOf(entry) === value;
  const b = button(VERDICT[value], async () => {
    await entry.scene.update({ [`flags.${FLAG}.checks.results.${entry.index}`]: answered ? null : value });
    const next = app.entries[app.place + 1];
    if (!answered && next) await app.show(next);
  }, { className: `gt-verdict ${value}` });
  b.classList.toggle("active", answered);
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
  return el("div", { className: "gt-card" }, [
    el("div", { className: "gt-where", textContent: `${L("Check")} ${entry.label} · ${entry.scene.name}` }),
    el("h3", { textContent: step.title }),
    ...said("Did", step.did),
    button("Again", () => app.show(entry), { className: "gt-again" }),
    ...said("You", step.you),
    ...presses(app, entry),
    ...commands(entry),
    ...said("Look", step.look),
    ...said("PassIf", step.pass, "pass"),
    ...said("FailIf", step.fail, "fail"),
    el("div", { className: "gt-verdicts" }, [verdict(app, entry, "pass"), verdict(app, entry, "fail")]),
    noteField(entry),
  ]);
}

function bar(app) {
  const { entries, place } = app;
  const count = tally(entries);
  const arrow = (label, glyph, to) => {
    const b = el("button", { type: "button", className: "gt-arrow", textContent: glyph, title: L(label), ariaLabel: L(label), disabled: !to });
    b.addEventListener("click", () => app.show(to));
    return b;
  };
  const current = entries[place];
  const picker = el("button", { type: "button", className: "gt-picker", ariaExpanded: String(app.listOpen) }, [
    el("span", { className: "gt-picked", textContent: current ? `${current.label} · ${current.step.title}` : L("Choose") }),
    el("span", { className: "gt-count", textContent: game.i18n.format(`GUIDED_TEST.${count.failed ? "CountFailed" : "Count"}`, count) }),
    el("span", { className: "gt-caret", textContent: "▾" }),
  ]);
  picker.addEventListener("click", () => { app.listOpen = !app.listOpen; app.render(); });
  return el("header", { className: "gt-bar" }, [arrow("Previous", "‹", entries[place - 1]), picker, arrow("Next", "›", entries[place + 1])]);
}

function list(app) {
  const { entries } = app;
  const node = el("div", { className: "gt-list" }, app.scenes.map((scene, i) => el("section", {}, [
    el("h4", { textContent: `${i + 1} · ${scene.name}` }),
    el("ul", {}, entries.filter(e => e.scene === scene).map(e => entryRow(app, e))),
  ])));
  node.classList.toggle("open", app.listOpen);
  return node;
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

function panelBody(app) {
  return el("div", { className: "gt-panel" }, [
    bar(app),
    list(app),
    el("div", { className: "gt-main" }, [
      ...(app.busy ? [el("div", { className: "gt-busy", textContent: L("Busy") })] : []),
      currentCard(app), foot(app),
    ]),
  ]);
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

    leaving = false;

    // The check's buttons that now offer their way back, by place.
    pressed = new Set();

    constructor(test) {
      super();
      this.test = test;
    }

    get title() {
      return this.test;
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
      await this.working(async () => {
        await perform(scene, actions);
        if (flips) this.pressed.add(i);
        else this.pressed.delete(i);
      });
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
      return panelBody(this);
    }

    async _renderFrame(options) {
      const frame = await super._renderFrame(options);
      frame.querySelector('[data-action="close"]').remove();
      return frame;
    }

    // Escape closes the active window: the panel folds to its title bar instead, so the checks can't be lost.
    async close(options = {}) {
      if (this.leaving) return super.close(options);
      await this.minimize();
      return this;
    }

    _replaceHTML(result, content) {
      const open = content.querySelector(".gt-report details")?.open;
      const PANES = [".gt-list", ".gt-main"];
      const scroll = PANES.map(pane => content.querySelector(pane)?.scrollTop ?? 0);
      const same = content.querySelector(".gt-picked")?.textContent === result.querySelector(".gt-picked").textContent;
      content.replaceChildren(result);
      if (open) result.querySelector(".gt-report details").open = true;
      if (same) PANES.forEach((pane, i) => { result.querySelector(pane).scrollTop = scroll[i]; });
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

/** Carry on with the check that reloaded the page. Answers whether there was one. */
async function resume() {
  const saved = JSON.parse(sessionStorage.getItem(RESUME));
  if (!saved) return false;
  sessionStorage.removeItem(RESUME);
  const entry = entriesOf(testScenes(game.scenes, saved.test)).find(e => e.key === saved.key && e.index === saved.index);
  if (!entry) {
    console.error(`${FLAG} | the check that reloaded the page is gone`, saved);
    return false;
  }
  await openPanel(saved.test);
  await panel.show(entry);
  return true;
}

async function sync() {
  if (!game.user.isGM || await resume()) return;
  const test = testOf(canvas.scene);
  const kept = keptSettings();
  if (kept && kept.test !== test) await restoreSettings();
  if (!test) {
    if (panel) await closePanel();
    return;
  }
  if (panel?.test === test) await panel.arrived();
  else await openPanel(test);
}

async function onSceneChange(scene) {
  if (panel?.test !== testOf(scene)) return;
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

/** Open the panel whenever a GM views a guided test's scene. */
export function install() {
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
}
