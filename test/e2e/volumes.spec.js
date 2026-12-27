import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_volumes';
const AIR = { enabled: true, useDefaults: false, brightness: 1, mist: { brightness: 1 } };

// A point light, a spotlight and a directional light with air; a plain light without.
test.beforeEach(async ({ gmPage }) => {
  await gmPage.waitForFunction(() => globalThis.game?.ready && !canvas.loading && (canvas.ready || !game.scenes.viewed));
  await gmPage.evaluate(async ([name, air]) => {
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
    const lamp = (label, x, y, volumes) => ({ x, y, config: { dim: 5, bright: 2 }, flags: { e2e: { name: label }, penumbra: volumes ? { volumes } : {} } });
    const scene = await Scene.create({
      name, width: 4000, height: 2000, padding: 0, grid: { size: 100 }, environment: { darknessLevel: 1 },
      lights: [lamp('point', 600, 1000, air), lamp('spot', 1600, 1000, air), lamp('directional', 2600, 1000, air), lamp('plain', 3400, 1000, null)]
    });
    await scene.view();
  }, [SCENE, AIR]);
  await gmPage.waitForFunction((name) => canvas.ready && !canvas.loading && canvas.scene?.name === name, SCENE);
  await gmPage.addStyleTag({ content: '#notifications, #notifications * { pointer-events: none !important; }' });
  await gmPage.evaluate(async () => {
    const api = game.modules.get('penumbra').api;
    const doc = (name) => canvas.scene.lights.find((l) => l.flags.e2e?.name === name);
    await api.spot.makeSpotlight(doc('spot'));
    await api.directional.makeDirectional(doc('directional'), { altitude: 40 });
    const frames = (n) => new Promise((done) => { const step = () => (n-- > 0 ? requestAnimationFrame(step) : done()); step(); });
    const report = (name) => api.volumes.diagnose().lights.find((l) => l.id === doc(name).id) ?? null;
    globalThis.e2e = { api, doc, frames, report, air: api.volumes, before: { thisClient: game.settings.get('penumbra', 'volumes.thisClient'), look: game.settings.get('penumbra', 'volumes.look') } };
  });
  await gmPage.waitForFunction(() => ['point', 'spot', 'directional'].every((name) => e2e.report(name)?.drawn));
});

test.afterEach(async ({ gmPage }) => {
  await gmPage.waitForFunction(() => !canvas.loading);
  await gmPage.evaluate(async (name) => {
    for (const app of foundry.applications.instances.values()) if (app.document?.documentName === 'AmbientLight') await app.close();
    if (globalThis.e2e) await game.settings.set('penumbra', 'volumes.thisClient', e2e.before.thisClient);
    if (globalThis.e2e) await game.settings.set('penumbra', 'volumes.look', e2e.before.look);
    canvas.scene?.sheet?.rendered && await canvas.scene.sheet.close();
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
    delete globalThis.e2e;
  }, SCENE);
});

test('each light with Volumetrics on has its air drawn from the saved light, above the tokens; a plain light and a target have none', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const d = e2e.air.diagnose(), by = (name) => e2e.report(name);
    const pick = (r) => r && { drawn: r.drawn, type: r.lightType, from: r.from, origin: r.origin?.slice(0, 2), texture: r.texture, walls: r.beamWalls };
    const target = canvas.scene.lights.find((l) => !l.flags.e2e);
    const out = {
      layer: { root: d.root, parent: d.parent, above: d.order.above, running: d.tickerRunning, failed: d.failed, quality: d.quality },
      point: pick(by('point')), spot: pick(by('spot')), directional: pick(by('directional')),
      plain: d.lights.some((l) => l.id === e2e.doc('plain').id && l.drawn), target: d.lights.some((l) => l.id === target.id && l.drawn),
      drawn: d.lights.filter((l) => l.drawn).length
    };
    await e2e.air.setVolume(e2e.doc('plain'), { enabled: true, useDefaults: false, brightness: 1, mist: { brightness: 1 } });
    await e2e.frames(6);
    out.plainOn = e2e.report('plain')?.drawn ?? false;
    await e2e.air.setVolume(e2e.doc('plain'), { rays: { brightness: 0 }, motes: { brightness: 0 }, mist: { brightness: 0 } });
    await e2e.frames(6);
    out.plainEmpty = e2e.report('plain')?.drawn ?? false;
    return out;
  });

  expect(seen.layer).toMatchObject({ root: true, parent: 'InterfaceCanvasGroup', above: true, running: true, failed: false });
  expect(seen.drawn, 'one drawing per light with Volumetrics on').toBe(3);
  expect(seen.point).toMatchObject({ drawn: true, type: 'point', from: 'saved', origin: [600, 1000] });
  expect(seen.spot).toMatchObject({ drawn: true, type: 'spot', from: 'saved' });
  expect(seen.directional).toMatchObject({ drawn: true, type: 'directional', from: 'saved' });
  expect(seen.point.texture.every((side) => side % 16 === 0), "a light's small texture is sized in steps of 16 px").toBe(true);
  expect([seen.plain, seen.target]).toEqual([false, false]);
  expect(seen.plainOn, 'switched on through the API, it draws at once').toBe(true);
  expect(seen.plainEmpty, 'with rays, motes and mist all at 0 there is nothing to draw').toBe(false);
});

