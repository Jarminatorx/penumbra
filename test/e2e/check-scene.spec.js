import { readFileSync } from 'node:fs';
import { test, expect } from 'foundry-test';

const SCENE = 'Penumbra – Bounce check';

test.afterEach(async ({ gmPage }) => {
  await gmPage.evaluate(async (name) => {
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
    await game.settings.set('penumbra', 'bounce.enabled', true);
  }, SCENE);
});

test('the Bounce check scene builds and its panel sets the scene up for each check', async ({ gmPage }) => {
  const errors = [];
  gmPage.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  gmPage.on('pageerror', (e) => errors.push(String(e)));
  const macro = readFileSync(new URL('../scenes/bounce-check-macro.js', import.meta.url), 'utf8');
  const made = await gmPage.evaluate((source) => (0, eval)(source), macro);

  const panel = gmPage.locator('#penumbra-checks');
  await expect(panel).toBeVisible();
  const steps = panel.locator('.pn-check-item');
  await expect(steps).toHaveCount(19);
  const state = () => gmPage.evaluate((id) => {
    const scene = game.scenes.get(id);
    const marked = (type, mark) => scene.getEmbeddedCollection(type).find((d) => d.flags.penumbra?.checkId === mark);
    return {
      bounce: scene.flags.penumbra.bounce.directional !== 'off', doorB: marked('Wall', 'doorB').ds, rotation: marked('AmbientLight', 'sun').rotation, doorBox: marked('Wall', 'doorBox').ds,
      lifts: game.modules.get('penumbra').api.bounce.diagnose().simple.lifts.length,
      viewer: [marked('Token', 'viewer').x, marked('Token', 'viewer').y], controlled: canvas.tokens.controlled.map((t) => t.name),
      results: scene.flags.penumbra.checks.results ?? {},
    };
  }, made.scene);
  const show = async (title) => {
    await steps.filter({ has: gmPage.getByRole('button', { name: title, exact: true }) }).locator('.pn-check-show').click();
    await expect(panel.locator('.pn-check-item.current .pn-check-show')).toHaveText(title);
  };

  await show('Door closed');
  const closed = await state();
  await show('Door open');
  await gmPage.waitForTimeout(1000);
  const open = await state();
  expect([closed.doorBox, open.doorBox]).toEqual([0, 1]);
  expect(open.lifts).toBeGreaterThan(closed.lifts);

  await show('Bounce off');
  expect(await state()).toMatchObject({ bounce: false, doorB: 0 });
  await show('Both doors open');
  expect(await state()).toMatchObject({ bounce: true, doorB: 1, controlled: [] });
  await show('Viewer, Dim light off');
  expect(await state()).toMatchObject({ doorB: 0, viewer: [3000, 1400], controlled: ['Viewer'] });
  await panel.getByRole('button', { name: 'Previous' }).click();
  await expect(panel.locator('.pn-check-item.current .pn-check-show')).toHaveText('Viewer, Dim light on');
  await show('Light turned 90°');
  expect(await state()).toMatchObject({ rotation: 90, viewer: [1600, 1200], controlled: [] });

  await panel.locator('.pn-check-item.current button', { hasText: '✓' }).click();
  await expect(panel.locator('.pn-check-item.pass')).toHaveCount(1);
  await panel.getByRole('button', { name: 'Reset scene' }).click();
  await expect(panel.locator('.pn-check-item.current')).toHaveCount(0);
  expect(await state()).toMatchObject({ rotation: 0, results: { 9: 'pass' } });
  if (process.env.PENUMBRA_SHOTS) {
    await gmPage.evaluate(() => game.togglePause(false));
    for (const title of ['Door closed', 'Door open', 'Door open, Bounce off']) {
      await show(title);
      await gmPage.waitForTimeout(2500);
      await gmPage.screenshot({ path: `${process.env.PENUMBRA_SHOTS}/check-${title.replaceAll(/\W+/g, '-')}.png`, clip: { x: 470, y: 200, width: 500, height: 500 } });
    }
  }
  expect(errors).toEqual([]);
});
