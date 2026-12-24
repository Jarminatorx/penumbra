import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_startup';
const FEATURES = ['softShadows', 'spot', 'directional', 'volumes', 'bounce'];
const API = ['bounce', 'debugDrag', 'directional', 'filterLevel', 'follow', 'handlesMovingEdges', 'lightAppears', 'live', 'macros', 'migrate', 'motion', 'perf', 'presets', 'provideShade', 'qualityLevel', 'readLight', 'softShadows', 'spot', 'status', 'volumes'];

async function setAndReload(gmPage, values) {
  await gmPage.evaluate(async (values) => {
    for (const [key, value] of Object.entries(values)) await game.settings.set('penumbra', key, value);
  }, values);
  await gmPage.reload();
  await gmPage.waitForFunction(() => globalThis.game?.ready && (canvas.ready || !game.scenes.viewed));
}

const started = () => {
  const api = game.modules.get('penumbra').api, status = api.status();
  const tools = Object.values(ui.controls.controls.lighting?.tools ?? {}).map((t) => t.name).filter((n) => /spot|directional/i.test(n));
  const settings = [...game.settings.settings.keys()].filter((k) => k.startsWith('penumbra.')).map((k) => k.slice(9));
  return {
    api: Object.keys(api).sort(), status, tools,
    features: Object.fromEntries(Object.entries(status.features).map(([k, f]) => [k, f.active])),
    version: status.version === game.modules.get('penumbra').version,
    settings,
    reloads: Object.fromEntries(['softShadows', 'spot', 'directional', 'volumes', 'bounce'].map((f) => [f, game.settings.settings.get(`penumbra.${f}.enabled`).requiresReload])),
    keys: [...game.keybindings.actions.keys()].filter((k) => k.startsWith('penumbra.')).map((k) => k.slice(9)),
    migration: game.settings.get('penumbra', 'migration')
  };
};

test('every feature starts: its settings, keys, tools and API are in place and nothing failed', async ({ gmPage }) => {
  await gmPage.waitForFunction(() => globalThis.game?.ready && (canvas.ready || !game.scenes.viewed));
  const seen = await gmPage.evaluate(started);

  expect(seen.status.failures).toEqual([]);
  expect(seen.version).toBe(true);
  for (const feature of FEATURES) expect(seen.features[feature], feature).toBe(true);
  expect(seen.api).toEqual(API);
  for (const feature of FEATURES) expect(seen.settings, `a world switch for ${feature}`).toContain(`${feature}.enabled`);
  expect(seen.settings.every((key) => /^(general|lightConfig|softShadows|spot|directional|volumes|bounce|presets|perf|macros|checks)\.|^migration/.test(key)), `feature-prefixed keys: ${seen.settings.join(' ')}`).toBe(true);
  expect(seen.reloads, 'Volumetrics and Bounce switch with no reload once they run').toEqual({ softShadows: true, spot: true, directional: true, volumes: false, bounce: false });
  expect(seen.tools).toHaveLength(2);
  expect(seen.keys).toEqual(['lightRaise', 'lightLower', 'lightUp', 'lightDown', 'lightLeft', 'lightRight', 'softShadowsToggle', 'volumesToggle']);
  expect(seen.migration, 'the migration recorded its version').toBe('2');
});

test.describe('with Spotlights, Directional lights and Bounce switched off for the world', () => {
  test.afterEach(async ({ gmPage }) => {
    await setAndReload(gmPage, { 'spot.enabled': true, 'directional.enabled': true, 'bounce.enabled': true });
  });

  test('the three stay out: no tools, no API, and the rest starts', async ({ gmPage }) => {
    await setAndReload(gmPage, { 'spot.enabled': false, 'directional.enabled': false, 'bounce.enabled': false });
    const seen = await gmPage.evaluate(started);

    expect(seen.status.failures).toEqual([]);
    expect(seen.features).toMatchObject({ softShadows: true, volumes: true, spot: false, directional: false, bounce: false });
    expect(seen.api).toEqual(API.filter((name) => !['spot', 'directional', 'bounce'].includes(name)));
    expect(seen.tools).toEqual([]);
    expect(seen.settings, 'the settings stay registered, to switch them back on').toEqual(expect.arrayContaining(['spot.enabled', 'directional.enabled', 'bounce.enabled']));
    expect(seen.reloads.bounce, 'a feature that never started needs the reload').toBe(true);
  });
});

