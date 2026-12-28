import { redraw } from "./redraw.js";
import { FLAG, NOTES, answerOf, checksOf, conditionsOf, entriesOf, isComplete, noteFor, noteOf, plays, shortName, shown, stateRows, tally, testOf, testScenes } from "./steps.js";
import { hasSettings, keptSettings, needsReload, perform, putSettingsBack, runCode, setBack, setUp, switchForReload } from "./actions.js";
import { clearAnswer, clearAnswers, hidesComplete, restoreAnswers, setHidesComplete, updateChecks } from "./answers.js";
import { viewScene } from "./build.js";
import { tests, viewTest } from "./browse.js";
import { offer, running, panelHeld } from "./copies.js";
import { VERSION } from "./version.js";
import { L } from "./strings.js";
import { useOwnStylesheet } from "./look.js";
import { checkState, report, reportText, reports } from "./report.js";

export { report, reports };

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

/** A check in a list: its letter, its title and, on the right, its answer. */
function entryRow(app, entry) {
  const answer = answerOf(entry);
  const show = el("button", { type: "button", className: "gt-show", title: L("Show") }, [
    el("span", { className: "gt-number", textContent: `${entry.label.at(-1)}.` }),
    el("span", { textContent: entry.step.title }),
    el("span", { className: "gt-mark", textContent: GLYPH[answer] ?? "", title: L(VERDICT[answer] ?? "Unanswered") }),
  ]);
  show.addEventListener("click", () => app.show(entry));
  const row = el("li", { className: `gt-item ${answer ?? ""}` }, [show]);
  row.classList.toggle("current", app.isAt(entry));
  return row;
}

/** The test's checks under their scenes: the scene has the number and each check its letter. */
const checkSections = (app, row, entries = app.entries) => app.scenes.flatMap((scene, i) => {
  const own = entries.filter(e => e.scene === scene);
  return own.length ? [el("section", {}, [
    el("h4", { className: "gt-scene" }, [el("span", { className: "gt-number", textContent: i + 1 }), el("span", { textContent: scene.name })]),
    el("ul", {}, own.map(row)),
  ])] : [];
});

/** Runs a check's command as a macro would and keeps what it returned (or threw) on the scene, under the check. */
async function runCommand({ scene, index }, i, command) {
  let output;
  try { output = shown(await runCode(command.js)); }
  catch (err) {
    console.error(`${FLAG} | "${command.label}" failed`, err);
    output = `Error: ${err.message}`;
  }
  await updateChecks(scene, { outputs: { [index]: { [i]: { label: command.label, output } } } });
}

const commandButtons = entry => (entry.step.run ?? []).map((command, i) => {
  const run = el("button", { type: "button", className: "gt-run", textContent: command.label });
  run.addEventListener("click", () => runCommand(entry, i, command));
  return run;
});

/** What each command printed, under its name. */
function outputs(entry) {
  const kept = checksOf(entry.scene).outputs?.[entry.index];
  return (entry.step.run ?? []).map((command, i) => el("div", { className: "gt-printed", hidden: !kept?.[i] }, [
    el("div", { className: "gt-printed-by", textContent: command.label }),
    el("pre", { className: "gt-output", textContent: kept?.[i]?.output ?? "" }),
  ]));
}

/** A check's own buttons: each does its actions, and one with a `back` then offers the way back. */
const pressButtons = (app, entry) => (entry.step.press ?? []).map((press, i) => {
  const flipped = app.pressed.has(i);
  // Both labels take up room, so the button keeps its width and its neighbours their place.
  const b = el("button", { type: "button", className: "gt-press" }, [press, press.back].filter(Boolean).map(side =>
    el("span", { textContent: side.label, className: (side === press.back) === flipped ? "" : "gt-unseen" })));
  b.addEventListener("click", () => {
    const back = app.pressed.has(i);
    app.press(entry, i, (back ? press.back : press).actions, Boolean(press.back) && !back);
  });
  return b;
});

