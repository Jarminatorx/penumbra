import { viewScene } from "./panel/scripts/build.js";
import { FLAG, entriesOf, testOf, testScenes } from "./panel/scripts/steps.js";

const PACK = "penumbra.check-scenes";
const SPEED_TESTS = ["Penumbra – Stress"];

/** Every guided test at hand: `[{ test, scenes, inWorld }]`. A test in the world comes before its copy in the compendium. */
export function testsAt(worldScenes, packScenes) {
  const tests = [...new Set([...worldScenes, ...packScenes].map(testOf).filter(Boolean))].sort();
  return tests.map(test => {
    const own = testScenes(worldScenes, test);
    return { test, inWorld: own.length > 0, scenes: own.length ? own : testScenes(packScenes, test) };
  });
}

/** The tests as the performance panel lists them: the ones that time Penumbra, then the scenes to look at. */
export function testGroups(tests) {
  const options = list => list.map(({ test, scenes }) => ({ value: test, text: `${test.replace(/^Penumbra – /, "")} (${entriesOf(scenes).length} checks)` }));
  const isSpeed = ({ test }) => SPEED_TESTS.includes(test);
  return [
    { label: "Speed tests", options: options(tests.filter(isSpeed)) },
    { label: "Developer scenes", options: options(tests.filter(entry => !isSpeed(entry))) }
  ].filter(group => group.options.length);
}

/** The world's tests and the compendium's, the latter from its index: a test's scenes load when it is opened. */
async function allTests() {
  return testsAt(game.scenes.contents, [...await game.packs.get(PACK).getIndex({ fields: [`flags.${FLAG}`] })]);
}

async function importTest({ test, scenes }) {
  const pack = game.packs.get(PACK), sources = await Promise.all(scenes.map(({ _id }) => pack.getDocument(_id)));
  const folder = game.folders.find(f => f.type === "Scene" && f.name === test) ?? await Folder.create({ name: test, type: "Scene" });
  const made = await Scene.createDocuments(sources.map(scene => ({ ...game.scenes.fromCompendium(scene), folder: folder.id })));
  return testScenes(made, test);
}

/** Show a test: its scene in view stays, any other view moves to its first scene. The checks panel opens with the scene. */
async function openTest(entry) {
  if (testOf(canvas.scene) !== entry.test) {
    const scenes = entry.inWorld ? entry.scenes : await importTest(entry);
    await viewScene(scenes[0]);
  }
  const panel = foundry.applications.instances.get(FLAG);
  if (panel?.minimized) await panel.maximize();
  panel?.bringToFront();
  clearOfChecks(foundry.applications.instances.get("penumbra-perf"));
}

/** Move the performance panel to the right-hand side: the checks panel opens on the left. */
function clearOfChecks(perf) {
  const right = document.getElementById("sidebar").getBoundingClientRect().left;
  perf?.setPosition({ left: right - perf.position.width - 16, top: 80 });
}

/** The performance panel's list of tests. Its groups arrive once the compendium's index is read. */
export function testPicker() {
  const picker = {
    label: "Tests", text: "Open", tip: "Open the chosen test and its checks. One that is not in this world yet is imported first.", groups: [],
    onClick: async name => openTest((await allTests()).find(({ test }) => test === name))
  };
  allTests().then(tests => {
    picker.groups = testGroups(tests);
    if (!tests.length) ui.notifications.warn("Penumbra Test Scenes is empty. Run npm run checks in the Penumbra repo, then restart Foundry.");
  }).catch(err => {
    console.error("penumbra | the list of tests could not be read", err);
    ui.notifications.error("Penumbra: the list of tests could not be read. The console has the error.");
  });
  return picker;
}
