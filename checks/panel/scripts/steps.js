export const FLAG = "guided-test";

// getFlag refuses a scope whose module is off, and a copy of this panel can run inside another module.
export const checksOf = scene => scene?.flags?.[FLAG]?.checks ?? null;

export const testOf = scene => checksOf(scene)?.test ?? null;

/** A guided test's scenes, in the order its macro lists them. */
export const testScenes = (scenes, test) => scenes.filter(s => testOf(s) === test).sort((a, b) => checksOf(a).order - checksOf(b).order);

/**
 * Every guided test at hand, by module and then by name: `{ test, module, pack, inWorld, scenes }`. `packs` holds
 * `{ pack, module, scenes }`. A test's scenes in the world come before their copies in a compendium.
 */
export function testsAt(worldScenes, packs) {
  const names = scenes => new Set(scenes.map(testOf).filter(Boolean));
  const shipped = packs.flatMap(({ pack, module, scenes }) => [...names(scenes)].map(test => ({ test, module, pack, scenes: testScenes(scenes, test) })));
  const known = new Set(shipped.map(({ test }) => test));
  const own = [...names(worldScenes)].filter(test => !known.has(test)).map(test => ({ test, module: null, pack: null, scenes: [] }));
  const byName = (a, b) => (a.module ?? "").localeCompare(b.module ?? "") || a.test.localeCompare(b.test);
  return [...shipped.sort(byName), ...own.sort(byName)].map(entry => {
    const inWorld = testScenes(worldScenes, entry.test);
    return { ...entry, inWorld: inWorld.length > 0, scenes: inWorld.length ? inWorld : entry.scenes };
  });
}

/** What is true before a check begins. A test from before 0.11.0 says what the panel did instead. */
export const conditionsOf = step => step.conditions ?? step.did;

/** A test's name without its module's in front: "Penumbra – Bounce" is "Bounce" in Penumbra's group. */
export const shortName = ({ test, module }) => (module && test.startsWith(`${module} – `) ? test.slice(module.length + 3) : test);

/** Every check of a test in order, labelled by its scene's number and its place in the scene: "2b". */
export const entriesOf = scenes => scenes.flatMap((scene, s) => checksOf(scene).steps.map((step, index) => ({
  scene, index, step, key: checksOf(scene).key, label: `${s + 1}${String.fromCharCode(97 + index)}`,
})));

export const answerOf = ({ scene, index }) => checksOf(scene).results?.[index] ?? null;

/** A failed check still needs work, so only a pass completes one. */
export const isComplete = entry => answerOf(entry) === "pass";

/** Where each answer keeps its notes, so a failure's note never reads as a pass's. `notes` held only failures before 0.12.0. */
export const NOTES = { pass: "passNotes", fail: "notes" };

export const noteFor = ({ scene, index }, answer) => checksOf(scene)[NOTES[answer]]?.[index] || null;

/** The note on a check's answer. The other answer's note stays on the scene, and comes back with that answer. */
export const noteOf = entry => noteFor(entry, answerOf(entry));

export function tally(entries) {
  const answers = entries.map(answerOf);
  return { total: answers.length, done: answers.filter(Boolean).length, failed: answers.filter(a => a === "fail").length };
}

export const movesDoor = action => action.do === "update" && action.type === "Wall" && action.changes.ds !== undefined;

/** The actions that take a door from the state an earlier action gave it to another. */
function swings(actions) {
  const states = new Map();
  return actions.filter(movesDoor).filter(({ id, changes: { ds } }) => {
    const moved = states.has(id) && states.get(id) !== ds;
    states.set(id, ds);
    return moved;
  });
}

/** Whether a check's setup shows something happen, so that running it again is worth a button: a door goes from one state to another. */
export function plays(baseline, { setup = [], press, run }) {
  if (press?.length || run?.length) return false;
  return swings([...baseline, ...setup]).length > 0;
}

/** The actions that put a check at its initial conditions: its whole setup, or for a setup that plays, each door as it stands before its first swing. */
export function startOf(baseline, step) {
  const actions = [...baseline, ...(step.setup ?? [])];
  if (!plays(baseline, step)) return actions;
  const swung = new Set(swings(actions).map(({ id }) => id));
  const placed = new Set();
  return actions.flatMap(action => {
    if (!movesDoor(action) || !swung.has(action.id)) return [action];
    if (!placed.has(action.id)) {
      placed.add(action.id);
      return [action];
    }
    const { ds, ...others } = action.changes;
    return Object.keys(others).length ? [{ ...action, changes: others }] : [];
  });
}

const NEEDED = ["title", "pass", "fail"];

/** The most checks one scene holds, a to m: with more, the buttons in the panel's bar are under 24 px wide. */
const MOST_CHECKS = 13;

const sides = press => [press, ...(press.back ? [press.back] : [])];

const lacksPress = step => (step.press ?? []).flatMap(sides).some(side => !side.label || !Array.isArray(side.actions));

const lacksCode = (baseline, { setup, press }) => [...baseline, ...(setup ?? []), ...(press ?? []).flatMap(sides).flatMap(side => side.actions ?? [])]
  .some(action => action.do === "run" && typeof action.js !== "string");

/** What stops a scene list from being a guided test: every check says what the person should see, what passes and what fails, and no scene holds too many. */
export function testProblems(scenes) {
  const keys = scenes.map(s => s.key);
  return [
    ...keys.filter((key, i) => !key || keys.indexOf(key) !== i).map(key => (key ? `two scenes share the key "${key}"` : "a scene has no key")),
    ...scenes.filter(({ steps }) => steps?.length > MOST_CHECKS).map(({ key, steps }) => `"${key}" has ${steps.length} checks: sort them into scenes of ${MOST_CHECKS} or fewer, one for each subject`),
    ...scenes.flatMap(({ key, steps, baseline = [] }) => (steps?.length ? steps.flatMap((step, i) => {
      const missing = [...NEEDED.filter(field => !step[field]), ...(step.expect || step.look ? [] : ["expect"]), ...(conditionsOf(step) ? [] : ["conditions"]), ...(lacksPress(step) ? ["a label and actions on every press button"] : []), ...(lacksCode(baseline, step) ? ["js on every run action"] : [])];
      return missing.length ? [`"${key}" check ${i + 1} (${step.title ?? "no title"}) lacks ${missing.join(", ")}`] : [];
    }) : [`"${key}" has no checks`])),
  ];
}

/** "penumbra.spot.enabled" → ["penumbra", "spot.enabled"]: a setting key names its module first. */
export function splitKey(key) {
  const at = key.indexOf(".");
  if (at < 1 || at === key.length - 1) throw new Error(`setting "${key}" names no module: write it as module.key`);
  return [key.slice(0, at), key.slice(at + 1)];
}

const text = value => (value !== null && typeof value === "object" ? JSON.stringify(value) : String(value));

/** The panel's state rows: top-level values, then each group's entries. API call results stay in the copied report. */
export function stateRows({ calls, ...state }) {
  return Object.entries(state).flatMap(([key, value]) => (value !== null && typeof value === "object"
    ? Object.entries(value).map(([inner, v]) => [inner, text(v)])
    : [[key, text(value)]]));
}

/** A command's value as the panel shows it: text as it is, anything else as indented JSON. */
export const shown = value => (typeof value === "string" ? value : JSON.stringify(value, null, 2) ?? String(value));