function verdict(app, entry, value) {
  const b = button(VERDICT[value], async () => {
    const answered = answerOf(entry) === value;
    await updateChecks(entry.scene, { results: { [entry.index]: answered ? null : value } });
    const next = app.entries[app.place + 1];
    if (answered) return;
    if (next) await app.show(next);
    else await app.showTest();
  }, { className: `gt-verdict ${value}` });
  b.classList.toggle("active", answerOf(entry) === value);
  return b;
}

function noteField(entry) {
  const { scene, index } = entry;
  const answer = answerOf(entry);
  const field = el("textarea", { className: "gt-note", value: noteOf(entry) ?? "", ariaLabel: L("Notes"), rows: 2 });
  field.addEventListener("change", () => updateChecks(scene, { [NOTES[answer]]: { [index]: field.value } }));
  return field;
}

/** An answered check's note, there once it has text or a "with note" button asks for it. */
function noteBox(app, entry) {
  const answer = answerOf(entry);
  if (!answer || !(app.noteOpen || noteOf(entry))) return [];
  const next = () => app.entries[app.place + 1];
  return [keyed(answer, el("div", { className: "gt-note-box" }, [
    noteField(entry),
    next() ? button("NextCheck", () => app.show(next()), { className: "gt-small" }) : button("SeeResults", () => app.showTest(), { className: "gt-small" }),
  ]))];
}

/** Answer a check and open its note, begun with `opening` when there is one. */
async function answerAndNote(app, entry, answer, opening = "") {
  const { scene, index } = entry;
  // The field holds what was typed last; the scene may not have it yet.
  const field = answerOf(entry) === answer ? app.element.querySelector(".gt-note") : null;
  const written = field?.value ?? noteFor(entry, answer) ?? "";
  const note = written.startsWith(opening) ? written : `${opening} ${written}`;
  await updateChecks(scene, { results: { [index]: answer }, [NOTES[answer]]: { [index]: note } });
  await app.openNote();
}

/** An answer's two buttons: one goes straight on, the other waits for a note. */
const answerButtons = (app, entry, answer) => el("div", { className: "gt-answer" }, [
  verdict(app, entry, answer),
  button(`${VERDICT[answer]}Note`, () => answerAndNote(app, entry, answer), { className: `gt-with-note ${answer}` }),
]);

/** One part of a check: an icon and a sentence, then a row of buttons that stays put, then what they print. */
const part = ({ icon, name, text, beside = [], buttons = [], printed = [] }) => el("section", { className: "gt-part" }, [
  el("i", { className: `gt-icon fa-solid ${icon}`, title: name }),
  el("p", { className: "gt-line", textContent: text }),
  ...beside,
  ...(buttons.length ? [el("div", { className: "gt-buttons" }, buttons)] : []),
  ...printed,
]);

function parts(app, entry) {
  const { step } = entry;
  const again = plays(checksOf(entry.scene).baseline, step) ? [button("Again", () => app.show(entry), { className: "gt-small" })] : [];
  const buttons = [...pressButtons(app, entry), ...commandButtons(entry)];
  const act = part({ icon: "fa-hand-pointer", name: L("You"), text: step.you ?? L("You"), buttons, printed: outputs(entry) });
  // A test from before 0.11.0 has no `expect` and names the place to look.
  const see = part({ icon: "fa-eye", name: L("Expected"), text: step.expect ?? step.look, beside: again });
  return [...(step.you || buttons.length ? [act] : []), see];
}

const commentsOf = app => [...(app.element?.querySelectorAll(".gt-comment") ?? [])];

const commentsLabel = app => (commentsOf(app).length && commentsOf(app).every(d => d.open) ? "CollapseComments" : "ExpandComments");

function relabelComments(app) {
  const all = app.element.querySelector(".gt-expand");
  if (all) all.textContent = L(commentsLabel(app));
}

