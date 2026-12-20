import { readFileSync, writeFileSync } from 'node:fs';
import { test, expect } from 'foundry-test';

const SCENE = 'Penumbra – Bounce check';
const PACK_SCENE = 'pnBounceCheck001';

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
    await panel.locator('.pn-check-picker').click();
    await steps.locator('.pn-check-show', { hasText: new RegExp(`^${title.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }).click();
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

  await panel.locator('.pn-check-verdict.pass').click();
  await expect(panel.locator('.pn-check-item.pass')).toHaveCount(1);
  await expect(panel.locator('.pn-check-item.current .pn-check-show')).toHaveText('Both lamps');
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
  // PENUMBRA_EXPORT=1 writes the scene the macro built as the compendium's source; `npm run build` compiles it.
  if (process.env.PENUMBRA_EXPORT) {
    const data = await gmPage.evaluate(([id, PACK_SCENE]) => {
      const scene = game.scenes.get(id).toObject();
      delete scene.flags.penumbra.checks.results;
      delete scene.flags.penumbra.checks.notes;
      return { ...scene, _id: PACK_SCENE, _key: `!scenes!${PACK_SCENE}`, active: false, navigation: false, folder: null };
    }, [made.scene, PACK_SCENE]);
    // The pack compiler stores each embedded document under its own key.
    for (const [field, value] of Object.entries(data)) {
      if (!Array.isArray(value) || !value[0]?._id) continue;
      for (const doc of value) doc._key = `!scenes.${field}!${PACK_SCENE}.${doc._id}`;
    }
    writeFileSync(new URL('../../packs/_source/check-scenes/bounce-check.json', import.meta.url), `${JSON.stringify(data, null, 2)}\n`);
  }
  expect(errors).toEqual([]);
});

test('the check scene imports from the compendium with its panel', async ({ gmPage }) => {
  const imported = await gmPage.evaluate(async (id) => {
    const pack = game.packs.get('penumbra.check-scenes');
    const scene = await game.scenes.importFromCompendium(pack, id);
    await scene.view();
    return { name: scene.name, walls: scene.walls.size, lights: scene.lights.size, tokens: scene.tokens.size, steps: scene.flags.penumbra.checks.steps.length };
  }, PACK_SCENE);
  expect(imported).toEqual({ name: SCENE, walls: 43, lights: 4, tokens: 9, steps: 19 });
  await expect(gmPage.locator('#penumbra-checks .pn-check-item')).toHaveCount(19);
});
