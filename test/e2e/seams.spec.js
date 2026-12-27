import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_seams';

test.beforeEach(async ({ gmPage }) => {
  await gmPage.waitForFunction(() => globalThis.game?.ready && !canvas.loading && (canvas.ready || !game.scenes.viewed));
  await gmPage.evaluate(async (name) => {
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
    const scene = await Scene.create({ name, width: 2000, height: 1000, padding: 0, grid: { size: 100 }, environment: { darknessLevel: 1 }, lights: [{ x: 500, y: 500, config: { dim: 4, bright: 2 } }] });
    await scene.view();
  }, SCENE);
  await gmPage.waitForFunction((name) => canvas.ready && !canvas.loading && canvas.scene?.name === name && canvas.scene.lights.contents[0]?.object?.lightSource?.active, SCENE);
  await gmPage.evaluate(() => { globalThis.e2e = { lamp: () => canvas.scene.lights.contents[0], at: (path) => import(`/modules/penumbra/scripts/${path}`) }; });
});

test.afterEach(async ({ gmPage }) => {
  await gmPage.waitForFunction(() => !canvas.loading);
  await gmPage.evaluate(async (name) => {
    await canvas.scene.deleteEmbeddedDocuments('AmbientLight', canvas.scene.lights.map((l) => l.id));
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
    delete globalThis.e2e;
  }, SCENE);
});

test('a light at Brightness 0 gives no light, and a light made darkness and back leaves no darkness behind', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const lamp = e2e.lamp(), id = () => lamp.object.sourceId;
    const emits = () => !!lamp.object.lightSource?.active;
    const out = { start: emits() };
    await lamp.update({ 'config.luminosity': 0 });
    out.atZero = emits();
    await lamp.update({ 'config.luminosity': 0.3 });
    out.back = emits();
    await lamp.update({ 'config.luminosity': 0, 'config.negative': true });
    out.darkness = { emits: emits(), held: canvas.effects.darknessSources.has(id()), asLight: canvas.effects.lightSources.has(id()) };
    await lamp.update({ 'config.luminosity': 0.5, 'config.negative': false });
    out.lightAgain = { emits: emits(), darknessLeft: canvas.effects.darknessSources.has(id()), asLight: canvas.effects.lightSources.has(id()), source: lamp.object.lightSource.constructor.name };
    return out;
  });

  expect(seen).toMatchObject({ start: true, atZero: false, back: true });
  expect(seen.darkness, 'a darkness source is never switched off for its Brightness').toEqual({ emits: true, held: true, asLight: false });
  expect(seen.lightAgain).toEqual({ emits: true, darknessLeft: false, asLight: true, source: 'PointLightSource' });
});

test("what the host reads from Foundry: the global light, the light sources, the grid, a field's default, and who listens", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const [lights, canvasHost, menu, lifetime, events] = await Promise.all(['host/scene/lights.js', 'host/scene/canvas.js', 'ui/light-sheet/field-menu.js', 'host/lifecycle/lifetime.js', 'host/scene/light-events.js'].map(e2e.at));
    const lamp = e2e.lamp(), source = lamp.object.lightSource, d = (name) => menu._test.defaultFor(lamp, name)?.value;
    return {
      global: [lights.isGlobalLight(canvas.environment.globalLightSource), lights.isGlobalLight(source)],
      held: [...lights.lightSources()].includes(source), emits: lights.emits(source), radius: lights.sourceRadius(source),
      grid: canvasHost.gridSize(), distance: canvas.dimensions.distance,
      disposers: lifetime.tearDownOrder(), heard: Object.keys(events.lightEventSubscribers()),
      defaults: { dim: d('config.dim'), bright: d('config.bright'), luminosity: d('config.luminosity'), walls: d('walls') }
    };
  });

  expect(seen.global).toEqual([true, false]);
  expect(seen).toMatchObject({ held: true, emits: true, radius: 400, grid: 100 });
  expect(seen.disposers, 'the features that clear their state at a canvas teardown').toEqual(expect.arrayContaining(['interaction', 'motion']));
  expect(seen.heard).toEqual(expect.arrayContaining(['updateAmbientLight', 'createAmbientLight', 'deleteAmbientLight']));
  expect(seen.defaults, 'Light Radius resets to ten squares of Dim and four of Bright; other fields to their own default').toEqual({ dim: 10 * seen.distance, bright: 4 * seen.distance, luminosity: 0.5, walls: true });
});

test('an interaction settles a moment after its last step, and a canvas torn down in the middle of one ends it', async ({ gmPage }) => {
  const settled = await gmPage.evaluate(async () => {
    const { markInteracting, isInteracting } = await e2e.at('host/frame/interaction.js');
    const out = { ran: [] };
    markInteracting(() => out.ran.push('first'));
    out.during = isInteracting();
    await new Promise((r) => setTimeout(r, 700));
    out.after = isInteracting();
    out.ranAfter = [...out.ran];
    markInteracting(() => out.ran.push('second'));
    await canvas.draw();
    out.afterTearDown = isInteracting();
    await new Promise((r) => setTimeout(r, 700));
    return out;
  });

  expect(settled).toMatchObject({ during: true, after: false, ranAfter: ['first'], afterTearDown: false });
  expect(settled.ran, 'no settle work runs for the interaction the teardown ended').toEqual(['first']);
});

test('a motion is started, toggled off and refused through the API, and a light saved over and over warns the GM once', async ({ gmPage }) => {
  const warnings = [];
  gmPage.on('console', (message) => { if (message.type() === 'warning' && /was saved \d+ times/.test(message.text())) warnings.push(message.text()); });
  const seen = await gmPage.evaluate(async () => {
    const api = game.modules.get('penumbra').api.motion, lamp = e2e.lamp();
    const before = Date.now();
    await api.start(lamp, 'pendulum', { swing: 20 });
    const started = foundry.utils.deepClone(lamp.flags.penumbra.motion.pendulum);
    const running = Object.keys(api.of(lamp));
    await api.toggle(lamp, 'pendulum');
    const out = { started, fresh: started.epoch >= before, running, stopped: Object.keys(api.of(lamp)), refused: await api.start(lamp, 'nope').then(() => null, (err) => err.message) };
    // The warning counts saves within 2 s, and a busy machine can take longer over these: the clock stands still.
    const realNow = Date.now, now = realNow();
    Date.now = () => now;
    try { for (let i = 0; i < 14; i++) await lamp.update({ x: 500 + i }); }
    finally { Date.now = realNow; }
    out.notes = [...document.querySelectorAll('#notifications li')].filter((li) => /sav|animat/i.test(li.textContent)).length;
    return out;
  });

  expect(seen.started, 'defaults, the parameters given, and a start time').toMatchObject({ swing: 20, length: expect.any(Number), epoch: expect.any(Number) });
  expect(seen).toMatchObject({ fresh: true, running: ['pendulum'], stopped: [] });
  expect(seen.refused).toEqual(expect.any(String));
  await expect.poll(() => warnings.length).toBe(1);
  expect(warnings[0]).toMatch(/saved 12 times/);
  expect(seen.notes).toBe(1);
});