test("a wall across a spotlight's beam is counted for its air, and a window is not", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const lamp = e2e.doc('spot'), beam = e2e.api.spot.getBeam(lamp);
    const target = canvas.scene.lights.find((l) => !l.flags.e2e);
    const mid = { x: (lamp.x + target.x) / 2, y: (lamp.y + target.y) / 2 }, dx = target.x - lamp.x, dy = target.y - lamp.y, len = Math.hypot(dx, dy) || 1;
    const across = [mid.x - dy / len * 150, mid.y + dx / len * 150, mid.x + dy / len * 150, mid.y - dx / len * 150].map(Math.round);
    const out = { before: e2e.report('spot').beamWalls.length, beam: !!beam };
    const [wall] = await canvas.scene.createEmbeddedDocuments('Wall', [{ c: across }]);
    await e2e.frames(10);
    out.walled = e2e.report('spot').beamWalls.length;
    await wall.update({ light: CONST.WALL_SENSE_TYPES.NONE, sight: CONST.WALL_SENSE_TYPES.NONE });
    await e2e.frames(10);
    out.window = e2e.report('spot').beamWalls.length;
    return out;
  });

  expect(seen).toEqual({ before: 0, beam: true, walled: 1, window: 0 });
});

test("with a sighted token selected the air is cut to what the token sees, and the GM with none selected sees it all", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const d = () => { const s = e2e.air.diagnose(); return { filter: s.visionFilter, sight: !!s.sightTexture, polygons: s.sightPolygons }; };
    const out = { gm: d() };
    const [token] = await canvas.scene.createEmbeddedDocuments('Token', [{ name: 'eyes', x: 700, y: 1100, sight: { enabled: true, range: 10 } }]);
    token.object.control();
    await e2e.frames(12);
    out.token = d();
    token.object.release();
    await e2e.frames(12);
    out.released = d();
    return out;
  });

  expect(seen.gm, 'no token selected: nothing cut').toMatchObject({ sight: false });
  expect(seen.token.filter || seen.token.sight, "the token's sight cuts the air").toBe(true);
  expect(seen.released).toMatchObject({ sight: false });
});

test('this client can switch its air off and on, with Shift+Alt+V too, and daylight dims it', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const root = () => canvas.interface.children.find((c) => /volum/i.test(c.name ?? ''));
    const out = { name: root()?.name ?? null, on: { enabled: e2e.air.diagnose().enabled, shown: root()?.visible } };
    await game.settings.set('penumbra', 'volumes.thisClient', false);
    await e2e.frames(6);
    out.off = { enabled: e2e.air.diagnose().enabled, shown: !!root()?.visible && e2e.air.diagnose().lights.some((l) => l.drawn) };
    return out;
  });
  await gmPage.locator('#board').hover();
  await gmPage.keyboard.press('Shift+Alt+KeyV');
  await gmPage.waitForFunction(() => e2e.air.diagnose().enabled === true);
  const after = await gmPage.evaluate(async () => {
    await e2e.frames(6);
    const out = { enabled: game.settings.get('penumbra', 'volumes.thisClient'), drawn: e2e.air.diagnose().lights.filter((l) => l.drawn).length, notice: [...document.querySelectorAll('#notifications li')].some((li) => /volumetric/i.test(li.textContent)) };
    const { entryOf } = await import('/modules/penumbra/scripts/effects/volumes/entries.js'), strength = () => entryOf(e2e.doc('point').id).mesh.shader.uniforms.uAlpha;
    out.dark = strength();
    await canvas.scene.update({ 'environment.darknessLevel': 0 });
    await e2e.frames(20);
    out.day = strength();
    return out;
  });

  expect(seen.on).toEqual({ enabled: true, shown: true });
  expect(seen.off).toEqual({ enabled: false, shown: false });
  expect(after).toMatchObject({ enabled: true, drawn: 3, notice: true });
  expect(after.day, 'in daylight the air is fainter than in the dark').toBeLessThan(after.dark);
});

