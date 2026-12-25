import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_gobo_tile';
const KINDS = ['spot', 'flat', 'omni', 'directional'];
const TILE = 'flags.penumbra.gobo.tile';

// One light of each kind; `gobo` gives each one's saved gobo, with Flat's projection added.
async function openScene(gmPage, gobo) {
  await gmPage.waitForFunction(() => globalThis.game?.ready && !canvas.loading && (canvas.ready || !game.scenes.viewed));
  await gmPage.evaluate(async ([name, saved]) => {
    const scene = await Scene.create({ name, width: 3000, height: 2000, padding: 0, grid: { size: 100 } });
    await scene.view();
    await new Promise((resolve) => { const wait = () => (canvas.ready && canvas.scene?.name === name ? resolve() : setTimeout(wait, 50)); wait(); });
    const api = game.modules.get('penumbra').api;
    const made = await api.spot.createSpotlight({ x: 500, y: 1000, elevation: 4, targetX: 900, targetY: 1000, range: 12 });
    const lamps = await canvas.scene.createEmbeddedDocuments('AmbientLight', [{ x: 1500, y: 500, config: { dim: 6, bright: 3 } }, { x: 1500, y: 1500, config: { dim: 6, bright: 3 } }]);
    const lights = { spot: made.find((l) => l.flags.penumbra.spot.role === 'source'), flat: lamps[0], omni: lamps[1], directional: await api.directional.create({ rotation: 0, altitude: 60 }) };
    for (const [kind, doc] of Object.entries(lights)) await doc.update({ 'flags.penumbra.gobo': { ...saved, ...(kind === 'flat' ? { projection: 'flat' } : {}) } });
    const at = (path) => import(`/modules/penumbra/scripts/${path}`);
    const [config, menu] = await Promise.all([at('light/gobo/config.js'), at('ui/light-sheet/field-menu.js')]);
    const field = (doc) => doc.sheet.element.querySelector('[name="flags.penumbra.gobo.tile"]');
    globalThis.e2e = {
      lights, config, menu, field,
      onCanvas: (kind) => config.goboConfig(lights[kind]).tile,
      shader: (kind) => lights[kind].object.lightSource.layers.illumination.shader.uniforms.pnGoboTile,
      // The sheet's Tile field, the default a blank there stands for, and what its Reset to default would write.
      onSheet: async (kind) => {
        const doc = lights[kind];
        await doc.sheet.render({ force: true });
        const out = { shown: field(doc).value, standsFor: field(doc).dataset.pnDefault, reset: menu.defaultFor(doc, 'flags.penumbra.gobo.tile', field(doc)).value };
        await doc.sheet.close();
        return out;
      }
    };
  }, [SCENE, gobo]);
  await gmPage.addStyleTag({ content: '#notifications, #notifications * { pointer-events: none !important; }' });
  await gmPage.waitForTimeout(600);
}

const readAll = (gmPage) => gmPage.evaluate(async (kinds) => {
  const out = {};
  for (const kind of kinds) out[kind] = { canvas: e2e.onCanvas(kind), tiles: e2e.shader(kind) > 0.5, ...await e2e.onSheet(kind) };
  return out;
}, KINDS);

test.afterEach(async ({ gmPage }) => {
  await gmPage.waitForFunction(() => !canvas.loading);
  await gmPage.evaluate(async (name) => {
    document.querySelectorAll('nav.pn-field-menu').forEach((el) => el.remove());
    for (const app of foundry.applications.instances.values()) if (app.document?.documentName === 'AmbientLight') await app.close();
    delete globalThis.e2e;
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
  }, SCENE);
});

test('a gobo with no Tile saved tiles by its light: Off on a spotlight, Repeat on a Flat lamp, an Omni lamp and a directional light', async ({ gmPage }) => {
  await openScene(gmPage, { image: 'grid' });
  const seen = await readAll(gmPage);

  expect(seen.spot).toEqual({ canvas: 'off', tiles: false, shown: '', standsFor: 'off', reset: null });
  for (const kind of ['flat', 'omni', 'directional']) expect(seen[kind], kind).toEqual({ canvas: 'repeat', tiles: true, shown: '', standsFor: 'repeat', reset: null });
});

