import { FLAG, testScenes, testsAt } from "./steps.js";
import { viewScene } from "./build.js";

async function packTests(pack) {
  try {
    const index = await pack.getIndex({ fields: [`flags.${FLAG}`] });
    return { pack: pack.collection, module: game.modules.get(pack.metadata.packageName).title, scenes: [...index] };
  } catch (err) {
    console.error(`${FLAG} | the compendium ${pack.collection} could not be read`, err);
    return { pack: pack.collection, module: "", scenes: [] };
  }
}

/** Every guided test in the world and in the active modules' compendiums. A test's scenes load when it is opened. */
export async function tests() {
  const packs = game.packs.filter(p => p.documentName === "Scene" && p.metadata.packageType === "module");
  return testsAt(game.scenes.contents, await Promise.all(packs.map(packTests)));
}

async function importTest({ test, pack: id, scenes }) {
  const pack = game.packs.get(id), sources = await Promise.all(scenes.map(({ _id }) => pack.getDocument(_id)));
  const folder = game.folders.find(f => f.type === "Scene" && f.name === test) ?? await Folder.create({ name: test, type: "Scene" });
  const made = await Scene.createDocuments(sources.map(scene => ({ ...game.scenes.fromCompendium(scene), folder: folder.id })));
  return testScenes(made, test);
}

/** View a test's first scene, imported first when the world has none of its scenes. The panel opens with the scene. */
export async function viewTest(entry) {
  const own = testScenes(game.scenes, entry.test);
  const [first] = own.length ? own : await importTest(entry);
  await viewScene(first);
}