const F = (key) => `flags.penumbra.volumes.${key}`;

async function openTab(gmPage, name) {
  const id = await gmPage.evaluate(async (lamp) => { const sheet = e2e.doc(lamp).sheet; await sheet.render({ force: true }); return sheet.id; }, name);
  const sheet = gmPage.locator(`[id="${id}"]`);
  await sheet.locator('nav [data-tab="volumes"]').click();
  await expect(sheet.locator('section.pv-tab')).toBeVisible();
  return sheet;
}

const setField = async (sheet, name, value) => {
  const named = sheet.locator(`[name="${name}"]`).first();
  const inner = named.locator('input[type="number"]');
  const field = (await inner.count()) ? inner.first() : named;
  await field.fill(String(value));
  await field.press('Tab');
};

test("the Volumetrics tab draws each edit at once, Preview off shows the light as it was, and closing without saving puts it back", async ({ gmPage }) => {
  const sheet = await openTab(gmPage, 'plain');
  const first = await gmPage.evaluate(() => {
    e2e.saves = [];
    e2e.hook = Hooks.on('updateAmbientLight', (doc, changes, options) => { e2e.saves.push(!!options.panelSession); });
    const root = e2e.doc('plain').sheet.element, tab = root.querySelector('section.pv-tab');
    return {
      title: root.querySelector('nav [data-tab="volumes"]').textContent.trim(), active: tab.classList.contains('active'),
      rawKeys: [...tab.querySelectorAll('label')].map((l) => l.textContent.trim()).filter((t) => /^PENUMBRA\.|^penumbra\./.test(t)),
      enabled: tab.querySelector('[name="flags.penumbra.volumes.enabled"]').checked, defaults: tab.querySelector('[name="flags.penumbra.volumes.useDefaults"]').checked,
      locked: tab.querySelector('[name="flags.penumbra.volumes.brightness"]').disabled, drawn: e2e.report('plain')?.drawn ?? false
    };
  });
  await sheet.locator(`[name="${F('enabled')}"]`).check();
  await gmPage.waitForFunction(() => e2e.report('plain')?.drawn);
  await sheet.locator(`[name="${F('useDefaults')}"]`).uncheck();
  await setField(sheet, F('brightness'), 1.5);
  await setField(sheet, F('distance'), 10);
  await sheet.locator(`[name="${F('falloff')}"]`).selectOption('linear');
  await gmPage.waitForFunction(() => e2e.report('plain')?.volume.brightness === 1.5 && e2e.report('plain')?.distance === 1000);
  const live = await gmPage.evaluate(() => { const r = e2e.report('plain'); return { drawn: r.drawn, sheetOpen: r.sheetOpen, falloff: r.volume.falloff, distance: r.distance, saves: e2e.saves.splice(0), unlocked: !e2e.doc('plain').sheet.element.querySelector('[name="flags.penumbra.volumes.brightness"]').disabled }; });

  await setField(sheet, F('rays.brightness'), 2);
  await setField(sheet, F('mist.brightness'), 0);
  await gmPage.waitForFunction(() => e2e.report('plain')?.volume.rays.brightness === 2 && e2e.report('plain').volume.mist.brightness === 0);
  const form = await gmPage.evaluate(async () => {
    const lamp = e2e.doc('plain'), tab = () => lamp.sheet.element.querySelector('section.pv-tab'), named = (key) => tab().querySelector(`[name="flags.penumbra.volumes.${key}"]`);
    const out = {
      missing: ['brightness', 'falloff', 'distance', 'sourceBlur', 'sourceGlow', ...['rays', 'motes', 'mist'].flatMap((el) => ['brightness', 'density', 'scale', 'drift', 'tint'].map((k) => `${el}.${k}`))].filter((key) => !named(key)),
      falloffs: named('falloff').options.length, slider: !!named('brightness').closest('.pn-slide')?.querySelector('input[type="range"]'), fanDimmed: named('fan').closest('.pn-row').classList.contains('pn-na')
    };
    const colour = lamp.sheet.element.querySelector('[name="config.color"]');
    colour.value = '#00ff00';
    colour.dispatchEvent(new Event('change', { bubbles: true }));
    await e2e.frames(8);
    out.colour = e2e.report('plain').color;
    await lamp.sheet.render();
    await e2e.frames(4);
    out.rerender = { tabs: lamp.sheet.element.querySelectorAll('nav [data-tab="volumes"]').length, sections: lamp.sheet.element.querySelectorAll('section.pv-tab').length, active: tab().classList.contains('active'), rays: Number(named('rays.brightness').value) };
    lamp.sheet.element.querySelector('nav [data-tab="basic"]').click();
    await e2e.frames(2);
    out.hidden = !tab().classList.contains('active');
    return out;
  });

  await sheet.locator('nav [data-tab="volumes"]').click();
  const track = await sheet.locator(`.pn-slide:has([name="${F('brightness')}"]) input[type="range"]`).boundingBox();
  await gmPage.evaluate(() => { e2e.saves.length = 0; });
  await gmPage.mouse.move(track.x + track.width * 0.5, track.y + track.height / 2);
  await gmPage.mouse.down();
  await gmPage.mouse.move(track.x + track.width * 0.1, track.y + track.height / 2, { steps: 12 });
  await gmPage.waitForFunction(() => e2e.report('plain')?.volume.brightness < 1);
  const dragged = await gmPage.evaluate(() => ({ drawn: e2e.report('plain').volume.brightness, saves: e2e.saves.length }));
  await gmPage.mouse.up();
  await gmPage.waitForFunction(() => e2e.saves.length === 1);

  const preview = sheet.locator('footer .panel-footer-switch input');
  await preview.uncheck();
  await gmPage.waitForFunction(() => !e2e.report('plain')?.drawn);
  await preview.check();
  await gmPage.waitForFunction(() => e2e.report('plain')?.drawn);

  await gmPage.evaluate(() => e2e.doc('plain').sheet.close());
  await gmPage.waitForFunction(() => !e2e.report('plain')?.drawn);
  const closed = await gmPage.evaluate(() => { Hooks.off('updateAmbientLight', e2e.hook); return { air: e2e.doc('plain').flags.penumbra?.volumes?.enabled ?? false, source: e2e.doc('plain')._source.flags.penumbra?.volumes?.enabled ?? false }; });

  const target = await gmPage.evaluate(async () => {
    const doc = canvas.scene.lights.find((l) => !l.flags.e2e);
    await doc.sheet.render({ force: true });
    const has = !!doc.sheet.element.querySelector('nav [data-tab="volumes"], section.pv-tab');
    await doc.sheet.close();
    return has;
  });

  expect(first).toMatchObject({ title: 'Volumetrics', active: true, rawKeys: [], enabled: false, defaults: true, locked: true, drawn: false });
  expect(live).toMatchObject({ drawn: true, sheetOpen: true, falloff: 'linear', distance: 1000, unlocked: true });
  expect(form).toEqual({ missing: [], falloffs: 6, slider: true, fanDimmed: true, colour: [0, 255, 0], rerender: { tabs: 1, sections: 1, active: true, rays: 2 }, hidden: true });
  expect(dragged.drawn, 'a slider still held draws on this client').toBeLessThan(1);
  expect(dragged.saves, 'and saves on release').toBe(0);
  expect(live.saves.length, 'each field saves as it changes, so every client sees it').toBeGreaterThan(0);
  expect(live.saves.every(Boolean), "marked as the sheet's own saves").toBe(true);
  expect(closed, 'closed without saving, the light has no air again').toEqual({ air: false, source: false });
  expect(target, "a spotlight's target has no Volumetrics tab").toBe(false);
});

