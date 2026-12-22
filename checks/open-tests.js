import { running } from "./panel/scripts/copies.js";
import { entriesOf, shortName } from "./panel/scripts/steps.js";

const SPEED_TESTS = ["Penumbra – Stress"];

/** The tests as the performance panel lists them: the ones that time Penumbra, then each module's scenes to look at. */
export function testGroups(tests) {
  const isSpeed = ({ test }) => SPEED_TESTS.includes(test);
  const groups = Map.groupBy(tests, entry => (isSpeed(entry) ? "Speed tests" : entry.module ?? "This world"));
  const option = entry => ({ value: entry.test, text: `${shortName(entry)} (${entriesOf(entry.scenes).length} checks)` });
  return [...groups].sort(([a], [b]) => (b === "Speed tests") - (a === "Speed tests")).map(([label, list]) => ({ label, options: list.map(option) }));
}

/** Move the performance panel to the right-hand side: the checks panel opens on the left. */
function clearOfChecks(perf) {
  const right = document.getElementById("sidebar").getBoundingClientRect().left;
  perf?.setPosition({ left: right - perf.position.width - 16, top: 80 });
}

async function openNamed(name) {
  const { tests, openTest } = running();
  await openTest((await tests()).find(({ test }) => test === name));
  clearOfChecks(foundry.applications.instances.get("penumbra-perf"));
}

/** The performance panel's list of tests. Its groups arrive once the compendiums are read. */
export function testPicker() {
  const picker = { label: "Tests", text: "Open", tip: "Open the chosen test and its checks. One that is not in this world yet is imported first.", groups: [], onClick: openNamed };
  running().tests().then(tests => {
    picker.groups = testGroups(tests);
    if (!tests.length) ui.notifications.warn("Penumbra Test Scenes is empty. Run npm run checks in the Penumbra repo, then restart Foundry.");
  }).catch(err => {
    console.error("penumbra | the list of tests could not be read", err);
    ui.notifications.error("Penumbra: the list of tests could not be read. The console has the error.");
  });
  return picker;
}
