import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_smoke';

test.afterEach(async ({ gmPage }) => {
  await gmPage.evaluate(async (name) => {
    const ids = game.scenes.filter((s) => s.name === name).map((s) => s.id);
    await Scene.deleteDocuments(ids);
  }, SCENE);
});

test('Penumbra loads and its Ambient Light panel opens', async ({ gmPage, moduleId }) => {
  const status = await gmPage.evaluate((id) => game.modules.get(id).api.status(), moduleId);
  expect(status).toBeTruthy();

  const sheetId = await gmPage.evaluate(async (name) => {
    const scene = await Scene.create({ name, width: 1400, height: 1000, padding: 0 });
    await scene.view();
    const [light] = await scene.createEmbeddedDocuments('AmbientLight', [{ x: 700, y: 500, config: { dim: 30, bright: 15 } }]);
    await light.sheet.render({ force: true });
    return light.sheet.id;
  }, SCENE);

  const sheet = gmPage.locator(`[id="${sheetId}"]`);
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('.pn-section').first()).toBeVisible();
});