test.describe('on a scene with a light', () => {
  test.beforeEach(async ({ gmPage }) => {
    await gmPage.waitForFunction(() => !canvas.loading && (canvas.ready || !game.scenes.viewed));
    await gmPage.evaluate(async (name) => {
      globalThis.e2eSnap = game.settings.get('penumbra', 'lightConfig.dragSnap');
      const scene = await Scene.create({ name, width: 2000, height: 1500, padding: 0, grid: { size: 100 }, lights: [{ x: 500, y: 500, config: { dim: 2, bright: 1 } }] });
      await scene.view();
    }, SCENE);
    await gmPage.waitForFunction((name) => canvas.ready && canvas.scene?.name === name, SCENE);
    await gmPage.addStyleTag({ content: '#notifications, #notifications * { pointer-events: none !important; }' });
    await gmPage.evaluate(() => { canvas.lighting.activate(); });
  });

  test.afterEach(async ({ gmPage }) => {
    await gmPage.evaluate(async (name) => {
      await game.settings.set('penumbra', 'lightConfig.dragSnap', globalThis.e2eSnap);
      delete globalThis.e2eSnap;
      await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
    }, SCENE);
  });

  test('a light dragged with the mouse snaps by the Light snapping setting', async ({ gmPage }) => {
    // Three slow drags: about 50 s on a busy machine.
    test.setTimeout(150000);
    const toClient = (x, y) => gmPage.evaluate(([px, py]) => {
      const p = canvas.stage.worldTransform.apply({ x: px, y: py }), r = canvas.app.view.getBoundingClientRect();
      return { x: r.left + p.x * (r.width / canvas.app.renderer.screen.width), y: r.top + p.y * (r.height / canvas.app.renderer.screen.height) };
    }, [x, y]);
    const landed = {};
    // Each pointer target sits well inside one snapping step of its mode.
    for (const [mode, target] of [['fine', 630], ['finer', 637], ['core', 640], ['free', 640]]) {
      await gmPage.evaluate(async (mode) => {
        await game.settings.set('penumbra', 'lightConfig.dragSnap', mode);
        await canvas.scene.lights.contents[0].update({ x: 500, y: 500 });
      }, mode);
      const from = await toClient(500, 500), to = await toClient(target, 500);
      await gmPage.mouse.move(from.x - 3, from.y);
      await gmPage.mouse.move(from.x, from.y);
      await gmPage.waitForFunction(() => canvas.scene.lights.contents[0].object.hover, null, { timeout: 15000 });
      await gmPage.mouse.down();
      // Small steps: Foundry may count the drag from the first step, so a step is the most the drop can fall short.
      await gmPage.mouse.move(to.x, to.y, { steps: 70 });
      // Foundry handles the drag a frame at a time: the drop waits until the drag copy has stopped moving.
      await gmPage.waitForFunction(() => {
        const x = canvas.lighting.preview.children[0]?.document.x, seen = (globalThis.e2eDrag ??= { x: null, since: 0 });
        if (x !== seen.x) { seen.x = x; seen.since = performance.now(); }
        return x > 600 && performance.now() - seen.since > 500;
      }, null, { timeout: 15000 });
      await gmPage.evaluate(() => { delete globalThis.e2eDrag; });
      await gmPage.mouse.up();
      await gmPage.waitForFunction(() => canvas.scene.lights.contents[0].x !== 500 && !canvas.lighting.preview.children.length, null, { timeout: 15000 });
      landed[mode] = await gmPage.evaluate(() => [canvas.scene.lights.contents[0].x, canvas.scene.lights.contents[0].y]);
    }

    expect(landed.fine, 'a quarter square, counted from the middle of a square').toEqual([625, 500]);
    expect(landed.finer, 'an eighth, saved to the whole pixel').toEqual([638, 500]);
    expect(landed.core[0] % 50, `core's own snapping (${landed.core})`).toBe(0);
    expect(Math.abs(landed.free[0] - 640), `free: where the pointer let go (${landed.free})`).toBeLessThanOrEqual(4);
    expect(landed.free[0] % 12.5).not.toBe(0);
  });

  test('W A S D move the selected light, and leave an unselected one alone', async ({ gmPage }) => {
    const at = () => gmPage.evaluate(() => [canvas.scene.lights.contents[0].x, canvas.scene.lights.contents[0].y]);
    const press = async (key) => { await gmPage.keyboard.press(key); await gmPage.waitForTimeout(700); return at(); };
    await gmPage.evaluate(async () => { await game.settings.set('penumbra', 'lightConfig.dragSnap', 'fine'); canvas.lighting.releaseAll(); });
    const unselected = await press('d');
    await gmPage.evaluate(() => canvas.scene.lights.contents[0].object.control());
    const right = await press('d');
    const down = await press('s');
    const left = await press('a');
    const up = await press('w');
    const square = await press('Alt+d');

    expect(unselected).toEqual([500, 500]);
    expect(right, 'a quarter square with fine snapping').toEqual([525, 500]);
    expect(down).toEqual([525, 525]);
    expect(left).toEqual([500, 525]);
    expect(up).toEqual([500, 500]);
    expect(square, 'Alt: a whole square').toEqual([600, 500]);
  });
});
