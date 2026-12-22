import { fileURLToPath } from 'node:url';
import { buildScene, test, expect } from 'foundry-test';

const IMPORTED = 'Imported checks';
// importAll() makes a folder of its own, named after the compendium.
const PACK_FOLDER = 'Penumbra Check Scenes';
const FOLDERS = ['Penumbra – Bounce', 'Penumbra – Lights and shadows', 'Penumbra – Volumetrics', 'Penumbra – Judgment Calls', 'Penumbra – Stress', IMPORTED, PACK_FOLDER];

test.use({ launchOptions: { args: process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [] } });

let errors;

test.beforeEach(({ gmPage }) => {
  errors = [];
  gmPage.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  gmPage.on('pageerror', (e) => errors.push(String(e)));
});

test.afterEach(async ({ gmPage }) => {
  await gmPage.evaluate(async (names) => {
    const folders = game.folders.filter((f) => names.includes(f.name));
    await Scene.deleteDocuments(game.scenes.filter((s) => folders.includes(s.folder)).map((s) => s.id));
    await Folder.deleteDocuments(folders.map((f) => f.id));
    return game.folders.filter((f) => f.type === 'Scene').map((f) => f.name);
  }, FOLDERS).then((left) => expect(left).toEqual([]));
  // The checks panel closes over a few frames once its scenes are gone; the next test must not meet it mid-close.
  await expect(gmPage.locator('#guided-test')).toHaveCount(0);
});

const panelOf = (page) => {
  const panel = page.locator('#guided-test');
  const settled = async (picked) => {
    await expect(panel.locator('.gt-picked')).toHaveText(picked);
    await expect(panel.locator('.gt-busy')).toHaveCount(0);
  };
  const show = async (label, title) => {
    await panel.locator('.gt-picker').click();
    await panel.locator('.gt-show', { hasText: title }).click();
    await settled(`${label} · ${title}`);
  };
  return { panel, settled, show };
};

test("the Bounce test's panel walks its scenes and sets each one up", async ({ gmPage }) => {
  // Foundry refuses a scene switch while the first canvas loads, and that load may not have begun yet.
  await gmPage.waitForFunction(() => !canvas.loading && (canvas.ready || !game.scenes.viewed));
  await buildScene(gmPage, fileURLToPath(new URL('../scenes/bounce-check-macro.js', import.meta.url)));
  const { panel, settled, show } = panelOf(gmPage);
  await expect(panel.locator('.gt-item')).toHaveCount(20);
  const state = () => gmPage.evaluate(() => {
    const marked = (type, mark) => canvas.scene.getEmbeddedCollection(type).find((d) => d.flags['guided-test']?.id === mark);
    const viewer = marked('Token', 'viewer');
    return {
      scene: canvas.scene.name, bounce: canvas.scene.flags.penumbra.bounce.directional !== 'off',
      doors: ['door', 'doorA', 'doorB'].map((id) => marked('Wall', id)?.ds ?? null), rotation: marked('AmbientLight', 'sun')?.rotation ?? null,
      lifts: game.modules.get('penumbra').api.bounce.diagnose().simple.lifts.length,
      viewer: viewer ? [viewer.x, viewer.y] : null, controlled: canvas.tokens.controlled.map((t) => t.name),
    };
  });

  await panel.locator('.gt-go').click();
  await settled('1a · Shut door keeps the room black');
  const shut = await state();
  await show('1b', 'Open door lights the whole room');
  await gmPage.waitForTimeout(1000);
  const open = await state();
  expect([shut.doors[0], open.doors[0]]).toEqual([0, 1]);
  expect(open.lifts).toBeGreaterThan(shut.lifts);

  await show('2a', "Without Bounce, room 1's shade is black");
  expect(await state()).toMatchObject({ scene: 'Rooms and doors', bounce: false, doors: [null, 1, 0] });
  await show('2e', 'Light passes one doorway only');
  expect(await state()).toMatchObject({ bounce: true, doors: [null, 1, 1], controlled: ['Player POV'] });
  await show('4d', 'Dim light off: it is hidden');
  expect(await state()).toMatchObject({ scene: 'Lamps', viewer: [800, 1100], controlled: ['Player POV'] });
  await show('3b', 'The lift turns with the light');
  expect(await state()).toMatchObject({ scene: 'Low wall in daylight', rotation: 0 });
  await panel.locator('.gt-press', { hasText: 'Turn the daylight by 45°' }).click();
  await expect.poll(async () => (await state()).rotation).toBe(45);
  await panel.locator('.gt-press', { hasText: 'Turn the daylight back' }).click();
  await expect.poll(async () => (await state()).rotation).toBe(0);

  await panel.locator('.gt-verdict.pass').click();
  await settled("4a · A lamp's bounce lifts a shadow");
  expect(await state()).toMatchObject({ scene: 'Lamps' });
  await expect(panel.locator('.gt-count')).toHaveText('1 of 20 answered');
  const { checks } = await gmPage.evaluate(() => game.modules.get('guided-test').api.report());
  expect(checks.filter((c) => c.result !== 'unchecked')).toEqual([{ label: '3b', scene: 'Low wall in daylight', title: 'The lift turns with the light', result: 'pass' }]);
  expect(errors).toEqual([]);
});