/** The choice to hide complete checks and, while some are hidden, a button that copies every check. The button keeps its place unseen: a redraw then keeps the checkbox and its focus. */
function filterRow(app) {
  const box = el("input", { type: "checkbox", checked: app.hideComplete });
  box.addEventListener("change", () => app.setHideComplete(box.checked));
  return el("div", { className: "gt-filter" }, [
    el("label", { className: "gt-hide", title: L("HideHint") }, [box, el("span", { textContent: L("HideComplete") })]),
    button("CopyAll", () => copyAll(app), { className: `gt-small gt-copy-all${app.hiddenEntries.length ? "" : " gt-unseen"}` }),
  ]);
}

/** The test's page: its checks with their answers. A title goes to its check, and a check's comment opens under it. */
function testCard(app) {
  const { entries, visibleEntries } = app;
  const all = button(commentsLabel(app), () => {
    const open = commentsOf(app).some(d => !d.open);
    for (const comment of commentsOf(app)) comment.open = open;
  }, { className: "gt-small gt-expand" });

  const row = entry => {
    const node = entryRow(app, entry);
    const note = noteOf(entry);
    if (!note) return node;
    const comment = el("details", { className: "gt-comment" }, [el("summary", { textContent: L("Comment") }), el("p", { textContent: note })]);
    comment.addEventListener("toggle", () => relabelComments(app));
    node.append(comment);
    return node;
  };
  return keyed("test", el("div", { className: "gt-card gt-results" }, [
    el("div", { className: "gt-summary" }, [
      el("div", { className: "gt-counts", textContent: countsOf(entries) }), ...(visibleEntries.some(noteOf) ? [all] : []),
    ]),
    filterRow(app),
    keyed(visibleEntries.map(e => e.label).join(" "), el("div", { className: "gt-list" }, visibleEntries.length
      ? checkSections(app, row, visibleEntries)
      : [el("p", { className: "gt-none", textContent: L("AllHidden") })])),
  ]));
}

const fullTitle = ({ label, step }) => `${label} · ${step.title}`;

function checkCard(app, entry) {
  const card = keyed(`${entry.scene.id} ${entry.index}`, el("div", { className: "gt-card" }, [
    ...parts(app, entry),
    ...noteBox(app, entry),
  ]));
  // The recorder reads this to tell which check is on show.
  card.dataset.check = fullTitle(entry);
  return card;
}

const criterion = (label, text, value) => el("div", { className: `gt-criterion ${value}` }, [
  el("div", { className: "gt-label", textContent: L(label) }), el("p", { textContent: text }),
]);

/** The foot of the test's page: the next check to answer, and the results once there are some. */
function testDock(app) {
  const { done, total } = tally(app.entries);
  const open = () => app.entries.filter(e => !answerOf(e));
  const go = () => app.show(open().find(e => e.scene === canvas.scene) ?? open()[0]);
  return keyed(`${done > 0} ${done < total}`, el("div", { className: "gt-dock gt-test-dock" }, [
    ...(done > 0 ? [
      button(app.hiddenEntries.length ? "CopyVisible" : "Copy", () => copyVisible(app), { className: done < total ? "gt-copy" : "gt-copy gt-go" }),
      button("Export", () => exportReport(app.test), { className: "gt-export" }),
    ] : []),
    ...(done < total ? [button(done ? "Continue" : "Start", go, { className: "gt-go" })] : []),
  ]));
}

/** The check's initial conditions: the footer's first row, a drawer that slides up over the card. */
function conditions(app, entry) {
  const details = el("details", {}, [
    el("summary", { textContent: L("State") }),
    el("p", { textContent: conditionsOf(entry.step) }),
  ]);
  const wrong = button("ConditionsWrong", () => {
    details.open = false;
    return answerAndNote(app, entry, "fail", L("ConditionsNote"));
  }, { className: "gt-small gt-wrong" });
  const reset = button("ResetTest", () => app.resetCheck(entry), { className: "gt-small gt-reset" });
  return el("div", { className: "gt-drawer-slot" }, [
    el("div", { className: "gt-drawer" }, [details, el("div", { className: "gt-drawer-buttons" }, [wrong, reset])]),
  ]);
}

