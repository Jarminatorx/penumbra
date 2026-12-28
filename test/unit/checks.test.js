import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { testGroups } from '../../checks/open-tests.js';
import { resultText } from '../../checks/stress.js';
import { testProblems } from '../../checks/panel/scripts/steps.js';

const path = (url) => fileURLToPath(new URL(url, import.meta.url));
const PANEL = path('../../checks/panel/');
const MODULE = path('../../node_modules/foundry-test/module/');
const SCENES = path('../../checks/scenes/');

describe('checks/, the guided tests Penumbra ships', () => {
  // A test run takes the newest foundry-test, and the panel here may be an older release.
  const versionIn = (dir) => readFileSync(dir + 'scripts/version.js', 'utf8');
  it.skipIf(versionIn(PANEL) !== versionIn(MODULE))("holds foundry-test's panel unchanged: npm run checks -- --scenes copies it", () => {
    const files = readdirSync(PANEL, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => `${f.parentPath.slice(PANEL.length)}/${f.name}`);
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) expect(readFileSync(PANEL + file, 'utf8'), file).toBe(readFileSync(MODULE + file, 'utf8'));
  });

  it('lists the tests that time Penumbra first, then the scenes to look at by module', () => {
    const entry = (module, test, steps) => ({ test, module, scenes: [{ flags: { 'guided-test': { checks: { steps } } } }] });
    expect(testGroups([entry('Doors', 'Doors – All', [{}]), entry('Penumbra', 'Penumbra – A', [{}, {}]), entry('Penumbra', 'Penumbra – Stress', [{}, {}]), entry(null, 'Draft', [{}])])).toEqual([
      { label: 'Speed tests', options: [{ value: 'Penumbra – Stress', text: 'Stress (2 checks)' }] },
      { label: 'Doors', options: [{ value: 'Doors – All', text: 'All (1 checks)' }] },
      { label: 'Penumbra', options: [{ value: 'Penumbra – A', text: 'A (2 checks)' }] },
      { label: 'This world', options: [{ value: 'Draft', text: 'Draft (1 checks)' }] },
    ]);
    expect(testGroups([])).toEqual([]);
  });

  it("says what a stress test passed and failed, then its figures beside the last run's", () => {
    const lines = resultText({ rows: [['a', 'A frame', 8.26, 'ms'], ['b', 'Lights rebuilt', 0, '']], checks: [['Fast', true], ['Still', false]] }, { a: 9 }).split('\n');
    expect(lines.map((line) => line.trim().split(/\s{2,}/))).toEqual([['✓ Passed', 'Fast'], ['✗ FAILED', 'Still'], [''], ['Now', 'Before'], ['A frame', '8.3 ms', '9 ms'], ['Lights rebuilt', '0', '–']]);
  });

  it('switches on every feature its lights use, so a world with one switched off shows the same thing', () => {
    const missing = readdirSync(SCENES).map((f) => JSON.parse(readFileSync(SCENES + f, 'utf8'))).filter((s) => s.flags?.['guided-test']?.checks).flatMap((scene) => {
      const { baseline, steps, test } = scene.flags['guided-test'].checks;
      const has = (key) => scene.lights.some((l) => l.flags.penumbra?.[key]);
      const actions = JSON.stringify([baseline, steps]);
      const needs = [...(scene.lights.length ? ['softShadows'] : []), ...(has('directional') ? ['directional'] : []), ...(has('spot') ? ['spot'] : []), ...(test === 'Penumbra – Bounce' || actions.includes('"bounce":{"directional":"on"') ? ['bounce'] : [])];
      return steps.flatMap(({ title, setup }) => {
        const set = [...baseline, ...setup].filter((a) => a.do === 'setting').map((a) => a.key);
        return needs.filter((key) => !set.includes(`penumbra.${key}.enabled`)).map((key) => `${scene.name}, ${title}: ${key}`);
      });
    });
    expect(missing).toEqual([]);
  });

  it('says for every check what to expect, what passes and what fails', () => {
    const checks = readdirSync(SCENES).map((f) => JSON.parse(readFileSync(SCENES + f, 'utf8')).flags?.['guided-test']?.checks).filter(Boolean);
    const tests = Map.groupBy(checks, (c) => c.test);
    expect([...tests].map(([name, scenes]) => [name, scenes.length]).sort()).toEqual([['Penumbra – Bounce', 7], ['Penumbra – Judgment Calls', 6], ['Penumbra – Lights and shadows', 7], ['Penumbra – Roofs', 2], ['Penumbra – Stress', 1], ['Penumbra – Volumetrics', 2]]);
    for (const scenes of tests.values()) expect(testProblems(scenes)).toEqual([]);
  });
});
