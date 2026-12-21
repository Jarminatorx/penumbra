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

  // Foundry refuses to switch scenes while the first canvas loads.
  // Foundry refuses a scene switch while the first canvas loads, and that load may not have begun yet.
  await gmPage.waitForFunction(() => !canvas.loading && (canvas.ready || !game.scenes.viewed));
  await gmPage.evaluate(async (name) => { await (await Scene.create({ name, width: 1400, height: 1000, padding: 0 })).view(); }, SCENE);
  await gmPage.waitForFunction((name) => canvas.ready && canvas.scene?.name === name, SCENE);
  const sheetId = await gmPage.evaluate(async () => {
    const [light] = await canvas.scene.createEmbeddedDocuments('AmbientLight', [{ x: 700, y: 500, config: { dim: 30, bright: 15 } }]);
    await light.sheet.render({ force: true });
    return light.sheet.id;
  });

  const sheet = gmPage.locator(`[id="${sheetId}"]`);
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('.pn-section').first()).toBeVisible();
});
