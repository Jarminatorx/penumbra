import { FLAG, NOTES, answerOf, checksOf, conditionsOf, entriesOf, testOf, testScenes } from "./steps.js";

const SAVED = () => `${FLAG}.${game.world.id}.answers`;
const HIDE = `${FLAG}.hideComplete`;

// A scene built again gets a new id, and a reworded check asks something new: its old answer no longer counts.
const wordingOf = ({ key, step }) => JSON.stringify([key, step.title, conditionsOf(step), step.you, step.expect ?? step.look, step.pass, step.fail]);

const KINDS = ["results", ...Object.values(NOTES), "outputs"];

const savedAnswers = () => JSON.parse(localStorage.getItem(SAVED())) ?? {};

const partsOf = ({ scene, index }) => Object.fromEntries(KINDS.map(kind => [kind, checksOf(scene)[kind]?.[index]]).filter(([, value]) => value));

const entriesIn = test => entriesOf(testScenes(game.scenes, test));

/** Save the answers of a test's checks in this browser, where they outlast the scenes. */
export function saveAnswers(test) {
  const all = savedAnswers();
  const own = { ...all[test] };
  for (const entry of entriesIn(test)) {
    const { scene, index } = entry;
    if (answerOf(entry)) own[wordingOf(entry)] = partsOf(entry);
    else if (checksOf(scene).results?.[index] === null) delete own[wordingOf(entry)];
  }
  localStorage.setItem(SAVED(), JSON.stringify({ ...all, [test]: own }));
}

/** Change what a scene's checks hold, and save the test's answers. */
export async function updateChecks(scene, changes) {
  await scene.update({ [`flags.${FLAG}.checks`]: changes });
  saveAnswers(testOf(scene));
}

/** Give each check without an answer the one saved for it. A check whose answer was taken back holds null and stays without. */
export async function restoreAnswers(test) {
  const own = savedAnswers()[test] ?? {};
  const updates = new Map();
  for (const entry of entriesIn(test)) {
    const { scene, index } = entry;
    const saved = own[wordingOf(entry)];
    if (!saved || checksOf(scene).results?.[index] !== undefined) continue;
    const checks = updates.get(scene.id) ?? {};
    for (const [kind, value] of Object.entries(saved)) (checks[kind] ??= {})[index] = value;
    updates.set(scene.id, checks);
  }
  if (updates.size) await Scene.updateDocuments([...updates].map(([_id, checks]) => ({ _id, flags: { [FLAG]: { checks } } })));
  saveAnswers(test);
}

/** Take back one check's answer and what its commands printed. Its note stays on the scene, and comes back with that answer. */
export const clearAnswer = ({ scene, index }) => updateChecks(scene, { results: { [index]: null }, outputs: { [index]: null } });

/** Take back every answer of a test, with its notes and what its commands printed. */
export async function clearAnswers(test) {
  await Scene.updateDocuments(testScenes(game.scenes, test).map(scene => {
    const blank = Object.fromEntries(checksOf(scene).steps.map((_, i) => [i, null]));
    return { _id: scene.id, flags: { [FLAG]: { checks: Object.fromEntries(KINDS.map(kind => [kind, blank])) } } };
  }));
  saveAnswers(test);
}

export const hidesComplete = () => localStorage.getItem(HIDE) === "true";

export const setHidesComplete = hide => localStorage.setItem(HIDE, String(hide));