test("a light using defaults takes the world's look, the scene's over it, and its own look when it has one; the tab saves either default", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const bright = (name) => e2e.air.getVolume(e2e.doc(name)).brightness, mist = (name) => e2e.air.getVolume(e2e.doc(name)).mist.brightness;
    const out = {};
    await e2e.air.setVolume(e2e.doc('plain'), { enabled: true });
    await game.settings.set('penumbra', 'volumes.look', { brightness: 1.7, mist: { brightness: 0.9 } });
    await e2e.frames(4);
    out.world = { defaults: [bright('plain'), mist('plain')], own: bright('point'), drawn: e2e.report('plain').drawn };
    await canvas.scene.setFlag('penumbra', 'volumesLook', { brightness: 0.6 });
    await e2e.frames(4);
    out.scene = { defaults: [bright('plain'), mist('plain')], own: bright('point') };
    await e2e.air.setVolume(e2e.doc('point'), { useDefaults: true });
    await e2e.frames(4);
    out.ticked = bright('point');
    await e2e.air.setVolume(e2e.doc('plain'), { enabled: false });
    await e2e.frames(4);
    out.off = e2e.report('plain')?.drawn ?? false;
    return out;
  });

  const sheet = await openTab(gmPage, 'spot');
  await setField(sheet, F('brightness'), 1.3);
  await sheet.locator('.pv-save-world').click();
  await gmPage.waitForFunction(() => game.settings.get('penumbra', 'volumes.look').brightness === 1.3);
  await setField(sheet, F('brightness'), 0.8);
  await sheet.locator('.pv-save-scene').click();
  await gmPage.waitForFunction(() => canvas.scene.flags.penumbra?.volumesLook?.brightness === 0.8);
  const saved = await gmPage.evaluate(() => ({ world: game.settings.get('penumbra', 'volumes.look'), scene: canvas.scene.flags.penumbra.volumesLook }));

  const defaults = sheet.locator(`[name="${F('useDefaults')}"]`);
  await defaults.check();
  const shown = await gmPage.evaluate(() => { const f = e2e.doc('spot').sheet.element.querySelector('[name="flags.penumbra.volumes.brightness"]'); return { value: Number(f.value), locked: f.disabled }; });
  await defaults.uncheck();
  const back = await gmPage.evaluate(() => { const f = e2e.doc('spot').sheet.element.querySelector('[name="flags.penumbra.volumes.brightness"]'); return { value: Number(f.value), locked: f.disabled }; });
  await gmPage.evaluate(() => e2e.doc('spot').sheet.close());

  await gmPage.evaluate(() => canvas.scene.sheet.render({ force: true }));
  const clear = gmPage.locator('.pn-scene-volumes .pn-scene-clear');
  await clear.waitFor({ state: 'attached' });
  await clear.evaluate((button) => button.click());
  await gmPage.waitForFunction(() => !canvas.scene.flags.penumbra?.volumesLook);
  const cleared = await gmPage.evaluate(() => !document.querySelector('.pn-scene-volumes .pn-scene-clear'));

  expect(seen.world, "the world's look, with the light's own Enabled").toEqual({ defaults: [1.7, 0.9], own: 1, drawn: true });
  expect(seen.scene, "the scene's look wins key by key").toEqual({ defaults: [0.6, 0.9], own: 1 });
  expect(seen.ticked, 'Use defaults on a light with its own look: the defaults win').toBe(0.6);
  expect(seen.off, 'a light using defaults that is off stays off').toBe(false);
  expect(saved.world.brightness).toBe(1.3);
  expect(saved.scene.brightness).toBe(0.8);
  expect('enabled' in saved.world || 'useDefaults' in saved.world, 'a saved default holds the look alone').toBe(false);
  expect(shown).toEqual({ value: 0.8, locked: true });
  expect(back, "unticked, the tab has the light's own values back").toEqual({ value: 0.8, locked: false });
  expect(cleared, 'the Scene sheet drops the scene look at once').toBe(true);
});

