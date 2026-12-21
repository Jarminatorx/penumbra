import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { testProblems } from '../../checks/panel/scripts/steps.js';

const path = (url) => fileURLToPath(new URL(url, import.meta.url));
const PANEL = path('../../checks/panel/');
const MODULE = path('../../node_modules/foundry-test/module/');
const SCENES = path('../../checks/scenes/');

describe('checks/, the guided tests that ship with a development copy', () => {
  it("holds foundry-test's panel unchanged: npm run checks -- --scenes copies it", () => {
    const files = readdirSync(PANEL, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => `${f.parentPath.slice(PANEL.length)}/${f.name}`);
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) expect(readFileSync(PANEL + file, 'utf8'), file).toBe(readFileSync(MODULE + file, 'utf8'));
  });

  it('says for every check where to look, what passes and what fails', () => {
    const checks = readdirSync(SCENES).map((f) => JSON.parse(readFileSync(SCENES + f, 'utf8')).flags?.['guided-test']?.checks).filter(Boolean);
    const tests = Map.groupBy(checks, (c) => c.test);
    expect([...tests].map(([name, scenes]) => [name, scenes.length]).sort()).toEqual([['Penumbra – Bounce', 7], ['Penumbra – Step 6', 7]]);
    for (const scenes of tests.values()) expect(testProblems(scenes)).toEqual([]);
  });
});
