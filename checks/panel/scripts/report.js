import { FLAG, answerOf, checksOf, conditionsOf, entriesOf, noteOf, splitKey, tally, testOf, testScenes } from "./steps.js";

function moduleVersion(id) {
  const mod = game.modules.get(id);
  if (!mod) return "not installed";
  return mod.active ? mod.version : `${mod.version} (off)`;
}

function settingValue(key) {
  try { return game.settings.get(...splitKey(key)); }
  catch (err) { return `unreadable: ${err.message}`; }
}

/** "penumbra:softShadows.diagnose" calls game.modules.get("penumbra").api.softShadows.diagnose(). */
function callApi(spec) {
  const [id, path] = spec.split(":");
  const mod = game.modules.get(id);
  if (!mod?.active) return `${id} is not active`;
  if (!mod.api) return `${id} has no api`;
  const fn = foundry.utils.getProperty(mod.api, path);
  if (typeof fn !== "function") return `${id}'s api has no function ${path}`;
  try { return fn(); }
  catch (err) {
    console.error(`${FLAG} | ${spec} failed`, err);
    return `failed: ${err.message}`;
  }
}

export function checkState({ modules = [], settings = [], calls = [] } = {}) {
  return {
    foundry: game.version,
    system: `${game.system.id} ${game.system.version}`,
    modules: Object.fromEntries(modules.map(id => [id, moduleVersion(id)])),
    settings: Object.fromEntries(settings.map(key => [key, settingValue(key)])),
    calls: Object.fromEntries(calls.map(spec => [spec, callApi(spec)])),
  };
}

function checkRow(entry) {
  const { scene, index, step, label } = entry;
  const { outputs } = checksOf(scene);
  const note = noteOf(entry);
  return {
    label, scene: scene.name, title: step.title, conditions: conditionsOf(step), ...(step.you ? { you: step.you } : {}),
    expect: step.expect ?? step.look, passIf: step.pass, failIf: step.fail, result: answerOf(entry) ?? "unchecked",
    ...(note ? { note } : {}),
    ...(outputs?.[index] ? { outputs: outputs[index] } : {}),
  };
}

/** A test's report. `checks` holds the given entries, or all of them; the counts always cover the whole test. */
export function report(test = testOf(canvas.scene), only = null) {
  const scenes = testScenes(game.scenes, test);
  if (!scenes.length) throw new Error(`no scene of the guided test "${test}"`);
  const entries = entriesOf(scenes);
  const { total, done, failed } = tally(entries);
  const listed = only ?? entries;
  return {
    test, counts: { passed: done - failed, failed, unchecked: total - done },
    ...(listed.length < total ? { omittedChecks: total - listed.length } : {}),
    state: checkState(checksOf(scenes[0]).report), checks: listed.map(checkRow),
  };
}

export const reportText = (test, only) => JSON.stringify(report(test, only), null, 2);

export const reports = () => [...new Set(game.scenes.map(testOf).filter(Boolean))].map(test => report(test));
