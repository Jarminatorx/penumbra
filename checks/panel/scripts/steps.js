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

/** A test's name without its module's in front: "Penumbra – Bounce" is "Bounce" in Penumbra's group. */
export const shortName = ({ test, module }) => (module && test.startsWith(`${module} – `) ? test.slice(module.length + 3) : test);

/** Every check of a test in order, labelled by its scene's number and its place in the scene: "2b". */
export const entriesOf = scenes => scenes.flatMap((scene, s) => checksOf(scene).steps.map((step, index) => ({
  scene, index, step, key: checksOf(scene).key, label: `${s + 1}${String.fromCharCode(97 + index)}`,
})));

export const answerOf = ({ scene, index }) => checksOf(scene).results?.[index] ?? null;

export function tally(entries) {
  const answers = entries.map(answerOf);
  return { total: answers.length, done: answers.filter(Boolean).length, failed: answers.filter(a => a === "fail").length };
}

/** Whether a check needs "Run test": one with buttons of its own names what each does. */
export const needsRunTest = step => !step.press?.length && !step.run?.length;

const NEEDED = ["title", "did", "look", "pass", "fail"];

const sides = press => [press, ...(press.back ? [press.back] : [])];

const lacksPress = step => (step.press ?? []).flatMap(sides).some(side => !side.label || !Array.isArray(side.actions));

/** What stops a scene list from being a guided test: every check says where to look, what passes and what fails. */
export function testProblems(scenes) {
  const keys = scenes.map(s => s.key);
  return [
    ...keys.filter((key, i) => !key || keys.indexOf(key) !== i).map(key => (key ? `two scenes share the key "${key}"` : "a scene has no key")),
    ...scenes.flatMap(({ key, steps }) => (steps?.length ? steps.flatMap((step, i) => {
      const missing = [...NEEDED.filter(field => !step[field]), ...(lacksPress(step) ? ["a label and actions on every press button"] : [])];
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