/** The foot of a check, always in view: when to fail and when to pass, each over its button. */
function checkDock(app, entry) {
  const { pass, fail } = entry.step;
  return keyed(`${entry.scene.id} ${entry.index}`, el("div", { className: "gt-dock" }, [
    conditions(app, entry),
    el("div", { className: "gt-criteria" }, [criterion("FailIf", fail, "fail"), criterion("PassIf", pass, "pass")]),
    el("div", { className: "gt-verdicts" }, [answerButtons(app, entry, "fail"), answerButtons(app, entry, "pass")]),
  ]));
}

function segment(app, entry) {
  const answer = answerOf(entry);
  const name = `${fullTitle(entry)} (${L(VERDICT[answer] ?? "Unanswered")})`;
  const b = el("button", { type: "button", className: `gt-segment ${answer ?? ""}`, textContent: entry.label.at(-1), title: name, ariaLabel: name });
  b.classList.toggle("current", app.isAt(entry));
  b.addEventListener("click", () => app.show(entry));
  return b;
}

/** The checks of the scene on show. */
const strip = (app, { scene }) => keyed(scene.id, el("div", { className: "gt-strip" },
  app.entries.filter(e => e.scene === scene).map(e => segment(app, e))));

/** "3 passed, 1 failed", without the counts that are zero. */
function countsOf(entries) {
  const { total, done, failed } = tally(entries);
  return [["CountPass", done - failed], ["CountFail", failed], ["CountLeft", total - done]].filter(([, count]) => count)
    .map(([key, count]) => L(key, { count })).join(", ");
}

const menuRow = (icon, label, current, onClick) => {
  const show = el("button", { type: "button", className: "gt-show gt-page" }, [el("i", { className: `fa-solid ${icon}` }), el("span", { textContent: label })]);
  show.addEventListener("click", onClick);
  const row = el("li", { className: "gt-item" }, [show]);
  row.classList.toggle("current", current);
  return row;
};

/** Where the person can go from here: another test from the library; from a test the library, each check and the results. */
function menu(app) {
  const { page } = app;
  if (page === "library") return keyed(app.tests?.length, el("nav", { className: "gt-menu", hidden: !app.menuOpen }, testList(app)));
  const row = entry => {
    const node = entryRow(app, entry);
    node.classList.toggle("current", page === "check" && app.isAt(entry));
    return node;
  };
  return el("nav", { className: "gt-menu", hidden: !app.menuOpen }, [
    el("ul", {}, [menuRow("fa-book", L("Browser"), false, () => app.browse())]),
    ...checkSections(app, row),
    el("ul", {}, [menuRow("fa-flag-checkered", L("Results"), page === "test", () => app.showTest())]),
  ]);
}

/** The top of every page: where the person is, and the menu. */
function heading(app, title, { where, extra = [] } = {}) {
  const picker = el("button", { type: "button", className: "gt-picker", title: L("Menu"), ariaLabel: L("Menu"), ariaExpanded: String(app.menuOpen) }, [
    el("i", { className: "fa-solid fa-bars" }),
  ]);
  picker.addEventListener("click", () => app.toggleMenu());
  const scrim = el("div", { className: "gt-scrim", hidden: !app.menuOpen });
  scrim.addEventListener("click", () => app.toggleMenu());
  for (const control of extra) control.inert = app.menuOpen;
  return el("header", { className: "gt-heading" }, [
    el("div", { className: "gt-title" }, [...(where ? [el("div", { className: "gt-where", textContent: where })] : []), el("h2", { textContent: title })]),
    ...extra,
    picker, scrim, menu(app),
  ]);
}

