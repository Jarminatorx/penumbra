import { readFileSync } from 'node:fs';
import { test, expect } from 'foundry-test';

const SCENE = 'Penumbra – Bounce check';

test.afterEach(async ({ gmPage }) => {
  await gmPage.evaluate(async (name) => {
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
  }, SCENE);
});

test('the Bounce check scene builds and opens its checks panel', async ({ gmPage }) => {
  const errors = [];
  gmPage.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  gmPage.on('pageerror', (e) => errors.push(String(e)));
  const macro = readFileSync(new URL('../scenes/bounce-check-macro.js', import.meta.url), 'utf8');
  const made = await gmPage.evaluate((source) => (0, eval)(source), macro);

  const panel = gmPage.locator('#penumbra-checks');
  await expect(panel).toBeVisible();
  await expect(panel.locator('.pn-check-item')).toHaveCount(13);

  await panel.locator('.pn-check-item').first().locator('button').first().click();
  await expect(panel.locator('.pn-check-item.pass')).toHaveCount(1);

  const report = await gmPage.evaluate((id) => {
    const scene = game.scenes.get(id);
    return { result: scene.flags.penumbra.checks.results['0-0'], areas: game.modules.get('penumbra').api.bounce.diagnose().simple.areas, drawings: scene.drawings.size };
  }, made.scene);
  expect(report).toEqual({ result: 'pass', areas: 10, drawings: 4 });
  expect(errors).toEqual([]);
});
