import { FLAG, checksOf, movesDoor, splitKey, startOf, testOf } from "./steps.js";

const KEPT = () => `${FLAG}.${game.world.id}.kept`;

/** The settings a test changed, as they were before it: { test, settings: { key: value } }, or null. */
export const keptSettings = () => JSON.parse(localStorage.getItem(KEPT()));

function keep(test, key, value) {
  const kept = { settings: {}, ...keptSettings(), test };
  if (key in kept.settings) return;
  kept.settings[key] = value;
  localStorage.setItem(KEPT(), JSON.stringify(kept));
}

const isRegistered = key => game.settings.settings.has(key);

function settingOf(key) {
  if (!isRegistered(key)) throw new Error(`there is no setting "${key}". Turn on the module "${splitKey(key)[0]}"`);
  return game.settings.get(...splitKey(key));
}

async function setSetting(scene, { key, value }) {
  const before = settingOf(key);
  if (before === value) return;
  keep(testOf(scene), key, before);
  await game.settings.set(...splitKey(key), value);
}

/** Put back every setting the test changed. Answers whether any was changed. A module that is off has no settings to set: its values wait for it. */
export async function putSettingsBack() {
  const kept = keptSettings();
  if (!kept) return false;
  const entries = Object.entries(kept.settings);
  const waiting = entries.filter(([key]) => !isRegistered(key));
  const changed = entries.filter(([key, value]) => isRegistered(key) && settingOf(key) !== value);
  for (const [key, value] of changed) await game.settings.set(...splitKey(key), value);
  if (waiting.length) localStorage.setItem(KEPT(), JSON.stringify({ ...kept, settings: Object.fromEntries(waiting) }));
  else localStorage.removeItem(KEPT());
  return changed.length > 0;
}

function marked(scene, type, id) {
  const doc = scene.getEmbeddedCollection(type).find(d => d.flags[FLAG]?.id === id);
  if (!doc) throw new Error(`the scene has no ${type} marked "${id}"`);
  return doc;
}

// The panel stands at the top left, 640 px wide with its margin.
const CLEAR = { left: 660, top: 80 };

const opened = new Map();

async function openWindow(app, position = CLEAR) {
  await app.render({ force: true });
  app.setPosition(position);
  opened.set(app, position);
}

/** Close the windows the last check opened, unsaved. */
async function closeWindows() {
  for (const app of opened.keys()) await app.close({ animate: false });
  opened.clear();
}

/** Set a field of a window the check opened, as a person's edit would: the window's own listeners see it. */
async function setField({ name, value }) {
  // The person may have closed the window, or saved it, which closes it too.
  for (const [app, position] of opened) if (!app.rendered) await openWindow(app, position);
  const field = [...opened.keys()].map(app => app.element.querySelector(`[name="${CSS.escape(name)}"]`)).find(Boolean);
  if (!field) throw new Error(`no window this check opened has a field named "${name}"`);
  field.value = value;
  for (const type of ["input", "change"]) field.dispatchEvent(new Event(type, { bubbles: true }));
}

const AsyncFunction = (async () => {}).constructor;

/** Run a check's code as a macro would, and answer with what it returns. */
export const runCode = js => new AsyncFunction(js)();

const WINDOWS = { settings: () => game.settings.sheet, sceneConfig: scene => scene.sheet };

const ACTIONS = {
  setting: setSetting,
  scene: (scene, { changes }) => scene.update(changes),
  update: (scene, { type, id, changes }) => marked(scene, type, id).update(changes),
  sheet: (scene, { type, id, position }) => openWindow(marked(scene, type, id).sheet, position),
  open: (scene, { what, position }) => openWindow(WINDOWS[what](scene), position),
  close: closeWindows,
  field: (scene, action) => setField(action),
  // Foundry shows door icons on the token layer only.
  gm: () => { canvas.tokens.activate(); canvas.tokens.releaseAll(); },
  viewer: async (scene, { id, x, y }) => {
    const token = marked(scene, "Token", id);
    await token.move([{ x, y, action: "displace" }]);
    canvas.tokens.activate();
    token.object.control({ releaseOthers: true });
  },
  run: (scene, { js }) => runCode(js),
  pan: (scene, { x, y, scale }) => canvas.animatePan({ x, y, scale, duration: 300 }),
};

async function run(scene, action) {
  const perform = ACTIONS[action.do];
  if (!perform) throw new Error(`unknown check action "${action.do}"`);
  await perform(scene, action);
}

const movedAgain = (action, later) => later.some(next => movesDoor(next) && next.id === action.id);

/** How long to wait after a door's move: its whole swing when a later action moves the same door again, so both moves show. */
function doorSwing(scene, action, later) {
  if (!movesDoor(action) || !movedAgain(action, later)) return 0;
  const door = marked(scene, "Wall", action.id);
  return door.ds === action.changes.ds ? 0 : (door.animation?.duration ?? 0) + 250;
}

/** A check's actions (index null: none of its own): the scene's baseline first, so every check starts from the same state. */
const actionsOf = (scene, index) => [...checksOf(scene).baseline, ...(index === null ? [] : checksOf(scene).steps[index].setup)];

const changesOnReload = action => action.do === "setting" && action.reload === true && settingOf(action.key) !== action.value;

export const needsReload = (scene, index) => actionsOf(scene, index).some(changesOnReload);

/** Whether the world has every setting a check changes: a module that is off registers none. */
export const hasSettings = (scene, index) => actionsOf(scene, index).every(action => action.do !== "setting" || isRegistered(action.key));

/** Change the settings that take effect on reload, and leave the rest of the setup for after it. */
export async function switchForReload(scene, index) {
  for (const action of actionsOf(scene, index).filter(changesOnReload)) await run(scene, action);
}

/** A button's actions, run in order on the scene as it stands. */
export async function perform(scene, actions) {
  for (const action of actions) await run(scene, action);
}

export const setUp = (scene, index) => play(scene, actionsOf(scene, index));

/** Put a check back at its initial conditions, without the door swings its setup plays. */
export function setBack(scene, index) {
  const { baseline, steps } = checksOf(scene);
  return play(scene, startOf(baseline, steps[index]));
}

async function play(scene, actions) {
  await closeWindows();
  for (const [i, action] of actions.entries()) {
    const swing = doorSwing(scene, action, actions.slice(i + 1));
    await run(scene, action);
    if (swing) await new Promise(resolve => setTimeout(resolve, swing));
  }
}
