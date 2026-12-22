import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_light_types';

test.afterEach(async ({ gmPage }) => {
  await gmPage.evaluate(async (name) => {
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
  }, SCENE);
});

test('a light becomes a spotlight and a directional light and goes back, and a refused save leaves no target', async ({ gmPage, moduleId }) => {
  test.setTimeout(120_000);
  await gmPage.waitForFunction(() => !canvas.loading && (canvas.ready || !game.scenes.viewed));
  await gmPage.evaluate(async (name) => {
    const scene = await Scene.create({ name, width: 2000, height: 2000, padding: 0, lights: [{ x: 1000, y: 1000, config: { dim: 30, bright: 15 } }] });
    await scene.view();
  }, SCENE);
  await gmPage.waitForFunction((name) => canvas.ready && canvas.scene?.name === name, SCENE);

  const seen = await gmPage.evaluate(async (id) => {
    const api = game.modules.get(id).api;
    const role = (d) => d?.flags[id]?.spot?.role ?? null;
    const isDirectional = (d) => !!d.flags[id]?.directional;
    const light = () => canvas.scene.lights.find((d) => role(d) !== 'target');
    const count = () => canvas.scene.lights.size;
    const out = {};

    const refuse = Hooks.on('preUpdateAmbientLight', () => false);
    try {
      await api.spot.makeSpotlight(light());
      out.refusedSpot = 'resolved';
    } catch (err) { out.refusedSpot = String(err.message); }
    try {
      await api.directional.makeDirectional(light());
      out.refusedDirectional = 'resolved';
    } catch (err) { out.refusedDirectional = String(err.message); }
    Hooks.off('preUpdateAmbientLight', refuse);
    out.afterRefusal = { lights: count(), spot: role(light()) === 'source', directional: isDirectional(light()) };

    const target = await api.spot.makeSpotlight(light());
    out.spot = { lights: count(), source: role(light()) === 'source', target: role(target) === 'target', linked: light().flags[id]?.spot?.targetId === target?.id };
    await api.spot.makeOrdinary(light());
    await new Promise((resolve) => setTimeout(resolve, 500));
    out.ordinary = { lights: count(), source: role(light()) === 'source', dim: light().config.dim, bright: light().config.bright };

    await api.directional.makeDirectional(light());
    out.directional = { lights: count(), is: isDirectional(light()) };
    await api.directional.makeOrdinary(light());
    out.ordinaryAgain = { lights: count(), is: isDirectional(light()), dim: light().config.dim, bright: light().config.bright };
    return out;
  }, moduleId);

  expect(seen.refusedSpot).toContain('was refused');
  expect(seen.refusedDirectional).toContain('was refused');
  expect(seen.afterRefusal).toEqual({ lights: 1, spot: false, directional: false });
  expect(seen.spot).toEqual({ lights: 2, source: true, target: true, linked: true });
  expect(seen.ordinary).toEqual({ lights: 1, source: false, dim: 30, bright: 15 });
  expect(seen.directional).toEqual({ lights: 1, is: true });
  expect(seen.ordinaryAgain).toEqual({ lights: 1, is: false, dim: 30, bright: 15 });
});
