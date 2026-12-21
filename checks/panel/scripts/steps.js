export const FLAG = "guided-test";

// getFlag refuses a scope whose module is off, and a copy of this panel can run inside another module.
export const checksOf = scene => scene?.flags?.[FLAG]?.checks ?? null;

export const testOf = scene => checksOf(scene)?.test ?? null;

/** A guided test's scenes, in the order its macro lists them. */
export const testScenes = (scenes, test) => scenes.filter(s => testOf(s) === test).sort((a, b) => checksOf(a).order - checksOf(b).order);

/** Every check of a test in order, labelled by its scene's number and its place in the scene: "2b". */
export const entriesOf = scenes => scenes.flatMap((scene, s) => checksOf(scene).steps.map((step, index) => ({
  scene, index, step, key: checksOf(scene).key, label: `${s + 1}${String.fromCharCode(97 + index)}`,
})));

export const answerOf = ({ scene, index }) => checksOf(scene).results?.[index] ?? null;

export function tally(entries) {
  const answers = entries.map(answerOf);
  return { total: answers.length, done: answers.filter(Boolean).length, failed: answers.filter(a => a === "fail").length };
}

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
