import { holdPanel } from "./copies.js";
import { FLAG, checksOf, testProblems, testScenes } from "./steps.js";

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Show a scene and wait until it is drawn. Foundry refuses a switch while a canvas loads, and draws a first scene by itself. */
export async function viewScene(scene) {
  for (let waited = 0; !(canvas.ready && canvas.scene === scene); waited += 100) {
    if (waited > 30000) throw new Error(`the scene "${scene.name}" did not draw in 30 s`);
    if (!canvas.loading && canvas.scene !== scene) await scene.view();
    await pause(100);
  }
}

async function buildOne({ test, report, folder, order }, { key, title, data, make, baseline = [], steps }) {
  const scene = await Scene.create({ navigation: false, ...data, name: title, folder: folder.id, sort: (order + 1) * CONST.SORT_INTEGER_DENSITY });
  try {
    await viewScene(scene);
    await pause(500);
    await make(scene);
    await scene.update({ [`flags.${FLAG}.checks`]: { test, key, order, baseline, steps, report } });
    return scene;
  } catch (err) {
    await scene.delete();
    throw new Error(`${test}: the scene "${key}" could not be built: ${err.message}`, { cause: err });
  }
}

/**
 * Build a guided test: a folder named for it, holding one scene for each subject. With `only`, build that scene again and
 * leave the others with their answers. Shows the first scene built, and answers it and every other.
 */
export async function buildTest({ test, report = {}, scenes }, only = null) {
  const problems = testProblems(scenes);
  if (problems.length) throw new Error(`${test}: ${problems.join("; ")}`);
  const wanted = scenes.filter(s => !only || s.key === only);
  if (!wanted.length) throw new Error(`${test} has no scene "${only}". Its scenes: ${scenes.map(s => s.key).join(", ")}`);

  return holdPanel(() => buildScenes({ test, report, scenes }, wanted));
}

async function buildScenes({ test, report, scenes }, wanted) {
  const folder = game.folders.find(f => f.type === "Scene" && f.name === test) ?? await Folder.create({ name: test, type: "Scene" });
  const kept = new Set(scenes.filter(s => !wanted.includes(s)).map(s => s.key));
  await Scene.deleteDocuments(testScenes(game.scenes, test).filter(s => !kept.has(checksOf(s).key)).map(s => s.id));

  const built = [];
  for (const scene of wanted) built.push(await buildOne({ test, report, folder, order: scenes.indexOf(scene) }, scene));
  await viewScene(built[0]);
  return { test, scene: built[0].id, scenes: built.map(s => s.id) };
}