test("Reset to default on the Tile field gives the light's own default, and the light takes it", async ({ gmPage }) => {
  await openScene(gmPage, { image: 'grid' });
  const resetOn = async (kind) => {
    const id = await gmPage.evaluate(async (k) => { await e2e.lights[k].sheet.render({ force: true }); return e2e.lights[k].sheet.id; }, kind);
    const tile = gmPage.locator(`[id="${id}"] [name="${TILE}"]`);
    await gmPage.locator(`[id="${id}"] nav [data-tab]`, { hasText: 'Gobo' }).click();
    await tile.selectOption('mirror');
    await gmPage.waitForFunction((k) => e2e.onCanvas(k) === 'mirror', kind);
    await tile.click({ button: 'right' });
    await gmPage.locator('nav.pn-field-menu button', { hasText: 'Reset to default value' }).click();
    await gmPage.waitForFunction((k) => e2e.onCanvas(k) !== 'mirror', kind);
    const after = await gmPage.evaluate((k) => ({ shown: e2e.field(e2e.lights[k]).value, canvas: e2e.onCanvas(k), saved: e2e.lights[k].flags.penumbra.gobo.tile }), kind);
    await gmPage.evaluate((k) => e2e.lights[k].sheet.close(), kind);
    return after;
  };
  const spot = await resetOn('spot'), flat = await resetOn('flat');

  expect(spot).toEqual({ shown: '', canvas: 'off', saved: null });
  expect(flat).toEqual({ shown: '', canvas: 'repeat', saved: null });
});

test('a gobo saved with the old false reads as one with no Tile, and an old true repeats', async ({ gmPage }) => {
  await openScene(gmPage, { image: 'grid', tile: false });
  const wasFalse = await readAll(gmPage);
  await gmPage.evaluate(async () => { for (const doc of Object.values(e2e.lights)) await doc.update({ 'flags.penumbra.gobo.tile': true }); });
  await gmPage.waitForTimeout(400);
  const wasTrue = await gmPage.evaluate((kinds) => Object.fromEntries(kinds.map((kind) => [kind, e2e.onCanvas(kind)])), KINDS);
  await gmPage.evaluate(async () => { for (const doc of Object.values(e2e.lights)) await doc.update({ 'flags.penumbra.gobo.tile': 'off' }); });
  await gmPage.waitForTimeout(400);
  const saidOff = await gmPage.evaluate((kinds) => Object.fromEntries(kinds.map((kind) => [kind, e2e.onCanvas(kind)])), KINDS);

  expect(wasFalse.spot).toEqual({ canvas: 'off', tiles: false, shown: '', standsFor: 'off', reset: null });
  for (const kind of ['flat', 'omni', 'directional']) expect(wasFalse[kind], kind).toEqual({ canvas: 'repeat', tiles: true, shown: '', standsFor: 'repeat', reset: null });
  expect(wasTrue).toEqual({ spot: 'repeat', flat: 'repeat', omni: 'repeat', directional: 'repeat' });
  expect(saidOff, 'Off is a choice on a spotlight and a Flat lamp; the others have no edge to stop at').toEqual({ spot: 'off', flat: 'off', omni: 'repeat', directional: 'repeat' });
});

test('Tile lists Off only where an image can end: on a spotlight and a Flat lamp, and a lamp gains or loses it with its Projection', async ({ gmPage }) => {
  await openScene(gmPage, { image: 'grid' });
  const listed = await gmPage.evaluate(async (kinds) => {
    const out = {};
    for (const kind of kinds) {
      const doc = e2e.lights[kind];
      await doc.sheet.render({ force: true });
      out[kind] = [...e2e.field(doc).options].map((option) => option.value);
      await doc.sheet.close();
    }
    return out;
  }, KINDS);

  const id = await gmPage.evaluate(async () => { await e2e.lights.flat.sheet.render({ force: true }); return e2e.lights.flat.sheet.id; });
  const tile = gmPage.locator(`[id="${id}"] [name="${TILE}"]`);
  const options = () => tile.evaluate((select) => [...select.options].map((option) => option.value));
  await gmPage.locator(`[id="${id}"] nav [data-tab]`, { hasText: 'Gobo' }).click();
  await tile.selectOption('off');
  await gmPage.waitForFunction(() => e2e.onCanvas('flat') === 'off');
  await gmPage.locator(`[id="${id}"] [name="flags.penumbra.gobo.projection"]`).selectOption('omni');
  const asOmni = { options: await options(), shown: await tile.inputValue() };
  await gmPage.locator(`[id="${id}"] [name="flags.penumbra.gobo.projection"]`).selectOption('flat');
  const asFlat = await options();

  expect(listed).toEqual({ spot: ['', 'off', 'repeat', 'mirror'], flat: ['', 'off', 'repeat', 'mirror'], omni: ['', 'repeat', 'mirror'], directional: ['', 'repeat', 'mirror'] });
  expect(asOmni).toEqual({ options: ['', 'repeat', 'mirror'], shown: 'repeat' });
  expect(asFlat).toEqual(['', 'off', 'repeat', 'mirror']);
});
