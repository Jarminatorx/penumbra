import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_window';
const OTHER_SHEET = 'penumbra.E2EOtherLightSheet';
const BOUNCE = 'flags.penumbra.bounce.strength';

const viewed = (page) => page.waitForFunction((name) => globalThis.canvas?.ready && !canvas.loading && canvas.scene?.name === name, SCENE);

async function prepare(page) {
  await viewed(page);
  await page.addStyleTag({ content: '#notifications, #notifications * { pointer-events: none !important; }' });
  await page.evaluate(async () => {
    const lights = await import('/modules/penumbra/scripts/host/scene/lights.js');
    globalThis.e2e = {
      lights,
      light: canvas.scene.lights.contents[0],
      root: () => e2e.light.sheet.element,
      field: (name) => e2e.root().querySelector(`[name="${name}"]`),
      saved: async () => (await foundry.documents.BaseAmbientLight.implementation.database.get(getDocumentClass('AmbientLight'), { query: {}, parent: canvas.scene })).find((doc) => doc.id === e2e.light.id).toObject()
    };
  });
}

test.beforeEach(async ({ gmPage }) => {
  await gmPage.waitForFunction(() => globalThis.game?.ready && !canvas.loading && (canvas.ready || !game.scenes.viewed));
  await gmPage.evaluate(async (name) => {
    const scene = await Scene.create({ name, width: 2000, height: 1500, padding: 0, grid: { size: 100 }, lights: [{ x: 700, y: 500, config: { dim: 6, bright: 3 } }] });
    await scene.activate();
    await scene.view();
  }, SCENE);
  await prepare(gmPage);
});

test.afterEach(async ({ gmPage }) => {
  await gmPage.evaluate(async ({ name, other }) => {
    for (const app of foundry.applications.instances.values()) if (app.document?.documentName === 'AmbientLight') await app.close();
    const sheets = CONFIG.AmbientLight.sheetClasses.base;
    if (sheets[other]) {
      delete sheets[other];
      sheets['penumbra.PenumbraLightConfig'].default = true;
    }
    delete globalThis.e2e;
    await Scene.deleteDocuments(game.scenes.filter((scene) => scene.name === name).map((scene) => scene.id));
  }, { name: SCENE, other: OTHER_SHEET });
});

async function open(page) {
  const id = await page.evaluate(async () => { await e2e.light.sheet.render({ force: true }); return e2e.light.sheet.id; });
  const sheet = page.locator(`[id="${id}"]`);
  await expect(sheet.locator('.pn-type')).toBeVisible();
  return sheet;
}

async function close(page, sheet) {
  await page.evaluate(() => e2e.light.sheet.close());
  await expect(sheet).toHaveCount(0);
}

async function type(sheet, name, value) {
  const named = sheet.locator(`[name="${name}"]`).first();
  const field = (await named.isHidden()) ? named.locator('xpath=..').locator('.panel-wbox, .pn-wbox') : named;
  await field.fill(String(value));
  await field.press('Tab');
}

const saved = (page) => page.evaluate(async () => { const { x, config, flags } = await e2e.saved(); return { x, dim: config.dim, bright: config.bright, bounce: flags.penumbra?.bounce?.strength ?? null, spot: flags.penumbra?.spot ?? null }; });

const setType = async (page, sheet, label, want) => {
  await sheet.locator('.pn-type button', { hasText: label }).click();
  await page.waitForFunction((kind) => e2e.lights.lightType(e2e.light) === kind, want);
  await expect(sheet.locator('.pn-type button.pn-active')).toHaveText(label);
};

const toClient = (page, x, y) => page.evaluate(([px, py]) => {
  const p = canvas.stage.worldTransform.apply({ x: px, y: py }), r = canvas.app.view.getBoundingClientRect();
  return { x: r.left + p.x * (r.width / canvas.app.renderer.screen.width), y: r.top + p.y * (r.height / canvas.app.renderer.screen.height) };
}, [x, y]);