test("a dragged light's air follows the drag and returns to the saved light on the drop", async ({ gmPage }) => {
  await gmPage.evaluate(async () => { await canvas.pan({ x: 600, y: 1000, scale: 0.5 }); canvas.lighting.activate(); });
  const from = await gmPage.evaluate(() => { const p = canvas.stage.toGlobal({ x: 600, y: 1000 }), box = canvas.app.view.getBoundingClientRect(); return { x: box.left + p.x, y: box.top + p.y }; });
  await gmPage.mouse.move(from.x, from.y);
  await gmPage.mouse.move(from.x + 2, from.y + 2);
  await gmPage.mouse.down();
  await gmPage.mouse.move(from.x + 150, from.y, { steps: 40 });
  await gmPage.waitForFunction(() => e2e.report('point')?.from !== 'saved' && e2e.report('point').origin[0] > 700, null, { timeout: 15000 });
  const during = await gmPage.evaluate(() => { const r = e2e.report('point'); return { from: r.from, drawn: r.drawn, x: r.origin[0], saved: e2e.doc('point').x, drawings: e2e.air.diagnose().lights.filter((l) => l.drawn).length }; });
  await gmPage.mouse.up();
  await gmPage.waitForFunction(() => e2e.doc('point').x !== 600 && e2e.report('point')?.from === 'saved', null, { timeout: 15000 });
  const after = await gmPage.evaluate(() => { const r = e2e.report('point'); return { x: r.origin[0], saved: Math.round(e2e.doc('point').x), drawings: e2e.air.diagnose().lights.filter((l) => l.drawn).length }; });
  await gmPage.evaluate(() => { canvas.lighting.releaseAll(); canvas.tokens.activate(); });

  expect(during.drawn).toBe(true);
  expect(['preview', 'proxy']).toContain(during.from);
  expect(during.saved, 'nothing saved during the drag').toBe(600);
  expect(during.drawings, 'one drawing a light, drag copy included').toBe(3);
  expect(after.x).toBe(after.saved);
  expect(after.drawings).toBe(3);
});