/** Back and next, around the checks of the scene on show. */
function steps(app, entry) {
  const arrow = (label, glyph, by, className) => {
    const to = () => app.entries[app.place + by];
    const b = el("button", { type: "button", className: `gt-arrow ${className}`, textContent: glyph, title: L(label), ariaLabel: L(label), disabled: !to() });
    b.addEventListener("click", () => app.show(to()));
    return b;
  };
  return el("div", { className: "gt-steps" }, [arrow("Previous", "‹", -1, "gt-previous"), strip(app, entry), arrow("Next", "›", 1, "gt-next")]);
}

function testRow(app, entry) {
  const checks = entriesOf(entry.scenes);
  const count = L(checks.length === 1 ? "OneCheck" : "Checks", { count: checks.length });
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

const rowsOf = scene => stateRows(checkState(checksOf(scene).report))
  .map(([k, v]) => el("div", { className: "gt-row" }, [el("span", { textContent: k }), el("b", { textContent: v })]));

async function copyReport(app, entries, message) {
  await game.clipboard.copyPlainText(reportText(app.test, entries));
  ui.notifications.info(L(message, { count: entries.length, total: app.entries.length }));
}

const copyVisible = app => copyReport(app, app.visibleEntries, app.hiddenEntries.length ? "CopiedVisible" : "Copied");

const copyAll = app => copyReport(app, app.entries, "Copied");

const exportReport = test => foundry.utils.saveDataToFile(reportText(test), "application/json", `${test.slugify({ strict: true }) || FLAG}-results.json`);

const systemInfo = app => el("details", { className: "gt-fold" }, [el("summary", { textContent: L("System") }), ...rowsOf(app.scenes[0])]);

/** Name what an element was made for: a redraw replaces it, listeners and all, once that changes. */
function keyed(key, node) {
  node.dataset.key = key;
  return node;
}

function helpButton(app) {
  const help = el("button", { type: "button", className: "gt-help", ariaExpanded: String(app.helpOpen) }, [
    el("i", { className: "fa-solid fa-circle-question" }), el("span", { textContent: L("Help") }),
  ]);
  help.addEventListener("click", () => { app.helpOpen = !app.helpOpen; app.render(); });
  return help;
}

const helpText = () => el("section", { className: "gt-how" }, [
  el("h3", { textContent: L("IntroTitle") }),
  el("ol", {}, ["Intro1", "Intro2", "Intro3"].map(key => el("li", { textContent: L(key) }))),
]);

const PAGES = {
  library: app => [
    heading(app, L("Browser"), { extra: [helpButton(app)] }),
    keyed(app.tests?.length, el("div", { className: "gt-main gt-browser" }, [
      ...(app.helpOpen ? [helpText()] : []), el("p", { textContent: L("BrowseIntro") }), ...testList(app),
    ])),
  ],
  test: app => [
    heading(app, L("Results"), { where: app.test }),
    el("div", { className: "gt-main" }, [testCard(app), systemInfo(app)]),
    testDock(app),
  ],
  check: app => {
    const entry = app.entries[app.place];
    return [
      heading(app, entry.step.title, { where: `${entry.label}. ${entry.scene.name}` }),
      steps(app, entry),
      el("div", { className: "gt-main" }, [checkCard(app, entry)]),
      checkDock(app, entry),
    ];
  },
};

function panelBody(app) {
  const { page } = app;
  const [top, ...rest] = PAGES[page](app);
  // The menu holds the panel as a dialog does: nothing under it takes a click or the focus.
  for (const part of rest) part.inert = app.menuOpen;
  const node = el("div", { className: "gt-panel" }, [top, ...rest]);
  node.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !app.menuOpen) return;
    // Foundry would fold the window too.
    event.stopPropagation();
    app.toggleMenu();
  });
  return keyed([page, ...(app.test ? app.scenes.map(s => s.id) : [])].join(" "), node);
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
      window: { title: L("Title"), resizable: true },
      position: { width: 520, height: 740, top: 80, left: 120 },
    };

    // The check on show, by its scene's key: a scene built again keeps its key and changes its id.
    at = null;

    busy = false;

    // The page asked for: "library", "test" or "check".
    asked = "test";

    helpOpen = false;

    menuOpen = false;

    // Every module's tests, once they are read.
    tests = null;

    leaving = false;

    noteOpen = false;

    hideComplete = hidesComplete();

    // The check's buttons that now offer their way back, by place.
    pressed = new Set();

    constructor(test) {
      super();
      this.test = test;
    }

    get title() {
      return this.page === "library" ? L("Title") : this.test;
    }

    /** The page on show. A panel without a test has only the library, and a check that is gone gives way to its test. */
    get page() {
      if (!this.test) return "library";
      return this.asked === "check" && this.place < 0 ? "test" : this.asked;
    }

    get scenes() {
      return testScenes(game.scenes, this.test);
    }

    get entries() {
      return entriesOf(this.scenes);
    }

    get hiddenEntries() {
      return this.hideComplete ? this.entries.filter(isComplete) : [];
    }

    get visibleEntries() {
      return this.hideComplete ? this.entries.filter(e => !isComplete(e)) : this.entries;
    }

    async setHideComplete(hide) {
      this.hideComplete = hide;
      setHidesComplete(hide);
      await this.render();
      relabelComments(this);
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
      this.menuOpen = false;
      await this.render();
      try {
        await work();
      } catch (err) {
        console.error(`${FLAG} | the scene could not be set up`, err);
        ui.notifications.error(`${L("ShowFailed")} ${err.message}`);
      }
      this.busy = false;
      // `arrived` ignores a scene the GM opens during the work. A page about to reload is on its way to the check's scene.
      if (!sessionStorage.getItem(RESUME)) this.forgetOther();
      await this.render();
    }

    /** Drop the check on show when the canvas holds another scene: it no longer describes what the GM sees. */
    forgetOther() {
      if (this.at?.key !== checksOf(canvas.scene)?.key) this.at = null;
    }

    async show(entry) {
      this.noteOpen = false;
      await this.setCheck(entry, setUp);
    }

    /** Put the check back at its initial conditions, and leave its answer and note as they are. */
    async resetCheck(entry) {
      if (this.busy) return;
      await clearAnswer(entry);
      await this.setCheck(entry, setBack);
    }

    /** Open a check and set its scene up with `prepare`: `setUp` or `setBack`. */
    async setCheck({ scene, key, index }, prepare) {
      this.at = { key, index };
      this.pressed = new Set();
      this.asked = "check";
      await this.working(async () => {
        if (needsReload(scene, index)) {
          await switchForReload(scene, index);
          sessionStorage.setItem(RESUME, JSON.stringify({ test: this.test, key, index, reset: prepare === setBack }));
          reload("Reloading");
          return;
        }
        await viewScene(scene);
        await prepare(scene, index);
      });
    }

    /** Go straight to the first check of the scene in view, in a test without answers. A check that reloads the page waits for Start. */
    async begin() {
      const { entries } = this;
      const first = entries.find(e => e.scene === canvas.scene);
      if (this.busy || !first || entries.some(answerOf) || !hasSettings(first.scene, first.index) || needsReload(first.scene, first.index)) return;
      await this.show(first);
    }

    async showTest() {
      Object.assign(this, { asked: "test", noteOpen: false, menuOpen: false });
      await this.render();
      this.element.querySelector(".gt-results .gt-item.current")?.scrollIntoView({ block: "nearest" });
    }

    async toggleMenu() {
      this.menuOpen = !this.menuOpen;
      await this.render();
      this.element.querySelector(this.menuOpen ? ".gt-menu :is(.current .gt-show, .gt-test.current)" : ".gt-picker")?.focus();
    }

    async openNote() {
      this.noteOpen = true;
      await this.render();
      const box = this.element.querySelector(".gt-note-box");
      const field = box.querySelector("textarea");
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
      box.scrollIntoView({ block: "nearest" });
    }

    async press({ scene }, i, actions, flips) {
      if (this.busy) return;
      await this.working(async () => {
        await perform(scene, actions);
        if (flips) this.pressed.add(i);
        else this.pressed.delete(i);
      });
    }

    /** Show the tests of every module. */
    async browse() {
      Object.assign(this, { asked: "library", noteOpen: false, menuOpen: false, tests: null });
      await this.render();
      this.tests = await tests();
      await this.render();
    }

    async openTest(entry) {
      if (entry.test === this.test) return this.showTest();
      return this.working(() => viewTest(entry));
    }

    async reset() {
      this.at = null;
      this.asked = "test";
      await this.working(async () => {
        await setUp(canvas.scene, null);
        await restoreSettings();
      });
    }

    async clear() {
      const sure = await foundry.applications.api.DialogV2.confirm({
        window: { title: L("Clear") }, content: `<p>${L("ClearSure")}</p>`, rejectClose: false,
      });
      if (!sure) return;
      await clearAnswers(this.test);
      await this.showTest();
    }

    /** The GM opened another of the test's scenes by hand. */
    async arrived() {
      if (this.busy) return;
      this.forgetOther();
      await this.render();
    }

    _getHeaderControls() {
      const controls = super._getHeaderControls();
      if (!this.test) return controls;
      return [
        { icon: "fa-solid fa-copy", label: L("Copy"), onClick: () => copyVisible(this) },
        { icon: "fa-solid fa-file-export", label: L("Export"), onClick: () => exportReport(this.test) },
        { icon: "fa-solid fa-rotate-left", label: L("Reset"), onClick: () => this.reset() },
        { icon: "fa-solid fa-eraser", label: L("Clear"), onClick: () => this.clear() },
        ...controls,
      ];
    }

    async _renderHTML() {
      const body = panelBody(this);
      // No style shows this: it tells the recorder and e2e specs when the scene is set up.
      body.classList.toggle("gt-busy", this.busy);
      return body;
    }

    // Foundry writes the title once, when it makes the frame.
    async _onRender(context, options) {
      await super._onRender(context, options);
      this.window.title.textContent = this.title;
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
  await restoreAnswers(saved.test);
  const entry = entriesOf(testScenes(game.scenes, saved.test)).find(e => e.key === saved.key && e.index === (saved.index ?? 0));
  if (!entry) {
    console.error(`${FLAG} | the check that reloaded the page is gone`, saved);
    return false;
  }
  await openPanel(saved.test);
  if (saved.index === null) {
    await viewScene(entry.scene);
    await panel.begin();
  } else {
    await (saved.reset ? panel.resetCheck(entry) : panel.show(entry));
  }
  return true;
}

async function sync() {
  if (!game.user.isGM || panelHeld() || await resume()) return;
  const test = testOf(canvas.scene);
  const kept = keptSettings();
  // The reload would land on the active scene: this keeps the test that was chosen.
  const restoring = kept && kept.test !== test && await restoreSettings();
  if (restoring && test) sessionStorage.setItem(RESUME, JSON.stringify({ test, key: checksOf(canvas.scene).key, index: null }));
  if (!test) {
    if (panel?.test) await closePanel();
    return;
  }
  await restoreAnswers(test);
  // The GM may have moved on meanwhile; that scene's own sync follows it.
  if (testOf(canvas.scene) !== test) return;
  if (panel?.test === test) {
    await panel.arrived();
    return;
  }
  await openPanel(test);
  if (!restoring) await panel.begin();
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
  useOwnStylesheet();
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
  return { browse, tests, openTest, sync };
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
    name: L("Browser"), label: L("OpenBrowser"), hint: L("BrowserHint"), icon: "fa-solid fa-list-check",
    type: menuClass(), restricted: true,
  }));
}
