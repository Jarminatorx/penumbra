import { viewScene } from "./panel/scripts/build.js";
import { FLAG, entriesOf, testOf, testScenes } from "./panel/scripts/steps.js";

const PACK = "penumbra.check-scenes";

/** Every guided test at hand: `[{ test, scenes, inWorld }]`. A test in the world comes before its copy in the compendium. */
export function testsAt(worldScenes, packScenes) {
  const tests = [...new Set([...worldScenes, ...packScenes].map(testOf).filter(Boolean))].sort();
  return tests.map(test => {
    const own = testScenes(worldScenes, test);
    return { test, inWorld: own.length > 0, scenes: own.length ? own : testScenes(packScenes, test) };
  });
}

async function importTest({ test, scenes }) {
  const folder = game.folders.find(f => f.type === "Scene" && f.name === test) ?? await Folder.create({ name: test, type: "Scene" });
  const made = await Scene.createDocuments(scenes.map(scene => ({ ...game.scenes.fromCompendium(scene), folder: folder.id })));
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

export async function chooseTest() {
  const tests = testsAt(game.scenes.contents, await game.packs.get(PACK).getDocuments());
  if (!tests.length) return ui.notifications.warn("Penumbra Check Scenes is empty. Run npm run checks in the Penumbra repo, then restart Foundry.");
  const picked = await foundry.applications.api.DialogV2.wait({
    window: { title: "Penumbra: tests" }, rejectClose: false,
    content: "<p>Choose a test to step through. One that is not in this world yet is imported first.</p>",
    buttons: tests.map(({ test, scenes }, i) => ({ action: String(i), label: `${test}: ${entriesOf(scenes).length} checks` }))
  });
  if (picked !== null) await openTest(tests[Number(picked)]);
}
