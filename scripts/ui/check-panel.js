import { MODULE_ID } from "../core/ids.js";
import { flagField, readFlag } from "../host/flags.js";

const FLAG = "checks";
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
    wallProfile: game.modules.get("wall-profile")?.active ? game.modules.get("wall-profile").version : "off",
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
  const checks = readFlag(scene, FLAG);
  const results = checks.results ?? {};
  return {
    scene: scene.name,
    state: checkState(checks),
    checks: checks.groups.flatMap((group, g) => group.items.map((text, i) => ({ group: group.title, text, result: results[`${g}-${i}`] ?? "unchecked" }))),
    notes: checks.notes ?? "",
  };
}

function stateRows(state) {
  const flat = { ...state, features: undefined, settings: undefined, diagnose: undefined, ...state.features, ...state.settings };
  return Object.entries(flat).filter(([, v]) => v !== undefined)
    .map(([k, v]) => el("div", { className: "pn-check-row" }, [el("span", { textContent: k }), el("b", { textContent: String(v) })]));
}

function itemRow(scene, checks, key, text) {
  const result = checks.results?.[key];
  const mark = (value, label) => {
    const button = el("button", { type: "button", textContent: label, title: L(value === "pass" ? "Pass" : "Fail") });
    button.classList.toggle("active", result === value);
    button.addEventListener("click", () => scene.update({ [flagField(`${FLAG}.results.${key}`)]: result === value ? null : value }));
    return button;
  };
  return el("li", { className: `pn-check-item ${result ?? ""}` }, [el("span", { textContent: text }), mark("pass", "✓"), mark("fail", "✗")]);
}

function panelBody(scene) {
  const checks = readFlag(scene, FLAG);
  const notes = el("textarea", { value: checks.notes ?? "", placeholder: L("Notes"), rows: 3 });
  notes.addEventListener("change", () => scene.update({ [flagField(`${FLAG}.notes`)]: notes.value }));
  const copy = el("button", { type: "button", textContent: L("Copy") });
  copy.addEventListener("click", async () => {
    await game.clipboard.copyPlainText(JSON.stringify(checkReport(scene)));
    ui.notifications.info(L("Copied"));
  });
  const refresh = el("button", { type: "button", textContent: L("Refresh") });
  const state = el("div", { className: "pn-check-state" }, stateRows(checkState(checks)));
  refresh.addEventListener("click", () => state.replaceChildren(...stateRows(checkState(checks))));
  return el("div", { className: "pn-checks" }, [
    el("details", { open: false }, [el("summary", { textContent: L("State") }), state, refresh]),
    ...checks.groups.map((group, g) => el("section", {}, [
      el("h4", { textContent: group.title }),
      el("ul", {}, group.items.map((text, i) => itemRow(scene, checks, `${g}-${i}`, text))),
    ])),
    notes,
    copy,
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
      position: { width: 380, height: 620, top: 80, left: 120 },
    };

    constructor(scene) {
      super();
      this.scene = scene;
    }

    get title() {
      return readFlag(this.scene, FLAG).title;
    }

    async _renderHTML() {
      return panelBody(this.scene);
    }

    _replaceHTML(result, content) {
      const open = content.querySelector("details")?.open;
      content.replaceChildren(result);
      if (open) result.querySelector("details").open = true;
    }
  };
  return CheckPanel;
}

async function sync() {
  if (!game.user.isGM) return;
  const scene = canvas.scene;
  const bound = !!scene && !!readFlag(scene, FLAG);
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
  if (canvas.ready) sync();
  Hooks.on("updateScene", (scene, changes) => {
    if (scene !== canvas.scene || readFlag(changes, FLAG) === undefined) return;
    if (panel?.scene === scene) panel.render();
    else sync();
  });
}
