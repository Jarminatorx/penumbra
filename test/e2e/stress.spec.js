import { fileURLToPath } from 'node:url';
import { buildScene, test, expect } from 'foundry-test';

const MACRO = fileURLToPath(new URL('../scenes/stress-check-macro.js', import.meta.url));
const FOLDER = 'Penumbra – Stress';

test.use({ launchOptions: { args: process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [] } });

test.afterEach(async ({ gmPage }) => {
  await gmPage.evaluate(async (name) => {
    const folders = game.folders.filter((f) => f.name === name);
    await Scene.deleteDocuments(game.scenes.filter((s) => folders.includes(s.folder)).map((s) => s.id));
    await Folder.deleteDocuments(folders.map((f) => f.id));
  }, FOLDER);
  await expect(gmPage.locator('#guided-test')).toHaveCount(0);
});

test('the Stress test runs its timed tests from the panel and shows the figures', async ({ gmPage }, testInfo) => {
  test.setTimeout(180_000);
  await gmPage.waitForFunction(() => !canvas.loading && (canvas.ready || !game.scenes.viewed));
  await buildScene(gmPage, MACRO);
  const panel = gmPage.locator('#guided-test');
  await expect(panel.locator('.gt-where')).toHaveText('1a. 3000 walls');
  await expect(panel.locator('.gt-heading h2')).toHaveText('Every timed test');
  await expect(panel.locator('.gt-busy')).toHaveCount(0);
  const start = await gmPage.evaluate(() => canvas.scene.tokens.getName('Player POV').toObject());
  await panel.locator('.gt-run').click();
  const output = panel.locator('.gt-output');
  await expect(output).toContainText('reported no error', { timeout: 120_000 });
  const text = await output.textContent();
  console.log(text);
  await gmPage.evaluate((id) => { game.modules.get(id).api.perf.open(); }, 'penumbra');
  await expect(gmPage.locator('#penumbra-perf .picker optgroup[label="Penumbra"]')).toHaveCount(1);
  await output.scrollIntoViewIfNeeded();
  await testInfo.attach('stress.txt', { body: text, contentType: 'text/plain' });
  await testInfo.attach('stress.png', { body: await gmPage.screenshot({ path: testInfo.outputPath('stress.png') }), contentType: 'image/png' });

  // Times depend on the machine; these do not.
  for (const line of ['Sight ends where the token stopped', 'Sight is worked out 35 times a second at most', 'Selecting rebuilds 0 lights at most', 'Penumbra reported no error']) expect(text).toContain(`✓ Passed  ${line}`);
  expect(text).not.toMatch(/NaN|Infinity/);
  const end = await gmPage.evaluate(() => ({ token: canvas.scene.tokens.getName('Player POV').toObject(), walls: canvas.scene.walls.size, kept: Object.keys(JSON.parse(localStorage.getItem('penumbra.stress'))).length }));
  expect([end.token.x, end.token.y, end.token.elevation]).toEqual([start.x, start.y, start.elevation]);
  expect([end.walls, end.kept]).toEqual([3000, 21]);
});