async function showMap(page) {
  await page.evaluate(async () => {
    canvas.lighting.activate();
    await canvas.pan({ x: 1000, y: 750, scale: 0.6 });
    e2e.light.sheet.setPosition({ left: 1000, top: 40 });
    canvas.lighting.releaseAll();
  });
  await page.waitForTimeout(400);
}

async function drag(page, [fromX, fromY], [toX, toY]) {
  const from = await toClient(page, fromX, fromY), to = await toClient(page, toX, toY);
  await page.mouse.move(from.x, from.y);
  await page.mouse.move(from.x + 1, from.y + 1);
  await page.waitForTimeout(400);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
}

test("two GMs edit one light, and closing each window puts back that GM's own edit alone", async ({ gmPage, joinAs }) => {
  const other = await joinAs('Assistant');
  await other.evaluate((name) => game.scenes.getName(name).view().then(() => true), SCENE);
  await prepare(other);
  const mine = await open(gmPage), theirs = await open(other);
  await type(mine, 'config.dim', 8);
  await expect(theirs.locator('[name="config.dim"]').first()).toHaveValue('8');
  await type(theirs, BOUNCE, 0.8);
  await expect.poll(() => gmPage.evaluate((name) => Number(e2e.field(name).value), BOUNCE)).toBe(0.8);
  await close(gmPage, mine);
  await expect.poll(() => saved(gmPage)).toMatchObject({ dim: 6, bounce: 0.8 });
  await expect(theirs.locator('[name="config.dim"]').first()).toHaveValue('6');
  await close(other, theirs);
  await expect.poll(() => saved(gmPage)).toMatchObject({ dim: 6, bounce: null });
});

test('closing puts back an edit made before a change of type, and the new type stays', async ({ gmPage }) => {
  const sheet = await open(gmPage);
  await type(sheet, BOUNCE, 0.8);
  await expect.poll(async () => (await saved(gmPage)).bounce).toBe(0.8);
  await setType(gmPage, sheet, 'Spotlight', 'spot');
  await expect.poll(() => gmPage.evaluate((name) => Number(e2e.field(name).value), BOUNCE)).toBe(0.8);
  await close(gmPage, sheet);
  await expect.poll(async () => (await saved(gmPage)).bounce).toBe(null);
  expect((await saved(gmPage)).spot).toMatchObject({ role: 'source' });
});

test('with Preview off a redraw keeps the edit in its field and off the light', async ({ gmPage }) => {
  const sheet = await open(gmPage), preview = sheet.locator('[data-panel-switch="preview"] input');
  await type(sheet, 'config.dim', 8);
  await expect.poll(async () => (await saved(gmPage)).dim).toBe(8);
  await preview.uncheck();
  await expect.poll(async () => (await saved(gmPage)).dim).toBe(6);
  await gmPage.evaluate(() => e2e.light.sheet.render());
  await gmPage.waitForTimeout(300);
  await expect(preview).not.toBeChecked();
  await expect(sheet.locator('[name="config.dim"]')).toHaveValue('8');
  await expect(sheet.locator('[name="config.dim"]')).toHaveAttribute('data-panel-waiting');
  await preview.check();
  await expect.poll(async () => (await saved(gmPage)).dim).toBe(8);
});