test('the Penumbra Test Scenes compendium holds its five tests, ready to walk', async ({ gmPage }) => {
  await gmPage.waitForFunction(() => !canvas.loading && (canvas.ready || !game.scenes.viewed));
  const imported = await gmPage.evaluate(async (name) => {
    const parent = await Folder.create({ name, type: 'Scene' });
    const scenes = await game.packs.get('penumbra.check-scenes').importAll({ folderId: parent.id });
    const spots = scenes.flatMap((s) => s.lights.filter((l) => l.flags.penumbra?.spot?.role === 'source').map((l) => s.lights.has(l.flags.penumbra.spot.targetId)));
    const marked = (scene, { type, id }) => scene.getEmbeddedCollection(type).some((d) => d.flags['guided-test']?.id === id);
    const buttons = scenes.flatMap((scene) => (scene.flags['guided-test']?.checks?.steps ?? []).flatMap((step) => (step.press ?? []).flatMap((press) => [press, press.back].filter(Boolean).map((side) => ({ scene, side })))));
    const lost = buttons.flatMap(({ scene, side }) => side.actions.filter((a) => ['update', 'viewer', 'sheet'].includes(a.do) && !marked(scene, { type: a.type ?? 'Token', id: a.id })).map(() => `${scene.name}: ${side.label}`));
    return { scenes: scenes.length, spots, buttons: buttons.length, lost };
  }, IMPORTED);
  expect(imported).toEqual({ scenes: 21, spots: [true, true, true, true, true], buttons: 80, lost: [] });
  await gmPage.waitForFunction(() => !canvas.loading);
  await gmPage.evaluate(() => game.scenes.getName('Light at a moving door').view());
  const { panel, show } = panelOf(gmPage);
  await expect(panel.locator('.window-title')).toHaveText('Penumbra – Lights and shadows');
  await show('3b', 'Opening door');
  await expect(panel.locator('.gt-again')).toHaveCount(0);
  const door = () => gmPage.evaluate(() => canvas.scene.walls.find((w) => w.flags['guided-test']?.id === 'door').ds);
  expect(await door()).toBe(0);
  await panel.locator('.gt-press', { hasText: 'Open the door' }).click();
  await expect.poll(door).toBe(1);
  await panel.locator('.gt-press', { hasText: 'Shut the door' }).click();
  await expect.poll(door).toBe(0);
  await show('4a', 'Global light casts no shadow');
  await expect(panel.locator('.gt-again')).toHaveText('Run test');
  expect(errors).toEqual([]);
});

test("the performance panel's list of tests imports a test and opens its checks", async ({ gmPage, moduleId }) => {
  await gmPage.waitForFunction(() => !canvas.loading && (canvas.ready || !game.scenes.viewed));
  await gmPage.evaluate((id) => { game.modules.get(id).api.perf.open(); }, moduleId);
  const perf = gmPage.locator('#penumbra-perf');
  const choose = async () => {
    await perf.getByLabel('Tests').selectOption('Penumbra – Lights and shadows');
    await perf.getByRole('button', { name: 'Open', exact: true }).click();
  };
  await expect(perf.locator('.picker optgroup[label="Penumbra"]')).toHaveCount(1);
  const listed = await perf.locator('.picker optgroup').evaluateAll((groups) => groups.map((g) => [g.label, [...g.children].map((o) => o.text)]));
  // Slow Doors, on in the shared test world, may list its own.
  expect(listed.filter(([label]) => ['Speed tests', 'Penumbra'].includes(label))).toEqual([
    ['Speed tests', ['Stress (5 checks)']],
    ['Penumbra', [expect.stringMatching(/^Bounce \(/), expect.stringMatching(/^Judgment Calls \(/), expect.stringMatching(/^Lights and shadows \(/), expect.stringMatching(/^Volumetrics \(/)]],
  ]);
  // The panel draws itself again each second; the choice has to outlast that.
  await perf.getByLabel('Tests').selectOption('Penumbra – Volumetrics');
  await gmPage.waitForTimeout(1500);
  await expect(perf.getByLabel('Tests')).toHaveValue('Penumbra – Volumetrics');
  await choose();
  const { panel, settled } = panelOf(gmPage);
  await expect(panel.locator('.window-title')).toHaveText('Penumbra – Lights and shadows', { timeout: 20_000 });
  expect(await gmPage.evaluate(() => [canvas.scene.name, canvas.scene.folder.name, game.scenes.filter((s) => s.folder === canvas.scene.folder).length])).toEqual(['Mist round a lamp', 'Penumbra – Lights and shadows', 7]);
  await panel.locator('.gt-go').click();
  await settled('1a · The shadow has a soft edge');

  await gmPage.evaluate(() => foundry.applications.instances.get('guided-test').minimize());
  await choose();
  await expect(panel.locator('.gt-picked')).toBeVisible();
  expect(await gmPage.evaluate(() => game.scenes.filter((s) => s.folder?.name === 'Penumbra – Lights and shadows').length)).toBe(7);
  await perf.locator('[data-action="close"]').click();
  expect(errors).toEqual([]);
});
