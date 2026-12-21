import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { testsAt } from '../../checks/open-tests.js';
import { testProblems } from '../../checks/panel/scripts/steps.js';

const path = (url) => fileURLToPath(new URL(url, import.meta.url));
const PANEL = path('../../checks/panel/');
const MODULE = path('../../node_modules/foundry-test/module/');
const SCENES = path('../../checks/scenes/');

describe('checks/, the guided tests Penumbra ships', () => {
  it("holds foundry-test's panel unchanged: npm run checks -- --scenes copies it", () => {
    const files = readdirSync(PANEL, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => `${f.parentPath.slice(PANEL.length)}/${f.name}`);
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) expect(readFileSync(PANEL + file, 'utf8'), file).toBe(readFileSync(MODULE + file, 'utf8'));
  });

  it('lists each test once, with the copy in the world ahead of the one in the compendium', () => {
    const scene = (id, test, order) => ({ id, flags: { 'guided-test': { checks: { test, order } } } });
    const world = [scene('w2', 'B', 1), scene('w1', 'B', 0), { id: 'plain', flags: {} }];
    const pack = [scene('p1', 'B', 0), scene('p3', 'A', 1), scene('p2', 'A', 0)];
    expect(testsAt(world, pack).map(({ test, inWorld, scenes }) => [test, inWorld, scenes.map((s) => s.id)])).toEqual([['A', false, ['p2', 'p3']], ['B', true, ['w1', 'w2']]]);
    expect(testsAt([], [])).toEqual([]);
  });

  it('says for every check where to look, what passes and what fails', () => {
    const checks = readdirSync(SCENES).map((f) => JSON.parse(readFileSync(SCENES + f, 'utf8')).flags?.['guided-test']?.checks).filter(Boolean);
    const tests = Map.groupBy(checks, (c) => c.test);
    expect([...tests].map(([name, scenes]) => [name, scenes.length]).sort()).toEqual([['Penumbra – Bounce', 7], ['Penumbra – Judgment Calls', 4], ['Penumbra – Lights and shadows', 7], ['Penumbra – Volumetrics', 2]]);
    for (const scenes of tests.values()) expect(testProblems(scenes)).toEqual([]);
  });
});