test('a colour shows on the light while its picker is open, and saves when the picker closes', async ({ gmPage }) => {
  const sheet = await open(gmPage);
  const swatch = sheet.locator('[name="config.color"] input[type="color"]');
  await swatch.evaluate((el) => { el.value = '#00ff00'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await expect.poll(() => gmPage.evaluate(() => e2e.light.object.lightSource.data.color)).toBe(0x00ff00);
  expect(await gmPage.evaluate(async () => (await e2e.saved()).config.color)).toBe(null);
  await swatch.evaluate((el) => el.dispatchEvent(new Event('change', { bubbles: true })));
  await expect.poll(() => gmPage.evaluate(async () => (await e2e.saved()).config.color)).toBe('#00ff00');
});

test('a light dragged on the map with its window open shows its place in the fields', async ({ gmPage }) => {
  const sheet = await open(gmPage);
  await type(sheet, 'config.bright', 4);
  await showMap(gmPage);
  await drag(gmPage, [700, 500], [500, 900]);
  await gmPage.mouse.up();
  await expect.poll(async () => (await saved(gmPage)).x).toBeLessThan(600);
  const at = await saved(gmPage);
  await expect(sheet.locator('[name="x"]')).toHaveValue(String(at.x));
  await close(gmPage, sheet);
  await expect.poll(async () => (await saved(gmPage)).bright).toBe(3);
  expect((await saved(gmPage)).x, 'the light stays where it was dropped').toBe(at.x);
});

test('a number box drags sideways: the light follows, and it saves once on release', async ({ gmPage }) => {
  const OFFSET = 'flags.penumbra.gobo.offsetX';
  await gmPage.evaluate(() => e2e.light.update({ 'flags.penumbra.gobo': { image: 'grid', projection: 'flat', offsetX: 0 } }));
  const sheet = await open(gmPage);
  await sheet.locator('nav [data-tab]', { hasText: 'Gobo' }).click();
  const box = sheet.locator(`[name="${OFFSET}"]`);
  await box.scrollIntoViewIfNeeded();
  const { x, y, width, height } = await box.boundingBox(), at = [x + width / 2, y + height / 2];
  await gmPage.evaluate(() => { e2e.saves = 0; Hooks.on('updateAmbientLight', () => { e2e.saves++; }); });
  await gmPage.mouse.move(...at);
  expect(await box.evaluate((el) => getComputedStyle(el).cursor)).toBe('ew-resize');
  await gmPage.mouse.down();
  await gmPage.mouse.move(at[0] + 40, at[1] + 5, { steps: 10 });
  const during = await gmPage.evaluate(async (name) => ({ field: Number(e2e.field(name).value), light: e2e.light.flags.penumbra.gobo.offsetX, saves: e2e.saves, saved: (await e2e.saved()).flags.penumbra.gobo.offsetX }), OFFSET);
  await gmPage.mouse.up();
  await expect.poll(() => gmPage.evaluate(async () => (await e2e.saved()).flags.penumbra.gobo.offsetX)).toBe(0.5);
  expect(during).toEqual({ field: 0.5, light: 0.5, saves: 0, saved: 0 });
  await box.click();
  await gmPage.keyboard.type('0.2');
  await gmPage.keyboard.press('Tab');
  await expect.poll(() => gmPage.evaluate(async () => (await e2e.saved()).flags.penumbra.gobo.offsetX)).toBe(0.2);
  await close(gmPage, sheet);
});

test("Rotation's dial turns the gobo as its arm is dragged, and saves on release", async ({ gmPage }, testInfo) => {
  const ROTATION = 'flags.penumbra.gobo.rotation', rotation = () => gmPage.evaluate(async () => (await e2e.saved()).flags.penumbra.gobo.rotation ?? null);
  await gmPage.evaluate(() => e2e.light.update({ 'flags.penumbra.gobo': { image: 'grid', projection: 'flat' } }));
  const sheet = await open(gmPage);
  await sheet.locator('nav [data-tab]', { hasText: 'Gobo' }).click();
  const box = sheet.locator(`[name="${ROTATION}"]`), dial = box.locator('xpath=..').locator('.pn-dial');
  await dial.scrollIntoViewIfNeeded();
  const { x, y, width, height } = await dial.boundingBox(), [cx, cy] = [x + width / 2, y + height / 2];
  await gmPage.mouse.move(cx, cy - 10);
  await gmPage.mouse.down();
  await gmPage.mouse.move(cx + 60, cy - 60, { steps: 6 });
  const during = await gmPage.evaluate((name) => [e2e.field(name).value, e2e.light.flags.penumbra.gobo.rotation], ROTATION);
  await testInfo.attach('dial', { body: await sheet.screenshot(), contentType: 'image/png' });
  const before = await rotation();
  await gmPage.mouse.up();
  await expect.poll(rotation).toBe(45);
  expect({ during, before }).toEqual({ during: ['45', 45], before: null });
  await close(gmPage, sheet);
});

test("a spotlight's aim dragged on the map with its window open moves the beam, and an edit made before still goes back", async ({ gmPage }) => {
  const sheet = await open(gmPage);
  await setType(gmPage, sheet, 'Spotlight', 'spot');
  await type(sheet, 'flags.penumbra.spot.cone', 50);
  await expect.poll(async () => (await saved(gmPage)).spot.cone).toBe(50);
  await showMap(gmPage);
  const target = () => gmPage.evaluate(() => { const { x, y } = canvas.scene.lights.get(e2e.light.flags.penumbra.spot.targetId); return [x, y]; });
  const from = await target();
  await drag(gmPage, from, [from[0], from[1] + 400]);
  await gmPage.waitForTimeout(300);
  const beam = await gmPage.evaluate(() => game.modules.get('penumbra').api.spot.getSpot(e2e.light.object).target.y);
  expect(beam, 'the beam follows the drag').toBeGreaterThan(from[1] + 200);
  expect(await target(), 'nothing is saved while the button is down').toEqual(from);
  await gmPage.mouse.up();
  await expect.poll(async () => (await target())[1]).toBeGreaterThan(from[1] + 200);
  const aimed = await target();
  await close(gmPage, sheet);
  await expect.poll(async () => (await saved(gmPage)).spot.cone).toBe(30);
  expect(await target()).toEqual(aimed);
});

test("another module's light sheet has Penumbra's sections, and Foundry saves it on Update alone", async ({ gmPage }) => {
  await gmPage.evaluate(() => {
    class E2EOtherLightSheet extends foundry.applications.sheets.AmbientLightConfig {}
    foundry.applications.apps.DocumentSheetConfig.registerSheet(CONFIG.AmbientLight.documentClass, 'penumbra', E2EOtherLightSheet, { makeDefault: true, label: 'E2E' });
    e2e.light._sheet = null;
  });
  const sheet = await open(gmPage);
  expect(await gmPage.evaluate(() => e2e.light.sheet.constructor.name)).toBe('E2EOtherLightSheet');
  await expect(sheet.locator('[data-panel-switch="preview"]')).toHaveCount(0);
  await expect(sheet.locator('nav [data-tab="gobo"]')).toHaveCount(1);
  await expect(sheet.locator('nav [data-tab="volumes"]')).toHaveCount(1);
  await type(sheet, 'config.dim', 8);
  await gmPage.waitForTimeout(400);
  expect(await saved(gmPage)).toMatchObject({ dim: 6 });
  await setType(gmPage, sheet, 'Spotlight', 'spot');
  await expect(sheet.locator('fieldset.pn-spot')).toBeVisible();
  await type(sheet, BOUNCE, 0.8);
  await sheet.locator('button[type="submit"]').click();
  await expect(sheet).toHaveCount(0);
  await expect.poll(() => saved(gmPage)).toMatchObject({ bounce: 0.8, spot: { role: 'source' } });
});

test("Wall Profile's Range Top sits in the light window once, saves with it and goes back on close", async ({ gmPage }) => {
  const sheet = await open(gmPage), rangeTop = sheet.locator('[name="flags.wall-profile.rangeTop"]');
  await expect(rangeTop).toBeVisible();
  await gmPage.evaluate(() => e2e.light.sheet.render());
  await expect(rangeTop).toHaveCount(1);
  const height = () => gmPage.evaluate(async () => (await e2e.saved()).flags['wall-profile']?.rangeTop ?? null);
  await rangeTop.fill('12');
  await rangeTop.press('Tab');
  await expect.poll(height).toBe(12);
  await close(gmPage, sheet);
  await expect.poll(height).toBe(null);
});

test.describe('beside Tagger', () => {
  const setActive = async (page, active) => {
    const changed = await page.evaluate(async (on) => {
      if (!game.modules.get('tagger') || game.modules.get('tagger').active === on) return false;
      await game.settings.set('core', 'moduleConfiguration', { ...game.settings.get('core', 'moduleConfiguration'), tagger: on });
      return true;
    }, active);
    if (changed) await page.reload();
    await page.waitForFunction(() => globalThis.game?.ready);
    return changed;
  };

  test("Tagger's tags sit in the light window once and are saved", async ({ gmPage }) => {
    test.skip(!(await gmPage.evaluate(() => !!game.modules.get('tagger'))), 'Tagger is not in this Foundry');
    const switched = await setActive(gmPage, true);
    try {
      await prepare(gmPage);
      const sheet = await open(gmPage), tags = sheet.locator('.tagger');
      await expect(tags).toHaveCount(1);
      await gmPage.evaluate(() => e2e.light.sheet.render());
      await expect(tags).toHaveCount(1);
      await tags.locator('input[type="text"]').first().fill('lamp');
      await tags.locator('input[type="text"]').first().press('Enter');
      await sheet.locator('button[type="submit"]').click();
      await expect(sheet).toHaveCount(0);
      await expect.poll(() => gmPage.evaluate(async () => (await e2e.saved()).flags.tagger?.tags ?? null)).toEqual(['lamp']);
    } finally {
      if (switched) await setActive(gmPage, false);
    }
  });
});

test('every number of Foundry\'s own drags, its range pickers are sliders, and a drag saves once', async ({ gmPage }) => {
  const sheet = await open(gmPage);
  const numbers = await sheet.evaluate((root) => {
    const own = [...root.querySelectorAll('input[type="number"][name], range-picker[name]')].filter((el) => e2e.light.schema.getField(el.getAttribute('name')));
    return { pickers: root.querySelectorAll('range-picker').length, missed: own.filter((el) => !el.hasAttribute('data-panel-number')).map((el) => el.name), twice: own.filter((el) => el.parentElement.querySelectorAll('input[type="range"]').length > 1).map((el) => el.name), alpha: own.some((el) => el.name === 'config.alpha' && el.hidden), dim: own.some((el) => el.name === 'config.dim' && !el.hidden) };
  });
  expect(numbers).toEqual({ pickers: 0, missed: [], twice: [], alpha: true, dim: true });
  await gmPage.evaluate(() => {
    e2e.writes = [];
    e2e.watching = Hooks.on('updateAmbientLight', (_, { _id, ...changes }) => e2e.writes.push(foundry.utils.flattenObject(changes)));
  });
  for (const [name, box] of [['config.dim', sheet.locator('[name="config.dim"]')], ['config.alpha', sheet.locator('[name="config.alpha"]').locator('xpath=..').locator('.panel-wbox')]]) {
    await box.scrollIntoViewIfNeeded();
    const { x, y, width, height } = await box.boundingBox();
    await gmPage.mouse.move(x + width / 2, y + height / 2);
    await gmPage.mouse.down();
    await gmPage.mouse.move(x + width / 2 + 24, y + height / 2, { steps: 6 });
    expect(await gmPage.evaluate(() => e2e.writes)).toEqual([]);
    await gmPage.mouse.up();
    await expect.poll(() => gmPage.evaluate(() => e2e.writes.splice(0))).toEqual([{ [name]: Number(await box.inputValue()) }]);
  }
  await sheet.screenshot({ path: test.info().outputPath('light.png') });
  await gmPage.evaluate(() => Hooks.off('updateAmbientLight', e2e.watching));
  await close(gmPage, sheet);
  await expect.poll(async () => (await saved(gmPage)).dim).toBe(6);
});
