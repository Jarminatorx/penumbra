import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_perf';

test.afterEach(async ({ gmPage }) => {
  await gmPage.evaluate(async (name) => {
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
  }, SCENE);
});

test('the performance panel opens from the API, shows a second of frames and stops measuring when closed', async ({ gmPage, moduleId }) => {
  // Foundry refuses to switch scenes while the first canvas loads.
  // Foundry refuses a scene switch while the first canvas loads, and that load may not have begun yet.
  await gmPage.waitForFunction(() => !canvas.loading && (canvas.ready || !game.scenes.viewed));
  await gmPage.evaluate(async (name) => { await (await Scene.create({ name, width: 1400, height: 1000, padding: 0 })).view(); }, SCENE);
  await gmPage.waitForFunction((name) => canvas.ready && canvas.scene?.name === name, SCENE);
  await gmPage.evaluate(() => canvas.scene.createEmbeddedDocuments('AmbientLight', [{ x: 700, y: 500, config: { dim: 30, bright: 15 } }]));
  await gmPage.evaluate((id) => { game.modules.get(id).api.perf.open(); }, moduleId);

  const panel = gmPage.locator('#penumbra-perf');
  await expect(panel).toBeVisible();
  await expect(panel.locator('.stats dd').first()).toHaveText(/^\d+$/, { timeout: 10_000 });
  await expect(panel.locator('tr', { hasText: 'Between frames' })).toHaveText(/Between frames(\d+\.\d\d){2}/);
  await expect(panel.locator('tr', { hasText: 'Moving gobos' })).toBeVisible();
  await expect(panel.locator('h3')).toContainText('On, 1 light');
  await expect(panel.locator('footer')).toContainText('No failures');

  await panel.locator('dt', { hasText: 'budget used' }).hover();
  const tooltip = gmPage.locator('#tooltip');
  await expect(tooltip).toContainText('16.7 ms');
  await gmPage.waitForTimeout(2500);
  await expect(tooltip, 'the tooltip outlives the refresh each second').toContainText('16.7 ms');
  if (process.env.PENUMBRA_PERF_SHOT) await panel.screenshot({ path: process.env.PENUMBRA_PERF_SHOT });

  await panel.locator('[data-action="close"]').click();
  await expect(panel).toHaveCount(0);
  const measuring = await gmPage.evaluate(async () => (await import('/modules/penumbra/scripts/host/schedule.js')).frameReading());
  expect(measuring).toBeNull();
});

test('the settings window has a button under Debug mode that opens the panel', async ({ gmPage }) => {
  await gmPage.evaluate(() => game.settings.sheet.render({ force: true }));
  const button = gmPage.locator('button.penumbra-perf-open');
  await gmPage.locator('#settings-config [data-tab="penumbra"]').first().click();
  await expect(button).toBeVisible();
  await button.click();
  await expect(gmPage.locator('#penumbra-perf')).toBeVisible();
  await gmPage.locator('#penumbra-perf [data-action="close"]').click();
  await gmPage.evaluate(() => game.settings.sheet.close());
});
